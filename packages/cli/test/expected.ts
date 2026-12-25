// Compares scans of samples/ with samples/expected/, the hand-written ground truth:
// every field of every instance, and every other section of the app files and summary.json.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Platform } from '../src/platforms.js';
import { CONTRACT_SCHEMAS, SAMPLES } from './helpers.js';

/**
 * Instance fields that don't apply to a platform, and why. They're still compared: an instance of
 * the platform must leave them out, and a test checks no expected instance sets one.
 */
export const NOT_APPLYING: Record<Platform, Record<string, string>> = {
  react: {
    guessed: 'only Angular matches a tag by a naming convention',
    filePlatform: 'only React Native picks a file by platform, as in Button.ios.tsx',
    registered: 'only Vue registers components',
    case: 'only Vue templates write a tag in PascalCase or kebab-case',
  },
  'react-native': {
    guessed: 'only Angular matches a tag by a naming convention',
    registered: 'only Vue registers components',
    case: 'only Vue templates write a tag in PascalCase or kebab-case',
  },
  vue: {
    guessed: 'only Angular matches a tag by a naming convention',
    parent: 'only JSX names a subcomponent through its parent, as in <Modal.Header>',
    filePlatform: 'only React Native picks a file by platform, as in Button.ios.tsx',
  },
  angular: {
    alias: 'a selector is used as declared, never imported under another name',
    parent: 'only JSX names a subcomponent through its parent, as in <Modal.Header>',
    filePlatform: 'only React Native picks a file by platform, as in Button.ios.tsx',
    registered: 'only Vue registers components',
    case: 'only Vue templates write a tag in PascalCase or kebab-case',
  },
  'web-components': {
    guessed: 'only Angular matches a tag by a naming convention',
    alias: 'a tag is used as defined, never imported under another name',
    parent: 'only JSX names a subcomponent through its parent, as in <Modal.Header>',
    via: 'a tag is defined globally, not imported through other files',
    package: 'a tag is used without an import, so its package is never known',
    builtOn: 'a wrapper is built on a third-party component only when its package is known, which a tag never says',
    filePlatform: 'only React Native picks a file by platform, as in Button.ios.tsx',
    registered: 'only Vue registers components',
    case: 'only Vue templates write a tag in PascalCase or kebab-case',
  },
};

/**
 * Fields that are never compared field by field. `file`, `line` and `component` pair the instances,
 * and `platform` picks them. The expected files don't record `column`, `adapter` or `entry`.
 */
const NOT_COMPARED = new Set(['file', 'line', 'component', 'platform', 'column', 'adapter', 'entry']);

/** Every instance field that's compared, from the contract, so a new field is compared as soon as it's added. */
export const COMPARABLE_FIELDS: string[] = Object.keys(
  (CONTRACT_SCHEMAS['instance.json'] as { $defs: { fields: { properties: object } } }).$defs.fields.properties,
).filter((field) => !NOT_COMPARED.has(field));

export const SAMPLE_APPS = ['web-react', 'mobile-rn', 'web-vue', 'web-angular', 'web-components', 'web-tailwind', 'web-tailwind3'] as const;

/** An instance as the expected files and instances.jsonl hold it; only the pairing keys are typed. */
export type Found = { file: string; line: number; component: string | null; column?: number } & Record<string, unknown>;

export interface Difference {
  file: string;
  line: number;
  component: string | null;
  /** `instance` when the whole instance is missing or extra, otherwise the field, such as `alias` or `props.variant`. */
  field: string;
  expected: unknown;
  actual: unknown;
}

const ABSENT = Symbol('absent');

/** The expected instances of a platform, from every app's file in samples/expected/. */
export function expectedInstances(platform: string, root = SAMPLES): Found[] {
  return SAMPLE_APPS.flatMap((app) => {
    const file = JSON.parse(readFileSync(join(root, 'expected', `${app}.json`), 'utf8')) as { instances: Found[] };
    return file.instances.filter((i) => i.platform === platform);
  });
}

/**
 * Pairs expected and actual instances by file, line and component, and compares the given fields.
 * When the same component appears more than once on a line, expected instances are taken in marker
 * order and actual ones in column order. Returns every difference, sorted by file and line.
 */
export function compareInstances(expected: Found[], actual: Found[], fields: readonly string[] = COMPARABLE_FIELDS): Difference[] {
  const groups = new Map<string, { expected: Found[]; actual: Found[] }>();
  const group = (i: Found) => {
    const key = JSON.stringify([i.file, i.line, i.component]);
    let entry = groups.get(key);
    if (!entry) groups.set(key, (entry = { expected: [], actual: [] }));
    return entry;
  };
  for (const i of expected) group(i).expected.push(i);
  for (const i of actual) group(i).actual.push(i);

  const differences: Difference[] = [];
  for (const { expected: want, actual: got } of groups.values()) {
    got.sort((a, b) => (a.column ?? 0) - (b.column ?? 0));
    for (let n = 0; n < Math.max(want.length, got.length); n++) {
      const e = want[n];
      const a = got[n];
      if (!a) differences.push(whole(e!, e, ABSENT));
      else if (!e) differences.push(whole(a, ABSENT, a));
      else differences.push(...compareFields(e, a, fields));
    }
  }
  return differences.sort((x, y) => x.file.localeCompare(y.file) || x.line - y.line);
}

function whole(where: Found, expected: unknown, actual: unknown): Difference {
  return { file: where.file, line: where.line, component: where.component, field: 'instance', expected, actual };
}

function compareFields(e: Found, a: Found, fields: readonly string[]): Difference[] {
  const out: Difference[] = [];
  const check = (field: string, want: unknown, got: unknown) => {
    if (!isDeepStrictEqual(want, got)) {
      out.push({ file: e.file, line: e.line, component: e.component, field, expected: want, actual: got });
    }
  };
  for (const field of fields) {
    if (field === 'props') {
      // Only the props the expected instance lists are compared.
      const want = (e.props ?? {}) as Record<string, unknown>;
      const got = (a.props ?? {}) as Record<string, unknown>;
      for (const name of Object.keys(want)) check(`props.${name}`, want[name], name in got ? got[name] : ABSENT);
    } else {
      // A field the expected instance leaves out must be absent.
      check(field, field in e ? e[field] : ABSENT, field in a ? a[field] : ABSENT);
    }
  }
  return out;
}

function show(value: unknown): string {
  return value === ABSENT ? '(absent)' : JSON.stringify(value);
}

/** One line per difference, such as `apps/web-react/src/App.tsx:18 Button alias: expected "DSButton", actual (absent)`. */
export function formatDifference(d: Difference): string {
  const where = `${d.file}:${d.line} ${d.component ?? '(unresolved)'}`;
  if (d.field === 'instance') {
    return d.actual === ABSENT ? `${where}: missing, expected ${show(d.expected)}` : `${where}: extra, found ${show(d.actual)}`;
  }
  return `${where} ${d.field}: expected ${show(d.expected)}, actual ${show(d.actual)}`;
}

/**
 * Every difference between two values, one line each, named by its path, such as
 * `totals.byPlatform.react.bySource.ds: expected 18, actual 17`. Objects are compared key by key
 * and arrays item by item; a list of a different length is reported whole.
 */
export function compareValues(path: string, expected: unknown, actual: unknown): string[] {
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (isObject(expected) && isObject(actual)) {
    const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])];
    return keys.flatMap((key) =>
      compareValues(`${path}.${key}`, key in expected ? expected[key] : ABSENT, key in actual ? actual[key] : ABSENT),
    );
  }
  if (Array.isArray(expected) && Array.isArray(actual) && expected.length === actual.length) {
    return expected.flatMap((item, i) => compareValues(`${path}[${i}]`, item, actual[i]));
  }
  return isDeepStrictEqual(expected, actual) ? [] : [`${path}: expected ${show(expected)}, actual ${show(actual)}`];
}

/** Scan results and expected files, read as JSON. */
type Json = Record<string, any>;

/** One app's scan of its own repo, built by samples/scripts/build-repos.mjs and scanned on its own. */
export interface AppScan {
  snapshot: Json;
  instances: Found[];
  /** values.jsonl: hardcoded and unresolved style values. */
  values: Json[];
}

/** The samples folder whose package.json names the app, as `apps/<folder>`. */
export function appPath(app: string, root: string): string | undefined {
  const folder = readdirSync(join(root, 'apps')).find((dir) => {
    try {
      return JSON.parse(readFileSync(join(root, 'apps', dir, 'package.json'), 'utf8')).name === `sample-${app}`;
    } catch {
      return false;
    }
  });
  return folder && `apps/${folder}`;
}

/** The platform of the most specific entry in samples/ds-scanner.config.json that covers a folder. */
export function entryPlatform(path: string, root: string): string | undefined {
  const config = JSON.parse(readFileSync(join(root, 'ds-scanner.config.json'), 'utf8')) as { platforms: Record<string, { paths?: string[] }> };
  const covering = Object.entries(config.platforms).flatMap(([platform, { paths = ['**'] }]) =>
    paths.map((glob) => ({ platform, prefix: glob.replace(/\*\*$/, '') })).filter(({ prefix }) => `${path}/`.startsWith(prefix)),
  );
  return covering.sort((a, b) => b.prefix.length - a.prefix.length)[0]?.platform;
}

/**
 * An app's expected file, everything but `instances`, as the scan of its repo gives it: the folder
 * it came from and the entry that covers it in samples/, its installed versions, its totals and its
 * ignored files. Instances are compared by compareInstances.
 */
export function scannedApp(app: string, scan: AppScan, root = SAMPLES): Json {
  const path = appPath(app, root);
  const counts = scan.snapshot.instances as Record<string, Record<string, number>>;
  const sum = (bySource: Record<string, number>) => Object.values(bySource).reduce((n, c) => n + c, 0);
  const byPlatform = Object.fromEntries(
    Object.entries(counts)
      .filter(([, bySource]) => sum(bySource) > 0)
      .map(([platform, bySource]) => [platform, { instances: sum(bySource), bySource, dsComponents: scan.snapshot.components[platform] ?? {} }]),
  );
  return {
    app,
    path,
    defaultPlatform: path && entryPlatform(path, root),
    packages: (scan.snapshot.versions as Json[]).map((v) => ({ name: v.package, installed: v.installed })),
    totals: { instances: Object.values(counts).reduce((n, bySource) => n + sum(bySource), 0), byPlatform },
    ignoredFiles: (scan.snapshot.ignoredFiles as string[]).map((file) => `${path}/${file}`),
    tokens: { coverage: scan.snapshot.tokenCoverage.repo, values: expectedValues(scan.values, (file) => `${path}/${file}`) },
  };
}

/**
 * Style values as the expected files give them: where each is, its category and kind, and its
 * suggestion's token, match and difference. The markers don't give the value or property, and the
 * scan's order, by file and position, is the markers' order.
 */
export function expectedValues(values: Json[], file: (f: string) => string = (f) => f): Json[] {
  return values.map((v) => ({
    file: file(v.file),
    line: v.line,
    category: v.category,
    kind: v.kind,
    ...(v.suggestion
      ? { suggestion: { token: v.suggestion.token, match: v.suggestion.match, ...(v.suggestion.difference === undefined ? {} : { difference: v.suggestion.difference }) } }
      : {}),
  }));
}

/** The apps of samples/expected/summary.json, as each app's scan of its own repo gives them. */
export function scannedSummary(apps: Record<string, AppScan>, root = SAMPLES): Json {
  return {
    apps: Object.entries(apps).map(([app, scan]) => {
      const { totals, packages } = scannedApp(app, scan, root);
      const counts = Object.values(scan.snapshot.instances as Record<string, Record<string, number>>);
      return { app, instances: totals.instances, unresolved: counts.reduce((n, bySource) => n + (bySource.unresolved ?? 0), 0), packages };
    }),
  };
}

/** samples/expected/summary.json, without `note`. */
export function expectedSummary(root = SAMPLES): Json {
  const { note: _note, ...summary } = JSON.parse(readFileSync(join(root, 'expected', 'summary.json'), 'utf8')) as Json;
  return summary;
}

/** An app's expected file. */
export function expectedApp(app: string, root = SAMPLES): Json {
  return JSON.parse(readFileSync(join(root, 'expected', `${app}.json`), 'utf8')) as Json;
}
