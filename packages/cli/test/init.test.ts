import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { command } from '../src/brand.js';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseInitArgs, scanCommand } from '../src/commands/init.js';
import { CONFIG_FILE } from '../src/constants.js';
import { commonTagPrefix } from '../src/init/detect.js';
import { formatJson } from '../src/json.js';
import { main } from '../src/main.js';
import { ALL_DS, SAMPLES, fakeIo, writeJson } from './helpers.js';

async function readConfig(dir: string) {
  return JSON.parse(await readFile(join(dir, CONFIG_FILE), 'utf8'));
}

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'init-test-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** A copy of samples/ without its hand-written config. */
async function copySamples(): Promise<string> {
  const dir = join(tmp, 'samples');
  await cp(SAMPLES, dir, { recursive: true });
  await rm(join(dir, CONFIG_FILE));
  return dir;
}

describe(`${command} init on samples/`, () => {
  it('detects all five platforms, scoped to their apps', async () => {
    const dir = await copySamples();
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);

    const config = await readConfig(dir);
    expect(config.$schema).toMatch(/config\.v1\.json$/);
    expect(Object.keys(config.platforms)).toEqual(['react', 'react-native', 'vue', 'angular', 'web-components']);
    expect(config.platforms).toEqual({
      react: { packages: ['@failte/ds-react'], paths: ['apps/web-react/**', 'apps/web-tailwind/**'] },
      'react-native': { packages: ['@failte/ds-native'], paths: ['apps/mobile-rn/**'] },
      vue: { packages: ['@failte/ds-vue'], paths: ['apps/web-tailwind3/**', 'apps/web-vue/**'] },
      angular: { packages: ['@failte/ds-angular'], paths: ['apps/web-angular/**'] },
      'web-components': {
        packages: ['@failte/ds-wc'],
        manifest: 'packages/ds-wc/custom-elements.json',
        tagPrefix: 'failte-',
        // The React app uses failte-badge, so it is scanned for web components too.
        paths: ['apps/web-angular/**', 'apps/web-components/**', 'apps/web-react/**', 'apps/web-vue/**'],
      },
    });
    expect(io.out()).toContain('Detected 5 platforms');
    // The hint names the folder init set up.
    expect(io.out()).toContain(`Review it, then run: ${command} scan ${dir}\n`);
  });

  it('finds the design tokens and their CSS prefix, to measure token coverage', async () => {
    const dir = await copySamples();
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);
    expect((await readConfig(dir)).tokens).toEqual({ files: ['packages/ds-tokens/tokens.json'], cssPrefix: '--failte-', modules: ['@failte/tokens'] });
    expect(io.out()).toContain('Found 34 design tokens in packages/ds-tokens/tokens.json, to measure token coverage. Code that imports them from @failte/tokens uses them too.');
    expect(Object.keys(await readConfig(dir))).toEqual(['$schema', 'platforms', 'tokens']);
  });

  it('guesses the CSS prefix from the scope when no stylesheet sets the tokens, and says so', async () => {
    const dir = await copySamples();
    await rm(join(dir, 'packages/ds-tokens/tokens.css'));
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);
    expect((await readConfig(dir)).tokens.cssPrefix).toBe('--failte-');
    expect(io.out()).toContain(`Check tokens.cssPrefix, "--failte-": no stylesheet in @failte/tokens sets the tokens, so it's a guess.`);
  });

  it('leaves out tokens.modules when the tokens package has no JavaScript entry', async () => {
    const dir = await copySamples();
    const pkgFile = join(dir, 'packages/ds-tokens/package.json');
    const pkg = JSON.parse(await readFile(pkgFile, 'utf8')) as Record<string, unknown>;
    delete pkg.main;
    delete pkg.exports;
    await writeFile(pkgFile, JSON.stringify(pkg));
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);
    expect((await readConfig(dir)).tokens).toEqual({ files: ['packages/ds-tokens/tokens.json'], cssPrefix: '--failte-' });
    expect(io.out()).toContain('to measure token coverage.\n');
  });

  it('leaves out the tokens key when there are no design tokens', async () => {
    const dir = await copySamples();
    await rm(join(dir, 'packages/ds-tokens'), { recursive: true });
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);
    expect((await readConfig(dir)).tokens).toBeUndefined();
    expect(io.out()).not.toContain('design tokens');
  });

  it('quotes the folder in the scan hint when a shell needs it', () => {
    expect(scanCommand('.', 'linux')).toBe(`${command} scan .`);
    expect(scanCommand('../web-app', 'linux')).toBe(`${command} scan ../web-app`);
    expect(scanCommand('My Repos/web', 'linux')).toBe(`${command} scan 'My Repos/web'`);
    expect(scanCommand("it's", 'darwin')).toBe(`${command} scan 'it'\\''s'`);
    expect(scanCommand('~/web', 'darwin')).toBe(`${command} scan '~/web'`);
  });

  it('quotes the folder in the scan hint for Command Prompt and PowerShell on Windows', () => {
    expect(scanCommand('C:\\Users\\RUNNER~1\\web', 'win32')).toBe(`${command} scan C:\\Users\\RUNNER~1\\web`);
    expect(scanCommand('..\\web-app', 'win32')).toBe(`${command} scan ..\\web-app`);
    expect(scanCommand('C:\\My Repos\\web', 'win32')).toBe(`${command} scan "C:\\My Repos\\web"`);
    expect(scanCommand("C:\\it's", 'win32')).toBe(`${command} scan "C:\\it's"`);
    expect(scanCommand('C:\\$web', 'win32')).toBe(`${command} scan 'C:\\$web'`);
    expect(scanCommand("C:\\it's $web", 'win32')).toBe(`${command} scan 'C:\\it''s $web'`);
  });

  it('accepts --ds values separated by commas, spaces and repeated flags', async () => {
    const dir = await copySamples();
    const args = ['init', '--dir', dir, '--ds', '@failte/ds-react,@failte/ds-vue', '--ds=@failte/ds-wc'];
    expect(await main(args, fakeIo())).toBe(0);
    expect(Object.keys((await readConfig(dir)).platforms)).toEqual(['react', 'vue', 'web-components']);
  });

  it('rejects a --ds package that no app depends on', async () => {
    const dir = await copySamples();
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', '@nope/ds'], io)).toBe(1);
    expect(io.err()).toContain('Not a dependency of any app in this repo: @nope/ds');
    expect(existsSync(join(dir, CONFIG_FILE))).toBe(false);
  });
});

describe('choosing packages without --ds', () => {
  it('lists candidates and asks for --ds when it cannot prompt', async () => {
    const dir = await copySamples();
    const io = fakeIo();
    expect(await main(['init', '--dir', dir], io)).toBe(1);
    const err = io.err();
    // Design system packages are suggested; third-party libraries are listed but not suggested.
    for (const name of ALL_DS) expect(err).toMatch(new RegExp(`\\* +\\d\\. ${name}`));
    expect(err).toMatch(/ {3}\d+\. react-select/);
    expect(err).not.toMatch(/\d\. react\s/);
    expect(err).toContain('--ds');
    expect(existsSync(join(dir, CONFIG_FILE))).toBe(false);
  });

  it('takes the suggested packages on an empty answer', async () => {
    const dir = await copySamples();
    const io = fakeIo(['']);
    expect(await main(['init', '--dir', dir], io)).toBe(0);
    expect(io.out()).toContain('Which are your design system packages?');
    expect(Object.keys((await readConfig(dir)).platforms)).toHaveLength(5);
  });

  it('accepts numbers and names, and asks again after a bad answer', async () => {
    const dir = await copySamples();
    const io = fakeIo(['99', '@failte/ds-vue, react-select']);
    expect(await main(['init', '--dir', dir], io)).toBe(0);
    expect(io.out()).toContain('99 is not in the list');
    const config = await readConfig(dir);
    expect(config.platforms.vue.packages).toEqual(['@failte/ds-vue']);
    // react-select is installed nowhere, so its platform comes from the app that uses it.
    expect(config.platforms.react.packages).toEqual(['react-select']);
    expect(io.out()).toContain('react-select is not installed');
  });

  it('fails cleanly when input ends without an answer', async () => {
    const dir = await copySamples();
    const io = fakeIo([]);
    expect(await main(['init', '--dir', dir], io)).toBe(1);
    expect(existsSync(join(dir, CONFIG_FILE))).toBe(false);
  });
});

describe('existing config', () => {
  it('never overwrites without --force', async () => {
    const io = fakeIo();
    const before = await readFile(join(SAMPLES, CONFIG_FILE), 'utf8');
    expect(await main(['init', '--dir', SAMPLES, '--ds', ...ALL_DS], io)).toBe(1);
    expect(io.err()).toContain('already exists');
    expect(await readFile(join(SAMPLES, CONFIG_FILE), 'utf8')).toBe(before);
  });

  it('overwrites with --force', async () => {
    const dir = await copySamples();
    await writeFile(join(dir, CONFIG_FILE), '{"old": true}');
    expect(await main(['init', '--dir', dir, '--force', '--ds', '@failte/ds-react'], fakeIo())).toBe(0);
    const config = await readConfig(dir);
    expect(config.old).toBeUndefined();
    expect(config.platforms.react.packages).toEqual(['@failte/ds-react']);
  });
});

describe('other repo shapes', () => {
  it('leaves out paths in a single-app repo', async () => {
    await writeJson(join(tmp, 'package.json'), { dependencies: { react: '^18', '@failte/ui': '^1' } });
    await writeJson(join(tmp, 'node_modules/@failte/ui/package.json'), {
      name: '@failte/ui',
      version: '1.0.0',
      peerDependencies: { react: '^18' },
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/ui'], io)).toBe(0);
    const config = await readConfig(tmp);
    expect(config.platforms).toEqual({ react: { packages: ['@failte/ui'] } });
    expect(Object.keys(config)).toEqual(['$schema', 'platforms']);
    expect(io.out()).not.toContain('latestVersions');
  });

  it('reads an installed package to find its manifest', async () => {
    await writeJson(join(tmp, 'package.json'), { dependencies: { vue: '^3', '@failte/wc': '^1' } });
    await writeJson(join(tmp, 'node_modules/@failte/wc/package.json'), {
      name: '@failte/wc',
      customElements: 'dist/custom-elements.json',
    });
    await writeJson(join(tmp, 'node_modules/@failte/wc/dist/custom-elements.json'), {
      modules: [{ declarations: [{ tagName: 'failte-button' }, { tagName: 'failte-card' }] }],
    });
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/wc'], fakeIo())).toBe(0);
    expect((await readConfig(tmp)).platforms).toEqual({
      'web-components': {
        packages: ['@failte/wc'],
        manifest: 'node_modules/@failte/wc/dist/custom-elements.json',
        tagPrefix: 'failte-',
      },
    });
  });

  it('notes apps that use none of the chosen packages', async () => {
    await writeJson(join(tmp, 'apps/a/package.json'), { name: 'a', dependencies: { react: '^18', '@failte/ds': '^1' } });
    await writeJson(join(tmp, 'apps/b/package.json'), { name: 'b', dependencies: { vue: '^3' } });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/ds'], io)).toBe(0);
    expect((await readConfig(tmp)).platforms.react.paths).toEqual(['apps/a/**']);
    expect(io.out()).toContain('apps/b uses none of the design system packages');
  });

  it('skips node_modules, build output and broken package.json files', async () => {
    await writeJson(join(tmp, 'package.json'), { dependencies: { react: '^18', '@failte/ds': '^1' } });
    await writeJson(join(tmp, 'dist/package.json'), { dependencies: { vue: '^3', '@failte/ds': '^1' } });
    await mkdir(join(tmp, 'broken'));
    await writeFile(join(tmp, 'broken/package.json'), '{ not json');
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/ds'], io)).toBe(0);
    expect(Object.keys((await readConfig(tmp)).platforms)).toEqual(['react']);
    expect(io.err()).toContain('Skipped broken/package.json');
  });

  it('fails when there is no package.json', async () => {
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', 'x'], io)).toBe(1);
    expect(io.err()).toContain('No package.json');
  });
});

describe('parseInitArgs', () => {
  it('reads every value after --ds up to the next option', () => {
    expect(parseInitArgs(['--ds', 'a', 'b,c', '--force', '--ds=d'])).toEqual({
      ds: ['a', 'b', 'c', 'd'],
      dir: '.',
      force: true,
      catalog: true,
      catalogOnly: false,
      strict: false,
      help: false,
      extension: {},
    });
    expect(parseInitArgs(['--no-catalog']).catalog).toBe(false);
  });

  it('rejects an empty --ds and unknown arguments', () => {
    expect(() => parseInitArgs(['--ds'])).toThrow('--ds needs');
    expect(() => parseInitArgs(['--ds', '--force'])).toThrow('--ds needs');
    expect(() => parseInitArgs(['extra'])).toThrow('Unknown argument');
  });
});

describe('helpers', () => {
  it('finds the shared tag prefix', () => {
    expect(commonTagPrefix(['failte-button', 'failte-card'])).toBe('failte-');
    expect(commonTagPrefix(['failte-button'])).toBe('failte-');
    expect(commonTagPrefix(['x-a', 'y-b'])).toBeUndefined();
    expect(commonTagPrefix([])).toBeUndefined();
  });

  it('keeps short scalar arrays on one line', () => {
    expect(formatJson({ a: ['x', 'y'], b: { c: [] } })).toBe('{\n  "a": ["x", "y"],\n  "b": {\n    "c": []\n  }\n}\n');
  });
});

describe('main', () => {
  it('prints the version and help', async () => {
    const io = fakeIo();
    expect(await main(['--version'], io)).toBe(0);
    expect(io.out()).toMatch(/^\d+\.\d+\.\d+/);
    expect(await main(['init', '--help'], io)).toBe(0);
    expect(io.out()).toContain('--ds <package...>');
  });

  it('rejects unknown commands', async () => {
    const io = fakeIo();
    expect(await main(['nope'], io)).toBe(1);
    expect(io.err()).toContain('Unknown command: nope');
  });
});

describe('choosing directives', () => {
  const CATALOG = 'ds-components.json';
  const catalogOf = async (dir: string) => JSON.parse(await readFile(join(dir, CATALOG), 'utf8'));
  /** A copy of samples/ without its config and catalog, so init drafts both. */
  async function fresh(): Promise<string> {
    const dir = await copySamples();
    await rm(join(dir, CATALOG));
    return dir;
  }
  /** A copy of samples/ whose catalog has decided no directives: no [ftngTooltip], no "ignored". */
  async function undecided(): Promise<string> {
    const dir = join(tmp, 'samples');
    await cp(SAMPLES, dir, { recursive: true });
    const catalog = await catalogOf(dir);
    delete catalog.ignored;
    delete catalog.components.find((c: { canonical: string }) => c.canonical === 'Tooltip').platforms.angular;
    await writeFile(join(dir, CATALOG), formatJson(catalog));
    return dir;
  }
  const tooltip = (catalog: { components: { canonical: string; platforms: Record<string, string> }[] }) => catalog.components.find((c) => c.canonical === 'Tooltip')!.platforms;

  it('lists each directive with its uses, takes names or class names, and asks again about one not in the list', async () => {
    const dir = await fresh();
    const io = fakeIo(['nope', '[ftngTrack], FtngTooltipDirective']);
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);
    expect(io.out()).toContain('nope is not in the list. Try again.\n');
    const catalog = await catalogOf(dir);
    expect(tooltip(catalog)).toEqual({ angular: '[ftngTooltip]', 'web-components': 'failte-tooltip' });
    expect(catalog.components.find((c: { canonical: string }) => c.canonical === 'Track')).toEqual({ canonical: 'Track', platforms: { angular: '[ftngTrack]' } });
    expect(catalog.ignored).toBeUndefined();
    expect(io.out()).toContain('Drafted ds-components.json with 15 components, 2 of them directives.');
  });

  it('counts none and ignores them all on an empty answer', async () => {
    const dir = await fresh();
    const io = fakeIo(['']);
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);
    const catalog = await catalogOf(dir);
    expect(tooltip(catalog)).toEqual({ 'web-components': 'failte-tooltip' });
    expect(catalog.ignored).toEqual({ angular: ['[ftngTooltip]', '[ftngTrack]'] });
    expect(Object.keys(catalog)).toEqual(['description', 'components', 'ignored']);
  });

  it('without a terminal, counts and ignores none, and lists them under Check', async () => {
    const dir = await fresh();
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);
    const catalog = await catalogOf(dir);
    expect(tooltip(catalog)).toEqual({ 'web-components': 'failte-tooltip' });
    expect(catalog.ignored).toBeUndefined();
    expect(io.out()).toContain(
      '  - These directives are not counted: [ftngTooltip] (1 use), [ftngTrack] (1 use). Run init --catalog-only in a terminal to choose which to count, or add each to ds-components.json under "components" to count or "ignored" to leave out.\n',
    );
  });

  it('keeps an existing catalog in init, and says which directives it has not decided', async () => {
    const dir = await undecided();
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS, '--force'], io)).toBe(0);
    // Without counting their uses: that would scan the repo for a note.
    expect(io.out()).toContain('These directives are not counted: [ftngTooltip], [ftngTrack]. Run init --catalog-only in a terminal');
  });

  it('with --catalog-only and an existing catalog, asks only about undecided directives and adds them, leaving the rest alone', async () => {
    const dir = await undecided();
    const before = await catalogOf(dir);
    const io = fakeIo(['[ftngTooltip]']);
    expect(await main(['init', '--dir', dir, '--catalog-only'], io)).toBe(0);
    const after = await catalogOf(dir);
    expect(tooltip(after)).toEqual({ angular: '[ftngTooltip]', 'web-components': 'failte-tooltip' });
    expect(after.ignored).toEqual({ angular: ['[ftngTrack]'] });
    expect(after.components.filter((c: { canonical: string }) => c.canonical !== 'Tooltip')).toEqual(before.components.filter((c: { canonical: string }) => c.canonical !== 'Tooltip'));
    expect(io.out()).toContain(`Added 1 directive to ds-components.json and ignored 1. Then run: ${scanCommand(dir)}\n`);

    // Once every directive is decided, there's nothing left to ask, and the catalog is never redrafted.
    const again = fakeIo(['1']);
    await expect(main(['init', '--dir', dir, '--catalog-only'], again)).resolves.toBe(1);
    expect(again.err()).toContain('ds-components.json already exists, and init never overwrites it.');
  });

  it('with --catalog-only, an existing catalog and no terminal, lists the undecided directives and exits 1', async () => {
    const dir = await undecided();
    const before = await readFile(join(dir, CATALOG), 'utf8');
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--catalog-only'], io)).toBe(1);
    expect(io.out()).toBe(
      'Check:\n  - These directives are not counted: [ftngTooltip] (1 use), [ftngTrack] (1 use). Run init --catalog-only again in a terminal to choose which to count, or add each to ds-components.json under "components" to count or "ignored" to leave out.\n',
    );
    expect(await readFile(join(dir, CATALOG), 'utf8')).toBe(before);
  });
});
