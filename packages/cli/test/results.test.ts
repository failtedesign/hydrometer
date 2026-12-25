import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runScan, type ScanDeps } from '../src/commands/scan.js';
import { CONFIG_FILE } from '../src/constants.js';
import { runGit } from '../src/scan/git.js';
import { checkResults, contractValidator, fakeIo, SAMPLES, writeFiles } from './helpers.js';

const VERSION = (JSON.parse(readFileSync(join(SAMPLES, '../packages/cli/package.json'), 'utf8')) as { version: string }).version;
const AT = new Date('2026-03-01T09:30:00.000Z');
const DEPS: ScanDeps = { git: runGit, clone: async () => Promise.reject(new Error('no clone')), now: () => AT };

let tmp: string;
let out: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'results-test-'));
  out = join(tmp, 'out');
});
afterEach(async () => {
  // Every results folder a test wrote is checked against the contract before it's removed.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));

describe('snapshot.json', () => {
  it('starts with the schema version, the scan time and the scanner version, as summary.json does', async () => {
    expect(await runScan([SAMPLES, '--out', out], fakeIo(), DEPS)).toBe(0);
    const snapshot = await readJson(join(out, 'samples', 'snapshot.json'));
    const header = { schemaVersion: '1.6', scannedAt: '2026-03-01T09:30:00.000Z', scannerVersion: VERSION };
    expect(Object.keys(snapshot).slice(0, 4)).toEqual(['schemaVersion', 'scannedAt', 'scannerVersion', 'name']);
    expect(snapshot).toMatchObject(header);
    expect(await readJson(join(out, 'summary.json'))).toMatchObject(header);
    expect(existsSync(join(out, 'samples', 'repo.json'))).toBe(false);
    // The samples are a folder inside this repo, so file links need its path in the repo.
    expect(snapshot.pathInRepo).toBe('samples/');
  });

  it("gives the uses of each design system component, by entry in config order, most used first, adding up to its design system instances", async () => {
    expect(await runScan([SAMPLES, '--out', out], fakeIo(), DEPS)).toBe(0);
    const snapshot = await readJson(join(out, 'samples', 'snapshot.json'));
    expect(Object.keys(snapshot.components)).toEqual(Object.keys(snapshot.entries));
    for (const [entry, uses] of Object.entries(snapshot.components as Record<string, Record<string, number>>)) {
      const counts = Object.values(uses);
      expect(counts).toEqual([...counts].sort((x, y) => y - x));
      expect(counts.reduce((sum, n) => sum + n, 0)).toBe(snapshot.instances[entry]?.ds ?? 0);
    }
  });

  it('is written for a failed repo, with its error and nothing used', async () => {
    const repo = join(tmp, 'no-config');
    await writeFiles(repo, { 'src/App.tsx': 'export const App = () => null;' });
    expect(await runScan([repo, '--out', out], fakeIo(), DEPS)).toBe(2);
    const snapshot = await readJson(join(out, 'no-config', 'snapshot.json'));
    expect(snapshot).toMatchObject({ schemaVersion: '1.6', status: 'failed', components: {} });
    expect(snapshot.error).toMatch(/has no ds-scanner\.config\.json/);
    const validate = contractValidator('snapshot.json');
    expect(validate(snapshot)).toBe(true);
    // A failed repo must say why, and a repo that didn't fail has no error.
    expect(validate({ ...snapshot, error: undefined })).toBe(false);
    expect(validate({ ...snapshot, status: 'ok' })).toBe(false);
  });

  it('replaces a results folder an older scan wrote with repo.json', async () => {
    const repo = join(tmp, 'web');
    await writeFiles(repo, { [CONFIG_FILE]: { platforms: { react: { packages: ['@failte/ds-react'] } } }, 'src/App.tsx': 'export const App = () => null;' });
    await writeFiles(out, { 'web/repo.json': '{}', 'web/stale.txt': 'old' });
    expect(await runScan([repo, '--out', out], fakeIo(), DEPS)).toBe(0);
    expect(existsSync(join(out, 'web', 'snapshot.json'))).toBe(true);
    expect(existsSync(join(out, 'web', 'repo.json'))).toBe(false);
    expect(existsSync(join(out, 'web', 'stale.txt'))).toBe(false);
  });
});

describe('scan --json', () => {
  it('prints only the summary and the snapshot to stdout, as written to disk, and the rest to stderr', async () => {
    const io = fakeIo();
    // The exit code is the same as without --json.
    expect(await runScan([SAMPLES, '--out', out, '--json'], io, DEPS)).toBe(0);
    const printed = JSON.parse(io.out());
    expect(contractValidator('scan-output.json')(printed)).toBe(true);
    expect(printed.summary).toEqual(await readJson(join(out, 'summary.json')));
    expect(printed.repos).toEqual([await readJson(join(out, 'samples', 'snapshot.json'))]);
    expect(printed).not.toHaveProperty('repos.0.instances.0');
    expect(io.err()).toContain('Scanning 1 repo into');
    expect(io.err()).toContain('samples: 63 files');
  });

  it('exits 2 for a failed repo, as without --json', async () => {
    const failing = join(tmp, 'no-config');
    await writeFiles(failing, { 'src/App.tsx': 'export const App = () => null;' });
    const io = fakeIo();
    expect(await runScan([failing, '--out', out, '--json'], io, DEPS)).toBe(2);
    expect(JSON.parse(io.out()).repos.map((r: { status: string }) => r.status)).toEqual(['failed']);
    expect(io.err()).toContain('no-config: failed.');
  });

  it('prints a failed repo whose folder was left alone, without writing it', async () => {
    const repo = join(tmp, 'web');
    await writeFiles(repo, { [CONFIG_FILE]: { platforms: { react: { packages: ['@failte/ds-react'] } } } });
    await writeFiles(out, { 'web/notes.txt': 'mine' });
    const io = fakeIo();
    expect(await runScan([repo, '--out', out, '--json'], io, DEPS)).toBe(2);
    const printed = JSON.parse(io.out());
    expect(printed.repos).toHaveLength(1);
    expect(printed.repos[0]).toMatchObject({ name: 'web', status: 'failed', error: expect.stringContaining("doesn't hold scan results") });
    expect(contractValidator('scan-output.json')(printed)).toBe(true);
  });
});
