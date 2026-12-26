import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import type { PackageInfo } from '../init/packages.js';

const DECLARATION = /\.d\.[mc]?ts$/;
const TYPESCRIPT = /\.[mc]?tsx?$/;

/**
 * The file a package's type declarations start from, as an absolute path: the `types`
 * condition of the "." entry in `exports`, then `types`, `typings`, `index.d.ts`, and last
 * the `.d.ts` file next to `main`. Undefined when the package has none.
 */
export function typesEntry(root: string, pkg: PackageInfo): string | undefined {
  const dir = join(root, pkg.dir);
  const candidates = [
    exportsTypes(pkg.exports),
    pkg.types,
    pkg.typings,
    'index.d.ts',
    pkg.main?.replace(/\.(m|c)?jsx?$/, '.d.ts'),
  ];
  for (const candidate of candidates) {
    if (!candidate || !TYPESCRIPT.test(candidate)) continue;
    const path = join(dir, candidate);
    if (existsSync(path) && statSync(path).isFile()) return path;
  }
  // A package in the repo that hasn't been built: its declared types don't exist yet, but its
  // `source` does, such as `src/index` for `src/index.tsx`.
  if (pkg.source) {
    const base = join(dir, pkg.source);
    for (const path of [base, ...['.ts', '.tsx', '.mts'].map((ext) => base + ext), ...['index.ts', 'index.tsx'].map((f) => join(base, f))]) {
      if (TYPESCRIPT.test(path) && existsSync(path) && statSync(path).isFile()) return path;
    }
  }
  return undefined;
}

/** Where one subpath of a package declares its types. */
export type SubpathTypes =
  /** `subpath` is `.` or a subpath in `exports`, such as `./icons`; `path` is absolute. */
  | { subpath: string; path: string }
  /** The subpath names a types file that doesn't exist, such as one in an unbuilt `dist`. */
  | { subpath: string; missing: string };

/**
 * The types of each subpath a package exports: `.` first, as `typesEntry` finds it, then every
 * other subpath in `exports` with types, in the order written. A wildcard subpath, such as
 * `./icons/*`, gives one subpath for each file that matches its types. Subpaths without types,
 * such as stylesheets, and subpaths set to `null` are left out.
 */
export function subpathTypes(root: string, pkg: PackageInfo): SubpathTypes[] {
  const out: SubpathTypes[] = [];
  const main = typesEntry(root, pkg);
  if (main) out.push({ subpath: '.', path: main });
  const map = pkg.exports;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
  const keys = Object.keys(map as object).filter((key) => key.startsWith('.'));
  if (keys.length === 0) return out;

  const dir = join(root, pkg.dir);
  const hidden = keys.filter((key) => (map as Record<string, unknown>)[key] === null);
  const isHidden = (subpath: string) => hidden.some((key) => matchesPattern(key, subpath) !== undefined);
  for (const key of keys) {
    if (key === '.' || hidden.includes(key)) continue;
    const types = findTypes((map as Record<string, unknown>)[key], false);
    if (!types || !TYPESCRIPT.test(types)) continue;
    if (!key.includes('*')) {
      const path = join(dir, types);
      out.push(existsSync(path) && statSync(path).isFile() ? { subpath: key, path } : { subpath: key, missing: types });
      continue;
    }
    const files = patternFiles(dir, types);
    if (files.length === 0) {
      out.push({ subpath: key, missing: types });
      continue;
    }
    for (const { path, match } of files) {
      const subpath = key.replace('*', match);
      if (!isHidden(subpath)) out.push({ subpath, path });
    }
  }
  return out;
}

/** What `*` stands for when `pattern` matches `value`, or undefined. A pattern without `*` matches only itself. */
function matchesPattern(pattern: string, value: string): string | undefined {
  const star = pattern.indexOf('*');
  if (star === -1) return pattern === value ? '' : undefined;
  const before = pattern.slice(0, star);
  const after = pattern.slice(star + 1);
  if (value.length < before.length + after.length || !value.startsWith(before) || !value.endsWith(after)) return undefined;
  return value.slice(before.length, value.length - after.length);
}

/** The files under `dir` that a wildcard types pattern, such as `./dist/icons/*.d.ts`, matches, in name order. */
function patternFiles(dir: string, pattern: string): { path: string; match: string }[] {
  const relativePattern = pattern.replace(/^\.\//, '');
  const base = join(dir, dirname(relativePattern.slice(0, relativePattern.indexOf('*') + 1)));
  if (!existsSync(base) || !statSync(base).isDirectory()) return [];
  const found: { path: string; match: string }[] = [];
  for (const name of (readdirSync(base, { recursive: true }) as string[]).sort()) {
    const path = join(base, name);
    const posixPath = relative(dir, path).split(sep).join('/');
    if (posixPath.split('/').includes('node_modules')) continue;
    const match = matchesPattern(relativePattern, posixPath);
    if (match === undefined || !statSync(path).isFile()) continue;
    // A wildcard matching a declaration's own `.d` would read `x.d.ts` as the subpath `x.d`.
    if (DECLARATION.test(posixPath) && !DECLARATION.test(relativePattern)) continue;
    found.push({ path, match });
  }
  return found;
}

/** The types file named for the package's main entry in `exports`, if any. */
export function exportsTypes(exports: unknown): string | undefined {
  if (!exports || typeof exports !== 'object' || Array.isArray(exports)) return findTypes(exports, false);
  const map = exports as Record<string, unknown>;
  // Either a map of subpaths ("." and "./x") or a map of conditions for "." alone.
  const isSubpathMap = Object.keys(map).some((key) => key.startsWith('.'));
  return findTypes(isSubpathMap ? map['.'] : map, false);
}

/** Walks a conditions object for the first types file, preferring `types` conditions. */
function findTypes(value: unknown, underTypes: boolean): string | undefined {
  if (typeof value === 'string') return underTypes || DECLARATION.test(value) ? value : undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findTypes(item, underTypes);
      if (found) return found;
    }
    return undefined;
  }
  if (!value || typeof value !== 'object') return undefined;
  const conditions = value as Record<string, unknown>;
  if ('types' in conditions) {
    const found = findTypes(conditions.types, true);
    if (found) return found;
  }
  for (const [key, inner] of Object.entries(conditions)) {
    if (key === 'types') continue;
    const found = findTypes(inner, underTypes);
    if (found) return found;
  }
  return undefined;
}
