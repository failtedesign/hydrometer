#!/usr/bin/env node
// Builds samples/expected/*.json, the free results a scan of the samples must give, from the `expect:`
// markers in the sample apps. The markers are the hand-written ground truth; this script only collects
// and totals them. Free results list only design system and unresolved instances, so the others are
// left out of what's written. Other scripts can import collect() for every marker.
//
// Marker format, on the same line as the instance it describes:
//   expect: <source> <Component> [key=value ...]
//   expect: unresolved
//   expect: none
// A line with several instances has one marker for each, in the order the instances appear.
// `expect: none` marks a line that shows something not counted, such as a fragment or an HTML
// element. It adds no instance, so a scan that counts one there finds an extra instance.
// source is one of: ds, local, third-party, unresolved
// Keys are the contract's instance fields (packages/contract). The list fields take comma-separated
// values (via=a.ts,b.ts), props and passedTo take JSON without spaces (props={"...":true}; write a space in a
// value as \u0020), and guessed=true and recovered=true are booleans. Every ds marker lists all its props, {} for none.
// Every instance has a syntax. In .tsx and .jsx files it's jsx and in .vue files it's template,
// unless the marker says otherwise (syntax=createElement). In other files, such as .ts and .html,
// which can hold render functions, Angular templates, Lit templates or plain HTML, every marker must say it.
//
// Style markers, on the same line as the value they describe, give token coverage:
//   expect-style: token <category>
//   expect-style: hardcoded <category> exact=<token> | nearest=<token>~<difference> | none
//   expect-style: unresolved <category>
// category is one of: color, spacing, type, radius, shadow. A value that refers to a variable is
// counted where the variable is set, so its marker is there; a neutral value, such as 0, has none.
// For a nearest match, the difference is a CIEDE2000 difference for colors, and the value less
// the token's in pixels for lengths.
//
// Usage: node samples/scripts/build-expected.mjs

import { readFileSync, writeFileSync, readdirSync, mkdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(root, 'ds-scanner.config.json'), 'utf8'));
const catalog = JSON.parse(readFileSync(join(root, 'ds-components.json'), 'utf8'));
// An Angular selector list, such as "ftng-badge, ftng-label", goes by its first element name.
for (const c of catalog.components) {
  for (const [p, name] of Object.entries(c.platforms)) {
    const parts = name.split(',').map((s) => s.trim());
    if (parts.length > 1) c.platforms[p] = parts.find((s) => /^[a-zA-Z][\w-]*$/.test(s)) ?? parts[0];
  }
}

const apps = {
  'web-react': 'react',
  'mobile-rn': 'react-native',
  'web-vue': 'vue',
  'web-angular': 'angular',
  'web-components': 'web-components',
  'web-tailwind': 'react',
  'web-tailwind3': 'vue',
};

const SOURCES = new Set(['ds', 'local', 'third-party', 'unresolved']);
const EXTENSIONS = /\.(tsx|ts|jsx|js|vue|html)$/;
const IGNORED = [/\.test\./, /\.stories\./, /(^|\/)node_modules\//, /(^|\/)dist\//];
const MARKER = /expect:\s*(.*?)\s*(?:\*\/|-->|(?=expect:)|$)/g;
const LISTS = new Set(['via']);
/** Fields an extension's markers add that hold a list, given to collect(). */
let extraLists = new Set();
const BOOLEANS = new Set(['guessed', 'recovered']);
const SYNTAXES = new Set(['jsx', 'createElement', 'h', 'template', 'html', 'input']);
const STYLE_EXTENSIONS = /\.(css|scss|less|html|vue|ts|tsx|js|jsx)$/;
const STYLE_MARKER = /expect-style:\s*(.*?)\s*(?:\*\/|-->|(?=expect-style:)|$)/g;
const CATEGORIES = ['color', 'spacing', 'type', 'radius', 'shadow'];

/** An app's style markers: every value token coverage counts, in file and line order. */
function styleMarkers(appDir, dir = root) {
  const found = [];
  // In the scan's order: by file, as the scan sorts them, then by position.
  for (const file of walk(appDir).filter((f) => STYLE_EXTENSIONS.test(f)).sort((a, b) => relative(dir, a).localeCompare(relative(dir, b), 'en'))) {
    const rel = relative(dir, file);
    if (IGNORED.some((re) => re.test(rel))) continue;
    readFileSync(file, 'utf8').split('\n').forEach((text, index) => {
      for (const match of text.matchAll(STYLE_MARKER)) {
        const where = `${rel}:${index + 1}`;
        const [kind, category, detail, ...rest] = match[1].split(/\s+/).filter(Boolean);
        if (!['token', 'hardcoded', 'unresolved'].includes(kind)) throw new Error(`${where} unknown style marker "${kind}"`);
        if (!CATEGORIES.includes(category)) throw new Error(`${where} unknown category "${category}"`);
        if (rest.length > 0 || (kind !== 'hardcoded' && detail)) throw new Error(`${where} too much after expect-style: ${kind} ${category}`);
        const value = { file: rel, line: index + 1, category, kind };
        if (kind === 'hardcoded') {
          if (!detail) throw new Error(`${where} a hardcoded marker needs exact=, nearest= or none`);
          const exact = /^exact=(.+)$/.exec(detail);
          const nearest = /^nearest=(.+)~(-?\d+(?:\.\d+)?)$/.exec(detail);
          if (exact) value.suggestion = { token: exact[1], match: 'exact' };
          else if (nearest) value.suggestion = { token: nearest[1], match: 'nearest', difference: Number(nearest[2]) };
          else if (detail !== 'none') throw new Error(`${where} "${detail}" is not exact=, nearest= or none`);
        }
        found.push(value);
      }
    });
  }
  return found;
}

/** Token coverage from style markers, as snapshot.json gives it for a repo. */
export function tokenCoverage(markers) {
  const coverage = Object.fromEntries([...CATEGORIES, 'all'].map((c) => [c, { tokens: 0, hardcoded: 0, unresolved: 0, coverage: null }]));
  for (const m of markers) {
    for (const key of [m.category, 'all']) {
      const c = coverage[key];
      if (m.kind === 'token') c.tokens++;
      else if (m.kind === 'hardcoded') c.hardcoded++;
      else c.unresolved++;
    }
  }
  for (const c of Object.values(coverage)) {
    const total = c.tokens + c.hardcoded;
    c.coverage = total === 0 ? null : Math.round((c.tokens / total) * 1000) / 1000;
  }
  return coverage;
}
const DEFAULT_SYNTAX = { '.tsx': 'jsx', '.jsx': 'jsx', '.vue': 'template' };

/** The syntax a marker gives, or the default for its file. Throws when the file has no default. */
function syntaxOf(given, rel, where) {
  const extension = rel.slice(rel.lastIndexOf('.'));
  const syntax = given ?? DEFAULT_SYNTAX[extension];
  if (!syntax) throw new Error(`${where} a marker in a ${extension} file needs syntax=, such as syntax=template`);
  if (!SYNTAXES.has(syntax)) throw new Error(`${where} unknown syntax "${syntax}"`);
  return syntax;
}

/** A marker's key=value pair, with list and JSON values parsed. */
function attribute(pair, where) {
  const at = pair.indexOf('=');
  if (at < 1) throw new Error(`${where} "${pair}" is not key=value`);
  const key = pair.slice(0, at);
  const value = pair.slice(at + 1);
  if (LISTS.has(key) || extraLists.has(key)) return [key, value.split(',')];
  if (key === 'props' || key === 'passedTo') return [key, JSON.parse(value)];
  if (BOOLEANS.has(key)) {
    if (value !== 'true') throw new Error(`${where} ${key} can only be true`);
    return [key, true];
  }
  return [key, value];
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/**
 * Every marker in every app: each app's instances of every source, its installed design system
 * packages, its counts, ignored files and token coverage, and the style markers across apps.
 */
export function collect(dir = root, { lists = [] } = {}) {
extraLists = new Set(lists);
const results = [];
const allStyleMarkers = [];

for (const [app, defaultPlatform] of Object.entries(apps)) {
  const appDir = join(dir, 'apps', app);
  const files = walk(appDir).filter((f) => EXTENSIONS.test(f));
  const instances = [];
  const ignoredFiles = [];

  for (const file of files) {
    const rel = relative(dir, file);
    if (IGNORED.some((re) => re.test(rel))) {
      ignoredFiles.push(rel);
      continue;
    }
    readFileSync(file, 'utf8').split('\n').forEach((text, index) => {
      for (const match of text.matchAll(MARKER)) {
        const [source, ...rest] = match[1].split(/\s+/).filter(Boolean);
        if (source === 'none') {
          if (rest.length > 0) throw new Error(`${rel}:${index + 1} expect: none takes nothing after it`);
          continue;
        }
        if (!SOURCES.has(source)) throw new Error(`${rel}:${index + 1} unknown source "${source}"`);
        const component = source === 'unresolved' ? null : rest.shift();
        const attrs = Object.fromEntries(rest.map((pair) => attribute(pair, `${rel}:${index + 1}`)));
        const { platform = defaultPlatform, syntax, ...extra } = attrs;
        if (source === 'ds' && !extra.props) throw new Error(`${rel}:${index + 1} a ds marker needs props=, {} for none`);
        const where = `${rel}:${index + 1}`;
        instances.push({ file: rel, line: index + 1, platform, source, component, syntax: syntaxOf(syntax, rel, where), ...extra });
      }
    });
  }

  const lock = JSON.parse(readFileSync(join(appDir, 'package-lock.json'), 'utf8'));
  const packages = Object.entries(lock.packages)
    .filter(([key]) => key.startsWith('node_modules/@failte/'))
    .map(([key, value]) => {
      const name = key.replace('node_modules/', '');
      return { name, installed: value.version };
    });

  const platforms = [...new Set(instances.map((i) => i.platform))];
  const byPlatform = Object.fromEntries(
    platforms.map((p) => {
      const list = instances.filter((i) => i.platform === p);
      const bySource = {};
      for (const i of list) bySource[i.source] = (bySource[i.source] ?? 0) + 1;
      const byComponent = {};
      for (const i of list.filter((x) => x.source === 'ds')) byComponent[i.component] = (byComponent[i.component] ?? 0) + 1;
      return [p, { instances: list.length, bySource, dsComponents: byComponent }];
    }),
  );

  const markers = styleMarkers(appDir, dir);
  allStyleMarkers.push(...markers);
  results.push({
    app,
    path: `apps/${app}`,
    defaultPlatform,
    packages,
    totals: { instances: instances.length, byPlatform },
    ignoredFiles,
    tokens: { coverage: tokenCoverage(markers), values: markers.filter((m) => m.kind !== 'token') },
    instances,
  });
}

return { root, config, catalog, apps, results, allStyleMarkers };
}

/** The sources free results list. */
const LISTED = new Set(['ds', 'unresolved']);

/** An app's free results: only design system and unresolved instances, and their counts. */
export function freeApp(r) {
  const instances = r.instances
    .filter((i) => LISTED.has(i.source));
  const byPlatform = Object.fromEntries(
    Object.entries(r.totals.byPlatform).flatMap(([p, t]) => {
      const bySource = Object.fromEntries(Object.entries(t.bySource).filter(([s]) => LISTED.has(s)));
      const count = Object.values(bySource).reduce((n, c) => n + c, 0);
      return count > 0 ? [[p, { instances: count, bySource, dsComponents: t.dsComponents }]] : [];
    }),
  );
  return { ...r, totals: { instances: instances.length, byPlatform }, instances };
}

/** The free summary: each app's counts and packages, and token coverage across the apps. */
export function freeSummary(results, allStyleMarkers) {
  return {
    note: 'Generated by samples/scripts/build-expected.mjs from the expect: markers. Do not edit by hand.',
    apps: results.map((r) => ({
      app: r.app,
      instances: r.totals.instances,
      unresolved: r.instances.filter((i) => i.source === 'unresolved').length,
      packages: r.packages,
    })),
    tokenCoverage: {
      measured: results.length,
      notMeasured: 0,
      coverage: tokenCoverage(allStyleMarkers),
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { results, allStyleMarkers } = collect();
  const free = results.map(freeApp);
  const summary = freeSummary(free, allStyleMarkers);
  mkdirSync(join(root, 'expected'), { recursive: true });
  for (const r of free) writeFileSync(join(root, 'expected', `${r.app}.json`), JSON.stringify(r, null, 2) + '\n');
  writeFileSync(join(root, 'expected', 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  for (const a of summary.apps) console.log(`${a.app.padEnd(16)} ${String(a.instances).padStart(3)} instances  unresolved ${a.unresolved}`);
}
