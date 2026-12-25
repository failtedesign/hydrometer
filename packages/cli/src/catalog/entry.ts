import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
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
