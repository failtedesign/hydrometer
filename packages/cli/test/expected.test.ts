import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScan } from '../src/commands/scan.js';
import { PLATFORMS } from '../src/platforms.js';
import {
  COMPARABLE_FIELDS,
  NOT_APPLYING,
  SAMPLE_APPS,
  compareInstances,
  compareValues,
  expectedApp,
  expectedValues,
  expectedInstances,
  expectedSummary,
  formatDifference,
  scannedApp,
  scannedSummary,
  type AppScan,
  type Found,
} from './expected.js';
import { checkResults, fakeIo, SAMPLES } from './helpers.js';

const FILE = 'apps/web-react/src/App.tsx';
const at = (line: number, component: string | null, extra: Record<string, unknown> = {}): Found => ({
  file: FILE,
  line,
  component,
  source: 'ds',
  ...extra,
});
const report = (expected: Found[], actual: Found[], fields = ['source', 'alias', 'props', 'syntax']) =>
  compareInstances(expected, actual, fields).map(formatDifference);

describe('comparing instances', () => {
  it('reports nothing when the scan matches', () => {
    const instances = [at(3, 'Card'), at(4, 'Button', { alias: 'DSButton' })];
    expect(report(instances, structuredClone(instances))).toEqual([]);
  });

  it('reports a missing instance', () => {
    expect(report([at(3, 'Card'), at(4, 'Button')], [at(3, 'Card')])).toEqual([
      `${FILE}:4 Button: missing, expected {"file":"${FILE}","line":4,"component":"Button","source":"ds"}`,
    ]);
  });

  it('reports an extra instance', () => {
    expect(report([at(3, 'Card')], [at(3, 'Card'), at(9, null, { source: 'unresolved' })])).toEqual([
      `${FILE}:9 (unresolved): extra, found {"file":"${FILE}","line":9,"component":null,"source":"unresolved"}`,
    ]);
  });

  it('pairs by component, so a different component on the same line is missing plus extra', () => {
    expect(report([at(3, 'Card')], [at(3, 'Panel')])).toEqual([
      expect.stringContaining(`${FILE}:3 Card: missing`),
      expect.stringContaining(`${FILE}:3 Panel: extra`),
    ]);
  });

  it('names the field, expected value and actual value of a wrong field', () => {
    expect(report([at(4, 'Button', { source: 'ds' })], [at(4, 'Button', { source: 'local' })])).toEqual([
      `${FILE}:4 Button source: expected "ds", actual "local"`,
    ]);
  });

  it('reports a field the expected instance leaves out as one that should be absent', () => {
    expect(report([at(4, 'Button')], [at(4, 'Button', { alias: 'DSButton' })])).toEqual([
      `${FILE}:4 Button alias: expected (absent), actual "DSButton"`,
    ]);
    expect(report([at(4, 'Button', { alias: 'DSButton' })], [at(4, 'Button')])).toEqual([
      `${FILE}:4 Button alias: expected "DSButton", actual (absent)`,
    ]);
  });

  it('compares syntax like every other field', () => {
    expect(report([at(4, 'Button', { syntax: 'jsx' })], [at(4, 'Button', { syntax: 'jsx' })])).toEqual([]);
    expect(report([at(4, 'Button', { syntax: 'h' })], [at(4, 'Button', { syntax: 'jsx' })])).toEqual([
      `${FILE}:4 Button syntax: expected "h", actual "jsx"`,
    ]);
    expect(report([at(4, 'Button')], [at(4, 'Button', { syntax: 'jsx' })])).toEqual([
      `${FILE}:4 Button syntax: expected (absent), actual "jsx"`,
    ]);
  });

  it('compares every contract field but the pairing keys, column, adapter and entry, by default', () => {
    expect(COMPARABLE_FIELDS).toEqual(expect.arrayContaining(['source', 'syntax', 'props', 'alias', 'parent', 'via', 'wraps', 'filePlatform', 'registered', 'case', 'recovered']));
    expect(COMPARABLE_FIELDS).not.toEqual(expect.arrayContaining(['column']));
    expect(compareInstances([at(4, 'Button')], [at(4, 'Button', { registered: 'global' })]).map(formatDifference)).toEqual([
      `${FILE}:4 Button registered: expected (absent), actual "global"`,
    ]);
  });

  it('compares only the props the expected instance lists', () => {
    const want = at(4, 'Button', { props: { '...': true } });
    expect(report([want], [at(4, 'Button', { props: { '...': true, variant: 'primary' } })])).toEqual([]);
    expect(report([at(4, 'Button')], [at(4, 'Button', { props: { variant: 'primary' } })])).toEqual([]);
    expect(report([want], [at(4, 'Button', { props: { variant: 'primary' } })])).toEqual([
      `${FILE}:4 Button props....: expected true, actual (absent)`,
    ]);
  });

  it('ignores fields it is not given, and column', () => {
    const want = at(4, 'Button', { wraps: 'Card' });
    expect(report([want], [at(4, 'Button', { column: 7, adapter: 'react', entry: 'react' })])).toEqual([]);
  });

  it('pairs a repeated component on one line in column order', () => {
    const expected = [at(5, 'Card'), at(5, 'Button', { alias: 'Save' }), at(5, 'Button', { alias: 'Cancel' })];
    // The scan lists them out of order; columns put them back.
    const actual = [
      at(5, 'Button', { alias: 'Cancel', column: 40 }),
      at(5, 'Card', { column: 7 }),
      at(5, 'Button', { alias: 'Save', column: 20 }),
    ];
    expect(report(expected, actual)).toEqual([]);

    actual[0]!.alias = 'Close';
    expect(report(expected, actual)).toEqual([`${FILE}:5 Button alias: expected "Cancel", actual "Close"`]);
  });

  it('reports every difference, sorted by file and line', () => {
    const lines = report(
      [at(9, 'Card'), at(2, 'Button', { source: 'ds' }), { ...at(1, 'Alert'), file: 'apps/a.tsx' }],
      [at(2, 'Button', { source: 'local' }), at(7, 'Modal')],
    );
    expect(lines).toEqual([
      expect.stringContaining('apps/a.tsx:1 Alert: missing'),
      expect.stringContaining(`${FILE}:2 Button source`),
      expect.stringContaining(`${FILE}:7 Modal: extra`),
      expect.stringContaining(`${FILE}:9 Card: missing`),
    ]);
  });
});

describe('samples/expected/', () => {
  it('records every marker on a line, in order', () => {
    // Each app has one line where a component nests another and the same component appears twice.
    // The Tailwind apps are there for token coverage, so they're left out.
    for (const app of SAMPLE_APPS.filter((a) => !a.startsWith('web-tailwind'))) {
      const byLine = new Map<string, string[]>();
      for (const platform of PLATFORMS) {
        for (const i of expectedInstances(platform).filter((x) => x.file.startsWith(`apps/${app}/`))) {
          const key = `${i.file}:${i.line}`;
          byLine.set(key, [...(byLine.get(key) ?? []), String(i.component)]);
        }
      }
      const lines = [...byLine.values()].filter((c) => c.length === 3 && c[1] === c[2] && c[0] !== c[1]);
      expect(lines, app).toHaveLength(1);
    }
  });

  it('lists only contract fields as not applying, for every platform', () => {
    expect(Object.keys(NOT_APPLYING).sort()).toEqual([...PLATFORMS].sort());
    for (const fields of Object.values(NOT_APPLYING)) {
      for (const field of Object.keys(fields)) expect(COMPARABLE_FIELDS).toContain(field);
    }
  });

  it('never sets a field that does not apply to the platform', () => {
    for (const platform of PLATFORMS) {
      for (const i of expectedInstances(platform)) {
        const set = Object.keys(NOT_APPLYING[platform]).filter((field) => field in i);
        expect(set, `${i.file}:${i.line} ${i.component}`).toEqual([]);
      }
    }
  });

  it('gives every instance a syntax', () => {
    const missing = PLATFORMS.flatMap((p) => expectedInstances(p)).filter((i) => !i.syntax);
    expect(missing.map((i) => `${i.file}:${i.line}`)).toEqual([]);
  });
});

describe('comparing other values', () => {
  it('reports nothing when they match, whatever the key order', () => {
    expect(compareValues('totals', { a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toEqual([]);
  });

  it('names the path of each difference', () => {
    expect(
      compareValues('web-react.json', { totals: { bySource: { ds: 18, local: 8 } }, ignoredFiles: ['a'] }, { totals: { bySource: { ds: 17, local: 8, unresolved: 1 } }, ignoredFiles: ['b'] }),
    ).toEqual([
      'web-react.json.totals.bySource.ds: expected 18, actual 17',
      'web-react.json.totals.bySource.unresolved: expected (absent), actual 1',
      'web-react.json.ignoredFiles[0]: expected "a", actual "b"',
    ]);
  });

  it('reports a list of a different length whole', () => {
    expect(compareValues('summary.json.unusedCanonical', ['Tabs'], ['Tabs', 'Tooltip'])).toEqual([
      'summary.json.unusedCanonical: expected ["Tabs"], actual ["Tabs","Tooltip"]',
    ]);
  });
});

describe('a scan of samples/ matches samples/expected/', () => {
  let tmp: string;
  let actual: Found[];
  let values: Record<string, unknown>[];
  let snapshot: Record<string, any>;
  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'expected-test-'));
    const out = join(tmp, 'out');
    expect(await runScan([SAMPLES, '--out', out], fakeIo())).toBe(0);
    actual = readLines(await readFile(join(out, 'samples', 'instances.jsonl'), 'utf8')) as Found[];
    values = readLines(await readFile(join(out, 'samples', 'values.jsonl'), 'utf8'));
    snapshot = JSON.parse(await readFile(join(out, 'samples', 'snapshot.json'), 'utf8'));
  });
  afterAll(async () => {
    await checkResults(tmp);
    await rm(tmp, { recursive: true, force: true });
  });

  it.each(PLATFORMS)('%s instances, on every field', (platform) => {
    const differences = compareInstances(expectedInstances(platform), actual.filter((i) => i.platform === platform));
    expect(differences.map(formatDifference)).toEqual([]);
  });

  it('hardcoded and unresolved style values, with their suggestions, and token coverage', () => {
    const want = SAMPLE_APPS.flatMap((app) => expectedApp(app).tokens.values);
    const byPlace = (a: Record<string, unknown>, b: Record<string, unknown>) => String(a.file).localeCompare(String(b.file), 'en') || Number(a.line) - Number(b.line);
    expect(compareValues('values', [...want].sort(byPlace), expectedValues(values))).toEqual([]);
    expect(compareValues('tokenCoverage.repo', expectedSummary().tokenCoverage.coverage, snapshot.tokenCoverage.repo)).toEqual([]);
  });
});

// The seven apps, each built into its own repo by samples/scripts/build-repos.mjs and scanned
// on its own, give the whole of each app's expected file and the apps in summary.json.
describe('a scan of the sample repos matches samples/expected/', () => {
  let tmp: string;
  const apps: Record<string, AppScan> = {};
  beforeAll(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'expected-repos-test-'));
    const repos = join(tmp, 'repos');
    const out = join(tmp, 'out');
    execFileSync(process.execPath, [join(SAMPLES, 'scripts', 'build-repos.mjs'), repos], { stdio: 'pipe' });
    for (const app of SAMPLE_APPS) {
      expect(await runScan([join(repos, app), '--out', out], fakeIo()), app).toBe(0);
      apps[app] = {
        snapshot: JSON.parse(await readFile(join(out, app, 'snapshot.json'), 'utf8')),
        instances: readLines(await readFile(join(out, app, 'instances.jsonl'), 'utf8')) as Found[],
        values: readLines(await readFile(join(out, app, 'values.jsonl'), 'utf8')),
      };
    }
  }, 60_000);
  afterAll(async () => {
    await checkResults(tmp);
    await rm(tmp, { recursive: true, force: true });
  });

  it.each(SAMPLE_APPS)('%s instances, on every field, with paths relative to the repo', (app) => {
    const { path, instances } = expectedApp(app);
    // Paths in the repo don't have the app's folder in front, in `file` and in `via`.
    const inRepo = (file: string) => (file.startsWith(`${path}/`) ? file.slice(path.length + 1) : file);
    const want = (instances as Found[]).map((i) => ({ ...i, file: inRepo(i.file), ...(Array.isArray(i.via) ? { via: (i.via as string[]).map(inRepo) } : {}) }));
    expect(compareInstances(want, apps[app]!.instances).map(formatDifference)).toEqual([]);
  });

  it.each(SAMPLE_APPS)('%s.json: path, defaultPlatform, packages, totals and ignoredFiles', (app) => {
    const { instances: _instances, ...expected } = expectedApp(app);
    expect(compareValues(`${app}.json`, expected, scannedApp(app, apps[app]!))).toEqual([]);
  });

  it('the apps in summary.json', () => {
    // Its token coverage is the samples/ scan's, compared above.
    expect(compareValues('summary.json', { apps: expectedSummary().apps }, scannedSummary(apps))).toEqual([]);
  });
});

const readLines = (text: string) =>
  text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
