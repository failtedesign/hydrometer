/**
 * Finds the design system's tokens for init: a W3C Design Tokens (DTCG) file in the
 * design system's packages, or in another package of the same npm scope, such as @failte/tokens,
 * installed or in the repo. Then guesses how the tokens are written in CSS, from the package's own
 * stylesheets or, failing that, from the scope.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { TokensConfig } from '../config/config.js';
import { loadTokens } from '../tokens/dtcg.js';
import type { RepoAnalysis } from './detect.js';
import { findPackages } from './packages.js';

export interface FoundTokens {
  config: TokensConfig;
  /** How many tokens the files define. */
  count: number;
  notes: string[];
}

/** Folders a tokens file isn't looked for in. Build output is searched: tokens are often built into dist/. */
const SKIP = new Set(['node_modules', 'test', 'tests', '__tests__', 'docs', 'coverage', '.git']);
const NOT_TOKENS = /^(package|package-lock|tsconfig.*|jsconfig|custom-elements|composer|bower|lerna|nx|project|angular|turbo|\.eslintrc|manifest)\.json$/i;
const MAX_SIZE = 4 * 1024 * 1024;

export async function findDesignTokens(analysis: RepoAnalysis, dsNames: readonly string[]): Promise<FoundTokens | undefined> {
  const root = analysis.root;
  const folders = new Map<string, string>(); // folder from the root -> package name
  const scopes = new Set(dsNames.filter((n) => n.startsWith('@')).map((n) => n.split('/')[0]!));
  const inScope = (name: string | undefined) => Boolean(name && (dsNames.includes(name) || scopes.has(name.split('/')[0]!)));

  for (const name of dsNames) {
    const dir = analysis.dependencies.get(name)?.info?.dir;
    if (dir !== undefined) folders.set(dir, name);
  }
  // Packages of the same scope in the repo, such as packages/ds-tokens named @failte/tokens.
  for (const pkg of (await findPackages(root)).packages) if (inScope(pkg.name)) folders.set(pkg.dir, pkg.name!);
  // And installed, in the root's node_modules and each app's.
  for (const base of new Set(['', ...analysis.apps.map((a) => a.pkg.dir)])) {
    for (const scope of scopes) {
      const dir = posix.join(base, 'node_modules', scope);
      if (!existsSync(join(root, dir))) continue;
      for (const name of readdirSync(join(root, dir)).sort()) folders.set(posix.join(dir, name), `${scope}/${name}`);
    }
  }

  const found: { file: string; count: number; folder: string }[] = [];
  for (const folder of [...folders.keys()].sort()) {
    for (const file of tokenFiles(root, folder)) {
      const { tokens } = loadTokens(root, [file]);
      if (tokens.length > 0) found.push({ file, count: tokens.length, folder });
    }
  }
  if (found.length === 0) return undefined;
  // The package with the most tokens is the design system's; its files are all used.
  const best = found.reduce((a, b) => (b.count > a.count ? b : a));
  const files = found.filter((f) => f.folder === best.folder);
  const { tokens } = loadTokens(root, files.map((f) => f.file));
  const notes: string[] = [];
  const fromCss = cssPrefix(root, best.folder, tokens.map((t) => t.name));
  let prefix = fromCss;
  if (!prefix) {
    const scope = [...scopes][0]?.slice(1);
    prefix = scope ? `--${scope}-` : '--';
    notes.push(`Check tokens.cssPrefix, "${prefix}": no stylesheet in ${folders.get(best.folder)} sets the tokens, so it's a guess. It's what comes before a token's name in var(), such as var(${prefix}${tokens[0]?.name ?? 'color-primary'}).`);
  }
  const others = found.filter((f) => f.folder !== best.folder);
  if (others.length > 0) notes.push(`Also found design tokens in ${others.map((f) => f.file).join(', ')}, which aren't used. Add them to tokens.files if they're the design system's too.`);
  // A tokens package with a JavaScript entry is imported in code too.
  const name = folders.get(best.folder);
  const modules = name && hasScriptEntry(root, best.folder) ? [name] : undefined;
  return { config: { files: files.map((f) => f.file), cssPrefix: prefix, ...(modules ? { modules } : {}) }, count: tokens.length, notes };
}

/** JSON files in a package that may hold tokens, up to three folders down: those named like tokens first. */
function tokenFiles(root: string, folder: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(join(root, dir)).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const path = posix.join(dir, name);
      let stat;
      try {
        stat = statSync(join(root, path));
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        if (depth < 3 && !SKIP.has(name) && !name.startsWith('.')) walk(path, depth + 1);
      } else if (name.endsWith('.json') && !NOT_TOKENS.test(name) && stat.size <= MAX_SIZE && hasValue(root, path)) {
        out.push(path);
      }
    }
  };
  walk(folder, 0);
  return out.sort((a, b) => Number(!/tokens?\b/i.test(b)) - Number(!/tokens?\b/i.test(a)) || a.localeCompare(b, 'en'));
}

function hasValue(root: string, path: string): boolean {
  try {
    return readFileSync(join(root, path), 'utf8').includes('"$value"');
  } catch {
    return false;
  }
}

/** The prefix the package's own CSS sets its tokens with: `--failte-` from `--failte-color-brand-primary: #5b2bd6;`. */
function cssPrefix(root: string, folder: string, names: string[]): string | undefined {
  const sheets: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: string[];
    try {
      entries = readdirSync(join(root, dir));
    } catch {
      return;
    }
    for (const name of entries) {
      const path = posix.join(dir, name);
      if (name.endsWith('.css')) sheets.push(path);
      else if (depth < 3 && !name.includes('.') && name !== 'node_modules') walk(path, depth + 1);
    }
  };
  walk(folder, 0);
  const wanted = [...names].sort((a, b) => b.length - a.length);
  for (const sheet of sheets) {
    let text: string;
    try {
      text = readFileSync(join(root, sheet), 'utf8');
    } catch {
      continue;
    }
    for (const m of text.matchAll(/(--[\w-]*?)([\w-]+)\s*:/g)) {
      const full = `${m[1]}${m[2]}`;
      const name = wanted.find((n) => full.endsWith(`-${n}`) || full === `--${n}`);
      if (name) return full.slice(0, full.length - name.length);
    }
  }
  return undefined;
}

/** Whether a package's package.json gives a JavaScript entry: `main`, `module` or `exports`. */
function hasScriptEntry(root: string, folder: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as Record<string, unknown>;
    const entry = [pkg.main, pkg.module].find((e): e is string => typeof e === 'string');
    if (entry) return /\.(m?js|cjs|ts|mts)$/.test(entry);
    return pkg.exports !== undefined;
  } catch {
    return false;
  }
}
