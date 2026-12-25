import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScan } from '../src/commands/scan.js';
import { SAMPLE_APPS } from './expected.js';
import { checkResults, fakeIo, SAMPLES } from './helpers.js';

// The seven sample apps, each built into its own repo by samples/scripts/build-repos.mjs.
// What each one's scan gives is compared with samples/expected/ by expected.test.ts; this file checks
// the repos themselves and what's printed.

const SCRIPT = join(SAMPLES, 'scripts', 'build-repos.mjs');

let tmp: string;
let repos: string;
let out: string;
let terminal: string;
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'sample-repos-test-'));
  repos = join(tmp, 'repos');
  out = join(tmp, 'out');
  execFileSync(process.execPath, [SCRIPT, repos], { stdio: 'pipe' });
  terminal = '';
  for (const app of SAMPLE_APPS) {
    const io = fakeIo();
    expect(await runScan([join(repos, app), '--out', out], io), app).toBe(0);
    terminal += io.out();
  }
}, 60_000);
afterAll(async () => {
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
const readLines = async (path: string) =>
  (await readFile(path, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

describe('the sample repos', () => {
  it('gives no warnings but the samples\' intentional syntax errors, and records each commit', async () => {
    for (const app of SAMPLE_APPS) {
      const diagnostics = (await readLines(join(out, app, 'diagnostics.jsonl'))) as { message: string }[];
      expect(diagnostics.filter((d) => !d.message.endsWith('Instances in this file are counted but may be incomplete.')), app).toEqual([]);
      expect((await readJson(join(out, app, 'snapshot.json'))).commit, app).toMatch(/^[0-9a-f]{40}$/);
    }
    expect(terminal).not.toContain('Warning:');
  });

  it('has an entry for each design system package in its package.json', async () => {
    const platforms = async (app: string) => Object.keys((await readJson(join(repos, app, 'ds-scanner.config.json'))).platforms);
    expect(await platforms('web-react')).toEqual(['react', 'web-components']);
    expect(await platforms('mobile-rn')).toEqual(['react-native']);
    expect(await platforms('web-vue')).toEqual(['vue', 'web-components']);
    expect(await platforms('web-angular')).toEqual(['angular', 'web-components']);
    expect(await platforms('web-components')).toEqual(['web-components']);
    expect(await platforms('web-tailwind')).toEqual(['react']);
    expect(await platforms('web-tailwind3')).toEqual(['vue']);
    // Only the files the free CLI reads.
    for (const app of SAMPLE_APPS) expect(existsSync(join(repos, app, 'ds-definitions.json')), app).toBe(false);
  });

  // It builds every sample repo again, with git, which is slow to start on Windows: hence the timeout.
  it('builds the same commit every time, and refuses a folder that already holds a repo', async () => {
    const again = join(tmp, 'again');
    execFileSync(process.execPath, [SCRIPT, again], { stdio: 'pipe' });
    const head = (dir: string) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    for (const app of SAMPLE_APPS) expect(head(join(again, app)), app).toBe(head(join(repos, app)));
    expect(() => execFileSync(process.execPath, [SCRIPT, again], { stdio: 'pipe' })).toThrow(/already exists/);
  }, 60_000);
});
