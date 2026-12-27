import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { command } from '../src/brand.js';
import { existsSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runScan } from '../src/commands/scan.js';
import { ConfigError, checkConfig, entryPath, isValidEntryName, suggestEntryName } from '../src/config/config.js';
import { CATALOG_FILE, CONFIG_FILE } from '../src/constants.js';
import { main } from '../src/main.js';
import { checkResults, fakeIo, SAMPLES, writeFiles } from './helpers.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'adapter-test-'));
});
afterEach(async () => {
  // Every results folder a test wrote is checked against the contract before it's removed.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

function problems(json: unknown): string[] {
  try {
    checkConfig(json, 'c.json');
    return [];
  } catch (error) {
    return (error as ConfigError).problems.map((p) => p.replace(/^c\.json: /, ''));
  }
}

const readJson = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
const readLines = async (path: string) =>
  (await readFile(path, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));

describe('entry names', () => {
  it('accepts lowercase letters, digits, hyphens and dots', () => {
    for (const name of ['react', 'r', 'react-legacy', 'react-v2', 'react-v2.3.4', 'admin-web.v1']) {
      expect(isValidEntryName(name)).toBe(true);
    }
  });

  it('refuses other names, suggesting a fix', () => {
    const cases: [string, string][] = [
      ['React Legacy', 'react-legacy'],
      ['react..v2', 'react.v2'],
      ['react-', 'react'],
      ['react.', 'react'],
      ['2react', 'react'],
      ['react_v2', 'react-v2'],
    ];
    for (const [name, suggestion] of cases) {
      expect(isValidEntryName(name)).toBe(false);
      expect(suggestEntryName(name)).toBe(suggestion);
    }
    expect(problems({ platforms: { 'React Legacy': { adapter: 'react', packages: ['x'] } } })).toEqual([
      '"React Legacy" isn\'t a valid entry name. Use lowercase letters, digits, hyphens and dots, starting with a letter, such as "react-legacy".',
    ]);
  });

  it('names entries with a dot in brackets', () => {
    expect(entryPath('react')).toBe('platforms.react');
    expect(entryPath('react-v2.3.4')).toBe('platforms["react-v2.3.4"]');
    expect(problems({ platforms: { 'react-v2.3.4': { adapter: 'react', paths: 'src/**' } } })).toEqual([
      'platforms["react-v2.3.4"].paths must be a list of strings.',
      'platforms["react-v2.3.4"] needs "packages" or "manifest".',
    ]);
  });
});

describe('adapter', () => {
  it('lets an entry with any valid name use an adapter', () => {
    expect(
      problems({
        platforms: {
          'react-legacy': { adapter: 'react', packages: ['@failte/old'] },
          react: { packages: ['@failte/new'] },
          'react-v2.3.4': { adapter: 'react', packages: ['@failte/v2'] },
        },
      }),
    ).toEqual([]);
  });

  it('needs an adapter when the name is not a platform', () => {
    expect(problems({ platforms: { 'react-legacy': { packages: ['x'] } } })).toEqual([
      'platforms.react-legacy needs an "adapter", because react-legacy is not a platform. Use one of: react, react-native, vue, angular, web-components.',
    ]);
  });

  it('refuses an adapter that is not a platform', () => {
    expect(problems({ platforms: { 'react-legacy': { adapter: 'svelte', packages: ['x'] } } })).toEqual([
      'platforms.react-legacy.adapter must be one of: react, react-native, vue, angular, web-components.',
    ]);
  });

  it('refuses a platform name with another adapter, but allows its own', () => {
    expect(problems({ platforms: { react: { adapter: 'vue', packages: ['x'] } } })).toEqual([
      'platforms.react uses the vue adapter, but react is a platform name. Give the entry another name, such as "react-vue", or remove "adapter".',
    ]);
    expect(problems({ platforms: { react: { adapter: 'react', packages: ['x'] } } })).toEqual([]);
  });
});

describe('scanning with two entries for one adapter', () => {
  const TWO_REACT = {
    platforms: {
      'react-legacy': { adapter: 'react', packages: ['@failte/old'], paths: ['apps/old/**'] },
      react: { packages: ['@failte/new'], paths: ['apps/new/**', 'apps/shared/**'] },
    },
  };

  it('keys results by entry name', async () => {
    const repo = join(tmp, 'repo');
    await writeFiles(repo, {
      [CONFIG_FILE]: TWO_REACT,
      'apps/old/App.tsx': '',
      'apps/new/App.tsx': '',
      'apps/new/Page.tsx': '',
      'apps/shared/Header.tsx': '',
    });
    const out = join(tmp, 'out');
    expect(await runScan([repo, '--out', out], fakeIo())).toBe(0);
    expect((await readJson(join(out, 'repo', 'snapshot.json'))).entries).toEqual({ 'react-legacy': 1, react: 3 });
    expect(await readLines(join(out, 'repo', 'files.jsonl'))).toContainEqual({ file: 'apps/old/App.tsx', entries: ['react-legacy'] });
  });

  it('prints a shared config\'s warnings, and records them for the repo', async () => {
    await writeFiles(tmp, {
      'shared.json': { ...TWO_REACT, ownership: {} },
      'a/apps/new/App.tsx': '',
    });
    const io = fakeIo();
    const out = join(tmp, 'out');
    expect(await runScan([join(tmp, 'a'), '--config', join(tmp, 'shared.json'), '--out', out], io)).toBe(0);
    expect(io.out().match(/unknown key "ownership"/g)).toHaveLength(1);
    expect(await readLines(join(out, 'a', 'diagnostics.jsonl'))).toContainEqual({
      level: 'warning',
      message: expect.stringContaining('has an unknown key "ownership", which is ignored.'),
    });
  });

  it('prints a repo config\'s warnings under the repo', async () => {
    const repo = join(tmp, 'repo');
    await writeFiles(repo, { [CONFIG_FILE]: { ...TWO_REACT, ownership: {} }, 'apps/new/App.tsx': '' });
    const io = fakeIo();
    expect(await runScan([repo, '--out', join(tmp, 'out')], io)).toBe(0);
    expect(io.out()).toContain(`  Warning: ${join(tmp, 'repo', 'ds-scanner.config.json')}:1:180: has an unknown key "ownership", which is ignored.`);
  });
});

/** A copy of samples/ with its config, but without its catalog. */
async function samplesWithoutCatalog(): Promise<string> {
  const dir = join(tmp, 'samples');
  await cp(SAMPLES, dir, { recursive: true });
  await rm(join(dir, CATALOG_FILE));
  return dir;
}

describe('init --catalog-only', () => {
  it('drafts the samples catalog from the samples config, leaving the config alone', async () => {
    const dir = await samplesWithoutCatalog();
    const before = await readFile(join(dir, CONFIG_FILE), 'utf8');
    const io = fakeIo(['[ftngTooltip]']);
    expect(await main(['init', '--dir', dir, '--catalog-only'], io)).toBe(0);

    const byName = (c: { components: { canonical: string }[] }) => Object.fromEntries(c.components.map((e) => [e.canonical, e]));
    expect(byName(await readJson(join(dir, CATALOG_FILE)))).toEqual(byName(await readJson(join(SAMPLES, CATALOG_FILE))));
    expect((await readJson(join(dir, CATALOG_FILE))).ignored).toEqual({ angular: ['[ftngTrack]'] });
    expect(await readFile(join(dir, CONFIG_FILE), 'utf8')).toBe(before);
    expect(io.out()).toContain('Drafted ds-components.json with 15 components from the 5 entries in ds-scanner.config.json.');
    expect(io.out()).toContain(`Review ds-components.json, then run: ${command} scan ${dir}\n`);
  });

  it('gives each entry its own key, even for one adapter', async () => {
    await writeFiles(tmp, {
      'package.json': { dependencies: { react: '^18', '@failte/old': '^1', '@failte/new': '^2' } },
      [CONFIG_FILE]: {
        platforms: {
          'react-legacy': { adapter: 'react', packages: ['@failte/old'] },
          react: { packages: ['@failte/new'] },
        },
      },
      'node_modules/@failte/old/package.json': { name: '@failte/old', peerDependencies: { react: '^18' }, types: 'index.ts' },
      'node_modules/@failte/old/index.ts': 'export function Button() { return null; }\nexport function Card() { return null; }',
      'node_modules/@failte/new/package.json': { name: '@failte/new', peerDependencies: { react: '^18' }, types: 'index.ts' },
      'node_modules/@failte/new/index.ts': 'export function Button() { return null; }\nexport function Tabs() { return null; }',
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--catalog-only'], io)).toBe(0);
    expect((await readJson(join(tmp, CATALOG_FILE))).components).toEqual([
      { canonical: 'Button', platforms: { 'react-legacy': 'Button', react: 'Button' } },
      { canonical: 'Card', platforms: { 'react-legacy': 'Card' } },
      { canonical: 'Tabs', platforms: { react: 'Tabs' } },
    ]);
    // Same-named components in different entries are one component, not a clash, so there are no notes.
    expect(io.out().split('\n').filter((l) => l.startsWith('  - '))).toEqual([]);
  });

  it('refuses --ds, --force and --no-catalog', async () => {
    const dir = await samplesWithoutCatalog();
    const cases: [string[], string][] = [
      [['--ds', '@failte/ds-react'], "--catalog-only uses the packages in ds-scanner.config.json, so it doesn't take --ds."],
      [['--force'], "--catalog-only never overwrites ds-components.json, so it doesn't take --force."],
      [['--no-catalog'], "--catalog-only and --no-catalog can't be used together."],
    ];
    for (const [args, message] of cases) {
      const io = fakeIo();
      expect(await main(['init', '--dir', dir, '--catalog-only', ...args], io)).toBe(1);
      expect(io.err()).toContain(message);
    }
    expect(existsSync(join(dir, CATALOG_FILE))).toBe(false);
  });

  it('fails without a config, pointing to init', async () => {
    await writeFiles(tmp, { 'package.json': { dependencies: { react: '^18' } } });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--catalog-only'], io)).toBe(1);
    expect(io.err()).toContain('No ds-scanner.config.json in');
    expect(io.err()).toContain('Run init to write a config and draft the catalog together.');
  });

  it('never overwrites an existing catalog', async () => {
    // A copy, so a failure here can never change samples/.
    const dir = join(tmp, 'samples');
    cpSync(SAMPLES, dir, { recursive: true });
    const io = fakeIo();
    const before = await readFile(join(dir, CATALOG_FILE), 'utf8');
    expect(await main(['init', '--dir', dir, '--catalog-only'], io)).toBe(1);
    expect(io.err()).toContain('ds-components.json already exists, and init never overwrites it. Delete it to draft a new one.');
    expect(await readFile(join(dir, CATALOG_FILE), 'utf8')).toBe(before);
  });

  it('reports config problems', async () => {
    await writeFiles(tmp, { [CONFIG_FILE]: { platforms: { 'react-legacy': { packages: ['x'] } } } });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--catalog-only'], io)).toBe(1);
    expect(io.err()).toContain('ds-scanner.config.json:1:15: platforms.react-legacy needs an "adapter"');
  });

  it('fails when nothing can be drafted, saying how to try again', async () => {
    await writeFiles(tmp, {
      'package.json': { dependencies: { react: '^18', '@failte/ui': '^1' } },
      [CONFIG_FILE]: { platforms: { react: { packages: ['@failte/ui'] } } },
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--catalog-only'], io)).toBe(1);
    expect(io.out()).toContain('@failte/ui is not installed, so its components are not in ds-components.json. Install dependencies and run init --catalog-only again.');
    expect(io.err()).toContain('Found no components in the design system packages, so ds-components.json was not written.');
    expect(existsSync(join(tmp, CATALOG_FILE))).toBe(false);
  });
});
