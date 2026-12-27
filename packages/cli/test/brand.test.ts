import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { brand, command } from '../src/brand.js';
import { formerCommandNotice, main } from '../src/main.js';
import { VERSION } from '../src/version.js';
import { fakeIo } from './helpers.js';
import { binFor } from '../../../scripts/apply-brand.mjs';
import { docFiles, parseArgs, rename, renamed, replaceBrand } from '../../../scripts/rename.mjs';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CLI = join(REPO, 'packages/cli');
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

/** Every word that names the product: the name, each command, the npm package and the scope. */
const brandWords = (b: typeof brand) => [b.name, ...b.commands, b.npmPackage, b.npmScope];
const brandPattern = (b: typeof brand) => new RegExp(brandWords(b).map((w) => `(?<![\\w@])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`).join('|'), 'i');

/** Every file under a folder, relative to it. */
function walk(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path, base) : [relative(base, path).split(sep).join('/')];
  });
}

// The brand's own values, so this file names the product only through brand.json, and a rename
// leaves nothing behind in it.
const [FIRST = '', SECOND = FIRST] = brand.commands;

describe('brand.json', () => {
  it('names the product, two commands, the npm package and scope, and no former commands yet', () => {
    expect(brand.name).not.toBe('');
    expect(brand.commands).toHaveLength(2);
    expect(brand.npmScope).toMatch(/^@/);
    expect(brand.formerCommands).toEqual([]);
  });

  it('is what the CLI package.json and the lockfile say, as npm run brand writes them', () => {
    const manifest = readJson(join(CLI, 'package.json')) as { name: string; bin: Record<string, string> };
    expect(manifest.name).toBe(brand.npmPackage);
    expect(manifest.bin).toEqual(binFor(brand));
    expect(Object.values(manifest.bin)).toEqual(brand.commands.map(() => 'dist/cli.js'));
    const lock = readJson(join(REPO, 'package-lock.json')) as { packages: Record<string, { name?: string; bin?: Record<string, string>; link?: boolean }> };
    expect(lock.packages['packages/cli']).toMatchObject({ name: brand.npmPackage, bin: binFor(brand) });
    expect(lock.packages[`node_modules/${brand.npmPackage}`]).toMatchObject({ link: true });
  });

  it('points former commands at their own entry files', () => {
    expect(binFor({ ...brand, commands: ['gauge'], formerCommands: [FIRST, SECOND, 'gauge'] })).toEqual({
      gauge: 'dist/cli.js',
      [FIRST]: `dist/bin/${FIRST}.js`,
      [SECOND]: `dist/bin/${SECOND}.js`,
    });
  });

  it('isn\'t needed by the root package.json, which is private and has no product name', () => {
    const root = readJson(join(REPO, 'package.json')) as { name: string; private?: boolean };
    expect(root.private).toBe(true);
    expect(root.name).not.toMatch(brandPattern(brand));
  });
});

describe('the CLI\'s code', () => {
  const sources = walk(join(CLI, 'src')).map((f) => join(CLI, 'src', f));

  it('holds neither the product name nor a command name: it reads them from brand.json', () => {
    const found = sources.filter((f) => brandPattern(brand).test(readFileSync(f, 'utf8')));
    expect(found.map((f) => relative(CLI, f))).toEqual([]);
  });

  it('reads only environment variables that start with DS_SCANNER_, apart from git\'s', () => {
    const names = sources.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/process\.env(?:\.([A-Za-z_][\w]*)|\[['"]([^'"]+)['"]\])/g)].map((m) => m[1] ?? m[2]!));
    expect(names).toContain('DS_SCANNER_INVOKED_AS');
    expect(names.filter((n) => !n.startsWith('DS_SCANNER_') && !n.startsWith('GIT_'))).toEqual([]);
  });
});

describe('commands', () => {
  // Links each command the way npm does, to the file package.json names for it. npm links the
  // workspace's commands only when their files exist, so a fresh install before a build has none;
  // installing the packed package is checked in package.test.ts.
  it.each(brand.commands)('%s runs the CLI', async (name) => {
    const manifest = readJson(join(CLI, 'package.json')) as { bin: Record<string, string> };
    const dir = await mkdtemp(join(tmpdir(), 'bin-'));
    try {
      const bin = join(dir, name);
      symlinkSync(join(CLI, manifest.bin[name]!), bin);
      // Run through node: the build doesn't make the file executable; npm does that when it links it.
      expect(execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' })).toBe(`${VERSION}\n`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('prints a notice, then runs, when a former command is typed', async () => {
    brand.formerCommands.push('oldname');
    try {
      const io = fakeIo();
      expect(await main(['--version'], io, 'oldname')).toBe(0);
      expect(io.err()).toBe(formerCommandNotice('oldname'));
      expect(io.out()).toBe(`${VERSION}\n`);
      // The current commands print nothing extra.
      const current = fakeIo();
      await main(['--version'], current, command);
      expect(current.err()).toBe('');
    } finally {
      brand.formerCommands.pop();
    }
  });

  it('says which command to use now', () => {
    expect(formerCommandNotice('oldname')).toBe(`oldname is now ${command}. oldname still works, but use ${command} from now on.\n`);
  });

  it('writes an entry file for each former command, which runs the CLI with the notice', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'brand-bins-'));
    try {
      // A copy of the built CLI, with a brand that has former commands.
      for (const part of ['dist', 'vendor', 'scripts', 'schema', 'package.json']) cpSync(join(CLI, part), join(tmp, part), { recursive: true });
      await writeFile(join(tmp, 'brand.json'), JSON.stringify({ ...brand, commands: ['gauge'], formerCommands: [FIRST] }));
      execFileSync(process.execPath, [join(tmp, 'scripts/write-bins.mjs')]);
      expect(readdirSync(join(tmp, 'dist/bin'))).toEqual([`${FIRST}.js`]);
      const run = execFileSync(process.execPath, [join(tmp, `dist/bin/${FIRST}.js`), '--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      expect(run).toBe(`${VERSION}\n`);
      let stderr = '';
      try {
        execFileSync(process.execPath, [join(tmp, `dist/bin/${FIRST}.js`), 'nonsense'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        stderr = String((error as { stderr: string }).stderr);
      }
      expect(stderr.startsWith(`${FIRST} is now gauge. ${FIRST} still works, but use gauge from now on.\n`)).toBe(true);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }, 30_000);
});

/** GitHub's anchors for a Markdown file's headings. */
function headingAnchors(text: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  let fenced = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    const heading = !fenced && /^#{1,6}\s+(.*)$/.exec(line);
    if (!heading) continue;
    const base = heading[1]!.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  }
  return anchors;
}

/** Links between the repo's Markdown files whose anchor matches no heading. */
function brokenAnchors(repo: string): string[] {
  const files = docFiles(repo);
  const anchors = new Map(files.map((f) => [f, headingAnchors(readFileSync(join(repo, f), 'utf8'))]));
  return files.flatMap((file) =>
    [...readFileSync(join(repo, file), 'utf8').matchAll(/\]\(([^)\s#]*)#([^)\s]+)\)/g)]
      .map((m) => ({ target: m[1] === '' ? file : normalize(join(dirname(file), m[1]!)), anchor: m[2]! }))
      .filter(({ target, anchor }) => anchors.has(target) && !anchors.get(target)!.has(anchor))
      .map(({ target, anchor }) => `${file}: ${target}#${anchor}`),
  );
}

describe('renaming', () => {
  const next = { name: 'Gauge', commands: ['gauge', 'gg'], npmPackage: 'gauge', scope: '@gauge' };
  let copy: string;
  let result: ReturnType<typeof rename>;

  beforeAll(async () => {
    // A copy of the repo as git has it, with the files not yet committed.
    copy = await mkdtemp(join(tmpdir(), 'rename-'));
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const file of files) {
      if (!existsSync(join(REPO, file))) continue;
      mkdirSync(dirname(join(copy, file)), { recursive: true });
      cpSync(join(REPO, file), join(copy, file));
    }
    result = rename(next, copy);
  });
  afterAll(async () => {
    await rm(copy, { recursive: true, force: true });
  });

  it('updates brand.json, and moves the old commands to formerCommands', () => {
    expect(readJson(join(copy, 'packages/cli/brand.json'))).toEqual({
      ...brand,
      name: 'Gauge',
      commands: ['gauge', 'gg'],
      npmPackage: 'gauge',
      npmScope: '@gauge',
      // The extension package's scope follows the CLI's.
      proPackage: `@gauge${brand.proPackage.slice(brand.npmScope.length)}`,
      // Its config file is product-neutral, so a rename keeps it.
      proConfigFile: brand.proConfigFile,
      formerCommands: [FIRST, SECOND],
    });
  });

  it('writes the CLI package.json and the lockfile from it', () => {
    expect(readJson(join(copy, 'packages/cli/package.json'))).toMatchObject({
      name: 'gauge',
      bin: { gauge: 'dist/cli.js', gg: 'dist/cli.js', [FIRST]: `dist/bin/${FIRST}.js`, [SECOND]: `dist/bin/${SECOND}.js` },
    });
    const lock = readJson(join(copy, 'package-lock.json')) as { packages: Record<string, unknown> };
    expect(lock.packages['packages/cli']).toMatchObject({ name: 'gauge' });
    expect(lock.packages['node_modules/gauge']).toMatchObject({ link: true });
    expect(lock.packages[`node_modules/${brand.npmPackage}`]).toBeUndefined();
  });

  it('leaves the old name nowhere but the former commands', () => {
    const old = brandPattern(brand);
    const allowed = new Set(['packages/cli/brand.json', 'packages/cli/package.json', 'package-lock.json']);
    // The brand's artwork and tokens are replaced by hand: see "What it doesn't change" in docs/rename.md.
    const brandAssets = (f: string) => f.startsWith('docs/images/brand/logos/') || f.startsWith('site/brand/');
    // The site's domain is kept through a rename, so configs and links to it keep working.
    const site = new URL(brand.homeUrl).origin;
    // So are the GitHub repos' names, such as failtedesign/hydrometer-site.
    const text = (f: string) => readFileSync(join(copy, f), 'utf8').replaceAll(site, '').replace(/failtedesign\/[\w.-]+/g, '');
    const found = walk(copy).filter((f) => !allowed.has(f) && !brandAssets(f) && !/\.(png|jpg|ico)$/.test(f) && old.test(text(f)));
    expect(found).toEqual([]);
    // In the files that list former commands, those are the only mentions left.
    const formerOnly = (text: string) => brand.commands.reduce((t, c) => t.replaceAll(`"${c}": "dist/bin/${c}.js"`, '').replaceAll(`"${c}"`, ''), text);
    for (const f of ['packages/cli/brand.json', 'packages/cli/package.json', 'package-lock.json']) {
      expect(formerOnly(text(f)), f).not.toMatch(old);
    }
  });

  it('renames the docs\' commands, name, package paths and anchors together', () => {
    const init = readFileSync(join(copy, 'docs/init.md'), 'utf8');
    expect(init.startsWith('# Set up a repo with `gauge init`')).toBe(true);
    expect(readFileSync(join(copy, 'README.md'), 'utf8')).toContain('# Gauge\n\n**Gauge** is a');
    expect(readFileSync(join(copy, 'docs/config.md'), 'utf8')).toContain('./node_modules/gauge/schema/config.v1.json');
    expect(brokenAnchors(copy)).toEqual([]);
    expect(result.changes.map((c: { file: string }) => c.file)).toContain('CONTRIBUTING.md');
  });
});

describe('the docs, before any rename', () => {
  it('have no link to an anchor that isn\'t there', () => {
    expect(brokenAnchors(REPO)).toEqual([]);
  });
});

describe('replacing the brand in text', () => {
  const old = brand;
  const next = renamed(brand, { name: 'Gauge', commands: ['gauge', 'gg'], npmPackage: 'gauge-cli', scope: '@gauge' });

  const pkg = brand.npmPackage;
  it.each([
    ['a command', `Run \`${FIRST} scan\` or \`${SECOND} scan\`.`, 'Run `gauge scan` or `gg scan`.'],
    ['the package after npx and npm install', `npx ${pkg} --version; npm install -g ${pkg}`, 'npx gauge-cli --version; npm install -g gauge-cli'],
    ['a node_modules path', `./node_modules/${pkg}/schema/config.v1.json`, './node_modules/gauge-cli/schema/config.v1.json'],
    ['the scope', `Packages under ${brand.npmScope}/adapter-swift`, 'Packages under @gauge/adapter-swift'],
    ['the name', `${brand.name} measures it. ${brand.name}'s guide.`, "Gauge measures it. Gauge's guide."],
    ['an anchor', `(init.md#set-up-a-repo-with-${FIRST}-init)`, '(init.md#set-up-a-repo-with-gauge-init)'],
    ['a command that ends a sentence', `Former commands: ${FIRST}, ${SECOND}. Then`, 'Former commands: gauge, gg. Then'],
    ['words that only contain a command', `${FIRST}s, ${SECOND}x, ${SECOND}.js`, `${FIRST}s, ${SECOND}x, ${SECOND}.js`],
    ['a command with its Windows launcher', `Run ${FIRST}.cmd, not ${FIRST}.ps1.`, 'Run gauge.cmd, not gauge.ps1.'],
  ])('replaces %s', (_name, before, after) => {
    expect(replaceBrand(before, old, next).text).toBe(after);
  });
});

describe('replacing a scoped package', () => {
  const base = { name: 'Meter', commands: ['meter', 'mt'], formerCommands: [], configSchemaUrl: 'https://example.invalid/config.v1.json' };
  const unscoped = { ...base, npmPackage: 'meter', npmScope: '@meter' };
  const scoped = { ...base, npmPackage: '@meter/meter', npmScope: '@meter' };

  it.each([
    ['from unscoped to scoped', unscoped, { npmPackage: '@meter/meter' }, 'npx meter --version; ./node_modules/meter/schema; run `meter scan`', 'npx @meter/meter --version; ./node_modules/@meter/meter/schema; run `meter scan`'],
    ['to another scope', scoped, { npmPackage: '@gauge/gauge', scope: '@gauge' }, 'npm install -g @meter/meter; ./node_modules/@meter/meter/schema; @meter/adapter-swift', 'npm install -g @gauge/gauge; ./node_modules/@gauge/gauge/schema; @gauge/adapter-swift'],
    ['from scoped to unscoped', scoped, { npmPackage: 'gauge' }, 'npx @meter/meter scan; run `meter scan`', 'npx gauge scan; run `meter scan`'],
    ['an unscoped package in a registry URL', unscoped, { npmPackage: 'gauge' }, 'PUT https://registry.npmjs.org/meter; run `meter scan`', 'PUT https://registry.npmjs.org/gauge; run `meter scan`'],
    ['in a registry URL', scoped, { npmPackage: '@gauge/gauge', scope: '@gauge' }, 'GET https://registry.npmjs.org/@meter%2fmeter', 'GET https://registry.npmjs.org/@gauge%2fgauge'],
    ['from a personal scope, keeping the org scope', { ...scoped, npmPackage: '@meter-me/meter' }, { npmPackage: '@gauge-me/gauge' }, 'install @meter-me/meter; move it to @meter/meter', 'install @gauge-me/gauge; move it to @meter/meter'],
    ['with the commands, in the org scope', { ...scoped, npmPackage: '@meter-me/meter' }, { commands: ['gauge', 'gg'], scope: '@gauge' }, 'move it to @meter/meter, then run `meter`', 'move it to @gauge/gauge, then run `gauge`'],
  ])('%s', (_name, from, options, before, after) => {
    expect(replaceBrand(before, from, renamed(from, options)).text).toBe(after);
  });

  it('accepts a scoped name, and refuses one npm would refuse', () => {
    expect(renamed(unscoped, { npmPackage: '@meter/meter' }).npmPackage).toBe('@meter/meter');
    expect(() => renamed(unscoped, { npmPackage: '@Meter/meter' })).toThrow('--npm-package must be a lowercase npm package name');
    expect(() => renamed(unscoped, { npmPackage: 'meter/meter' })).toThrow('--npm-package must be a lowercase npm package name');
  });
});

describe('the rename script\'s options', () => {
  it('reads each option, and needs at least one', () => {
    expect(parseArgs(['--name', 'Gauge', '--commands', 'gauge, gg', '--npm-package', 'gauge', '--scope', '@gauge', '--dry-run'])).toEqual({
      name: 'Gauge',
      commands: ['gauge', 'gg'],
      npmPackage: 'gauge',
      scope: '@gauge',
      dryRun: true,
    });
    expect(() => parseArgs([])).toThrow('Give at least one of --name, --commands, --npm-package and --scope.');
    expect(() => parseArgs(['--name'])).toThrow('--name needs a value.');
  });

  it.each([
    [{ commands: ['Gauge'] }, '--commands must be one or more lowercase names'],
    [{ npmPackage: 'Gauge CLI' }, '--npm-package must be a lowercase npm package name'],
    [{ scope: 'gauge' }, '--scope must start with @'],
    [{ name: ' ' }, '--name must not be empty.'],
  ])('refuses %j', (options, message) => {
    expect(() => renamed(brand, options)).toThrow(message);
  });

  it('keeps a command that stays current out of formerCommands', () => {
    expect(renamed(brand, { commands: [FIRST, 'hm'] }).formerCommands).toEqual([SECOND]);
  });
});

afterEach(() => {
  // A test that changes brand.formerCommands puts it back; check it did.
  expect(brand.formerCommands).toEqual([]);
});
