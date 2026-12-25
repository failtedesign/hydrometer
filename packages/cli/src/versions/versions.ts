import { brand } from '../brand.js';
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { Diagnostic } from 'ds-scanner-contract';
import type { ScanConfig } from '../config/config.js';
import { entryPackages } from '../config/entry-packages.js';
import { LOCKFILES, UNREAD_LOCKFILES, parseLockfile, type Lockfile } from './lockfiles.js';
import { lowestInRange } from './semver.js';

/** One app's installed version of one design system package. */
export interface InstalledVersion {
  package: string;
  /** The app's folder, relative to the repo root: `.` for the root. */
  app: string;
  /** As locked or allowed, or as written when it isn't a version, such as a git URL. */
  installed: string;
  /** Where `installed` comes from: the lockfile's path, `package.json`, or `workspace` for a package in the repo. */
  from: string;
}

const LOCKFILES_READ = 'package-lock.json, yarn.lock and pnpm-lock.yaml';

/**
 * The installed version of each design system package in each app the config covers, from the
 * nearest lockfile. An app is a `package.json` that lists a design system package in `dependencies`
 * or `devDependencies`. Never calls the registry.
 *
 * @param covered The files the config's entries cover, relative to the root.
 * @param all Every file in the repo, for the versions of packages in its workspace.
 */
export function readVersions(root: string, config: ScanConfig, covered: readonly string[], all: readonly string[]): { versions: InstalledVersion[]; diagnostics: Diagnostic[] } {
  const designSystem = [...new Set(Object.entries(config.platforms).flatMap(([entry, settings]) => entryPackages(root, entry, settings)))];
  const diagnostics: Diagnostic[] = [];
  const warned = new Set<string>();
  const warn = (message: string, file?: string) => {
    if (warned.has(message)) return;
    warned.add(message);
    diagnostics.push({ level: 'warning', message, ...(file ? { file } : {}) });
  };

  const workspace = workspaceVersions(root, all);
  const lockfiles = new Map<string, Lockfile | undefined>();
  const versions: InstalledVersion[] = [];

  const apps = covered.filter((f) => posix.basename(f) === 'package.json').sort();
  for (const manifest of apps) {
    const json = readJson(join(root, manifest)) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | undefined;
    if (!json) continue;
    const ranges = { ...json.devDependencies, ...json.dependencies };
    const app = posix.dirname(manifest);
    for (const pkg of designSystem.filter((p) => typeof ranges[p] === 'string')) {
      const range = ranges[pkg]!;
      let installed: string | undefined;
      let from = '';

      const lock = nearestLockfile(root, app, lockfiles, warn);
      const resolution = lock?.lockfile.resolve(lock.app, pkg, range);
      if (resolution && 'workspace' in resolution) {
        installed = workspace.get(pkg);
        from = 'workspace';
      } else if (resolution) {
        installed = resolution.version;
        from = lock!.path;
      } else if (/^(link:|file:|workspace:|portal:)/.test(range) && workspace.has(pkg)) {
        installed = workspace.get(pkg);
        from = 'workspace';
      } else {
        const lowest = lowestInRange(range);
        if (lowest) {
          installed = lowest;
          from = 'package.json';
          warn(`${manifest}: no lockfile gives the installed version of ${pkg}, so the lowest version "${range}" allows, ${lowest}, is used. The installed version may be newer.`, manifest);
        }
      }
      installed ??= range;
      if (!from) from = 'package.json';

      versions.push({ package: pkg, app, installed, from });
    }
  }
  return { versions, diagnostics };
}

/** The nearest lockfile at or above an app's folder, up to the repo root, with the app's folder relative to it. */
function nearestLockfile(
  root: string,
  app: string,
  cache: Map<string, Lockfile | undefined>,
  warn: (message: string, file?: string) => void,
): { path: string; app: string; lockfile: Lockfile } | undefined {
  for (let dir = app; ; dir = posix.dirname(dir)) {
    for (const name of LOCKFILES) {
      const path = dir === '.' ? name : `${dir}/${name}`;
      if (!existsSync(join(root, path))) continue;
      if (!cache.has(path)) {
        try {
          cache.set(path, parseLockfile(name, readFileSync(join(root, path), 'utf8')));
        } catch (error) {
          cache.set(path, undefined);
          warn(`${path} can't be read (${(error as Error).message}), so versions are taken from package.json ranges.`, path);
        }
      }
      const lockfile = cache.get(path);
      if (!lockfile) return undefined;
      // The app's folder relative to the lockfile's: '' when they're the same.
      const relative = app === dir ? '' : dir === '.' ? app : app.slice(dir.length + 1);
      return { path, app: relative, lockfile };
    }
    for (const name of UNREAD_LOCKFILES) {
      const path = dir === '.' ? name : `${dir}/${name}`;
      if (!existsSync(join(root, path))) continue;
      warn(`${path} isn't read, so versions are taken from package.json ranges. ${brand.name} reads ${LOCKFILES_READ}.`, path);
      return undefined;
    }
    if (dir === '.') return undefined;
  }
}

/** The version of each package in the repo, by name, for packages linked from its workspace. */
function workspaceVersions(root: string, all: readonly string[]): Map<string, string> {
  const versions = new Map<string, string>();
  for (const file of all) {
    if (posix.basename(file) !== 'package.json') continue;
    const json = readJson(join(root, file)) as { name?: unknown; version?: unknown } | undefined;
    if (typeof json?.name === 'string' && typeof json.version === 'string' && !versions.has(json.name)) versions.set(json.name, json.version);
  }
  return versions;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}
