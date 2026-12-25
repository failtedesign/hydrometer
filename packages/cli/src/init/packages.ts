import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, posix, relative, sep } from 'node:path';

/** A package.json found in the repo, or installed under node_modules. */
export interface PackageInfo {
  /** Folder relative to the repo root, with forward slashes; '' for the root itself. */
  dir: string;
  name?: string;
  version?: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  /** Path to the Custom Elements Manifest, relative to the package folder. */
  customElements?: string;
  /** Fields that point to type declarations, as written in package.json. */
  types?: string;
  typings?: string;
  main?: string;
  exports?: unknown;
  /** Where the package's source starts, as react-native-builder-bob writes it, such as `src/index`. */
  source?: string;
}

/** Folders never searched for package.json files. Hidden folders are skipped too. */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  'Pods',
  'bower_components',
]);

export interface FindResult {
  packages: PackageInfo[];
  /** Files that could not be read, with the reason. */
  warnings: string[];
}

/** Finds every package.json under root, outside node_modules, build output and hidden folders. */
export async function findPackages(root: string): Promise<FindResult> {
  const packages: PackageInfo[] = [];
  const warnings: string[] = [];

  async function walk(absDir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(absDir, { withFileTypes: true });
    } catch {
      return; // Unreadable folder: nothing to detect there.
    }
    const subdirs: string[] = [];
    for (const entry of entries) {
      // Symlinks are not followed (Dirent reports them as neither file nor folder), which avoids loops.
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) subdirs.push(entry.name);
      } else if (entry.isFile() && entry.name === 'package.json') {
        const file = join(absDir, entry.name);
        const dir = toPosix(relative(root, absDir));
        try {
          packages.push(parsePackage(await readFile(file, 'utf8'), dir));
        } catch (error) {
          warnings.push(`Skipped ${posix.join(dir, 'package.json')}: ${(error as Error).message}`);
        }
      }
    }
    subdirs.sort();
    for (const name of subdirs) await walk(join(absDir, name));
  }

  await walk(root);
  packages.sort((a, b) => a.dir.localeCompare(b.dir));
  return { packages, warnings };
}

/**
 * Looks for an installed copy of a package, starting in fromDir's node_modules and
 * walking up to the repo root, the way Node resolves packages.
 */
export async function findInstalledPackage(
  root: string,
  fromDir: string,
  name: string,
): Promise<PackageInfo | undefined> {
  let current = join(root, fromDir);
  for (;;) {
    const file = join(current, 'node_modules', name, 'package.json');
    if (existsSync(file)) {
      try {
        return parsePackage(await readFile(file, 'utf8'), toPosix(relative(root, dirname(file))));
      } catch {
        return undefined;
      }
    }
    const rel = relative(root, current);
    if (rel === '' || rel.startsWith('..')) return undefined;
    current = dirname(current);
  }
}

export function parsePackage(text: string, dir: string): PackageInfo {
  const json: unknown = JSON.parse(text);
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('not a JSON object');
  const data = json as Record<string, unknown>;
  return {
    dir,
    name: typeof data.name === 'string' ? data.name : undefined,
    version: typeof data.version === 'string' ? data.version : undefined,
    dependencies: depMap(data.dependencies),
    devDependencies: depMap(data.devDependencies),
    peerDependencies: depMap(data.peerDependencies),
    customElements: typeof data.customElements === 'string' ? data.customElements : undefined,
    types: typeof data.types === 'string' ? data.types : undefined,
    typings: typeof data.typings === 'string' ? data.typings : undefined,
    main: typeof data.main === 'string' ? data.main : undefined,
    exports: data.exports,
    source: typeof data.source === 'string' ? data.source : undefined,
  };
}

/**
 * The package a dependency spec points to under another name: `@pagopa/io-app-design-system` for
 * `"@io-app/design-system": "workspace:@pagopa/io-app-design-system@*"`, as pnpm writes an aliased
 * workspace package, or for `npm:@pagopa/io-app-design-system@^10`. Undefined for a plain range.
 */
export function aliasedPackage(spec: string | undefined): string | undefined {
  const match = /^(?:workspace|npm):((?:@[^/@]+\/)?[^@]+)@/.exec(spec ?? '');
  return match?.[1];
}

/** The spec an app gives a dependency, from dependencies or devDependencies. */
export function dependencySpec(pkg: PackageInfo, name: string): string | undefined {
  return pkg.dependencies[name] ?? pkg.devDependencies[name];
}

/** Names in dependencies and devDependencies: what the package itself uses. */
export function usedDependencies(pkg: PackageInfo): string[] {
  return [...new Set([...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)])];
}

function depMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, version] of Object.entries(value)) {
    if (typeof version === 'string') out[key] = version;
  }
  return out;
}

export function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}
