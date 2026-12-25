import { parseYaml, type YamlValue } from './yaml.js';

/** What a lockfile says an app has of a package: a version, or a link to a package in the same repo. */
export type Resolution = { version: string } | { workspace: true };

export interface Lockfile {
  /**
   * The app's resolution of a package. `app` is the app's folder relative to the lockfile's, `''`
   * for the lockfile's own folder; `range` is the app's range from its `package.json`.
   */
  resolve(app: string, pkg: string, range: string): Resolution | undefined;
}

/** The lockfiles read, in the order they're looked for in a folder. */
export const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock'] as const;
/** Lockfiles that are found but not read. */
export const UNREAD_LOCKFILES = ['bun.lock', 'bun.lockb'] as const;

const LINK = /^(link:|file:|workspace:|portal:)/;

/** Reads a lockfile's text by its file name. Throws when it can't be parsed. */
export function parseLockfile(name: string, text: string): Lockfile {
  if (name === 'pnpm-lock.yaml') return pnpmLockfile(text);
  if (name === 'yarn.lock') return yarnLockfile(text);
  return npmLockfile(text);
}

type NpmEntry = { version?: string; link?: boolean; resolved?: string };

/** package-lock.json v1 to v3, and npm-shrinkwrap.json. */
function npmLockfile(text: string): Lockfile {
  const json = JSON.parse(text) as { packages?: Record<string, NpmEntry>; dependencies?: Record<string, NpmEntry> };
  return {
    resolve(app, pkg) {
      if (json.packages) {
        // The app's own copy, then the one hoisted to the root.
        const keys = app ? [`${app}/node_modules/${pkg}`, `node_modules/${pkg}`] : [`node_modules/${pkg}`];
        for (const key of keys) {
          const entry = json.packages[key];
          if (!entry) continue;
          if (entry.link) return { workspace: true };
          if (entry.version) return LINK.test(entry.version) ? { workspace: true } : { version: entry.version };
        }
        return undefined;
      }
      // v1 has one tree, for the root.
      const version = json.dependencies?.[pkg]?.version;
      if (!version) return undefined;
      return LINK.test(version) ? { workspace: true } : { version };
    },
  };
}

/** pnpm-lock.yaml v5 to v9, for one project or a workspace's importers. */
function pnpmLockfile(text: string): Lockfile {
  const doc = parseYaml(text);
  const importers = asMap(doc.importers);
  return {
    resolve(app, pkg) {
      const importer = importers ? asMap(importers[app || '.']) : doc;
      if (!importer) return undefined;
      for (const section of ['dependencies', 'devDependencies', 'optionalDependencies']) {
        const dep = asMap(importer[section])?.[pkg];
        if (dep === undefined) continue;
        // v6 and later: { specifier, version }; v5: the version itself.
        const raw = typeof dep === 'string' ? dep : asString(dep.version);
        if (!raw) return undefined;
        if (LINK.test(raw)) return { workspace: true };
        // Peer dependencies follow the version: 4.2.0(react@18.3.1) in v6+, 4.2.0_react@18.3.1 in v5.
        return { version: raw.split('(')[0]!.split('_')[0]! };
      }
      return undefined;
    },
  };
}

/** yarn.lock, classic (v1) and Berry (v2 and later). */
function yarnLockfile(text: string): Lockfile {
  // Each descriptor, such as `@failte/ds-react@^4.2.0` or `@failte/ds-react@npm:^4.2.0`, to its version.
  const versions = new Map<string, string>();
  let descriptors: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    if (!/^\s/.test(line)) {
      descriptors = line
        .replace(/:\s*$/, '')
        .split(/,\s*/)
        .map((d) => d.trim().replace(/^"|"$/g, ''));
      continue;
    }
    const match = /^\s+version:?\s+"?([^"\s]+)"?\s*$/.exec(line);
    if (match) for (const d of descriptors) versions.set(d, match[1]!);
  }
  return {
    resolve(_app, pkg, range) {
      const version = versions.get(`${pkg}@${range}`) ?? versions.get(`${pkg}@npm:${range}`);
      const found =
        version ??
        // A range written differently, such as through a resolution: use the only version locked for it.
        only([...versions].filter(([d]) => d.startsWith(`${pkg}@`) && !LINK.test(d.slice(pkg.length + 1))).map(([, v]) => v));
      if (LINK.test(range) || [...versions.keys()].some((d) => d.startsWith(`${pkg}@`) && LINK.test(d.slice(pkg.length + 1)) && !found)) {
        return { workspace: true };
      }
      if (!found) return undefined;
      return found.endsWith('-use.local') ? { workspace: true } : { version: found };
    },
  };
}

function only(values: string[]): string | undefined {
  const unique = [...new Set(values)];
  return unique.length === 1 ? unique[0] : undefined;
}

function asMap(value: YamlValue | undefined): { [key: string]: YamlValue } | undefined {
  return value !== undefined && typeof value === 'object' ? value : undefined;
}

function asString(value: YamlValue | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
