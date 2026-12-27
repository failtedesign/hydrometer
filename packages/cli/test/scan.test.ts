import { execFileSync } from 'node:child_process';
import { command } from '../src/brand.js';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseScanArgs, runScan, uniqueNames, type ScanDeps } from '../src/commands/scan.js';
import { ConfigError, checkConfig } from '../src/config/config.js';
import { CONFIG_FILE } from '../src/constants.js';
import { DEFAULT_IGNORE, listFiles } from '../src/scan/files.js';
import { globToRegExp } from '../src/scan/glob.js';
import { cloneArgs, isGitUrl, redactUrl, repoNameFromUrl, runGit } from '../src/scan/git.js';
import { TempDirs } from '../src/scan/temp.js';
import { main } from '../src/main.js';
import { checkResults, fakeIo, SAMPLES, writeFiles } from './helpers.js';

let tmp: string;
let out: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'scan-test-'));
  out = join(tmp, 'out');
});
afterEach(async () => {
  // Every results folder a test wrote is checked against the contract before it's removed.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const REACT_CONFIG = { platforms: { react: { packages: ['@failte/ui'] } } };

/** A small repo folder with its own config. */
async function makeRepo(name: string, files: Record<string, unknown> = {}): Promise<string> {
  const dir = join(tmp, name);
  await writeFiles(dir, { [CONFIG_FILE]: REACT_CONFIG, 'src/App.tsx': 'export const App = () => null;', ...files });
  return dir;
}

async function readJsonLines(path: string): Promise<unknown[]> {
  return (await readFile(path, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

async function readRepo(name: string) {
  return JSON.parse(await readFile(join(out, name, 'snapshot.json'), 'utf8'));
}

/** Cloning that copies a folder, or fails, without touching the network. Records where it cloned to. */
function fakeClone(sources: Record<string, string | Error>): ScanDeps & { dests: string[] } {
  const dests: string[] = [];
  return {
    dests,
    git: runGit,
    clone: async (url, dest) => {
      dests.push(dest);
      const source = sources[url];
      if (source === undefined) throw new Error(`fatal: repository '${url}' not found`);
      if (source instanceof Error) throw source;
      await cp(source, dest, { recursive: true });
    },
  };
}

describe('scanning samples/', () => {
  it('assigns the files of all five apps in one run', async () => {
    const io = fakeIo();
    expect(await runScan([SAMPLES, '--out', out], io)).toBe(0);

    const repo = await readRepo('samples');
    expect(repo.status).toBe('ok');
    expect(Object.keys(repo.entries)).toEqual(['react', 'react-native', 'vue', 'angular', 'web-components']);
    for (const count of Object.values(repo.entries)) expect(count).toBeGreaterThan(0);

    const files = (await readJsonLines(join(out, 'samples', 'files.jsonl'))) as { file: string; entries: string[] }[];
    for (const app of ['web-react', 'mobile-rn', 'web-vue', 'web-angular', 'web-components']) {
      expect(files.some((f) => f.file.startsWith(`apps/${app}/`))).toBe(true);
    }
    // web-react is covered by react and, through apps/**, by web-components.
    const app = files.find((f) => f.file === 'apps/web-react/src/App.tsx');
    expect(app?.entries).toEqual(['react', 'web-components']);
    // Files outside every entry's paths are not listed.
    expect(files.some((f) => f.file.startsWith('packages/'))).toBe(false);
    expect(io.out()).toContain('samples: 63 files, 1 ignored (react 25, react-native 6, vue 18, angular 8, web-components 63)\n');
    expect(io.out()).toContain(
      '  react: 23 instances (22 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)\n' +
        '  react-native: 11 instances (11 ds)\n' +
        '  vue: 14 instances (13 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)\n' +
        '  vue: tags are written both ways (12 PascalCase, 2 kebab-case).\n' +
        '  angular: 20 instances (20 ds, 1 recovered; 1 file with syntax errors)\n' +
        '  web-components: 12 instances (12 ds; 3 files with syntax errors)\n' +
        '  3 files have syntax errors; see diagnostics.jsonl.\n',
    );
  });

  it("gives each entry's syntax-error files, recovered instances and unreadable files", async () => {
    expect(await runScan([SAMPLES, '--out', out], fakeIo())).toBe(0);
    const one = { syntaxErrorFiles: 1, markupProblemFiles: 0, recoveredInstances: 1, guessedInstances: 0, unreadableFiles: 0 };
    const none = { syntaxErrorFiles: 0, markupProblemFiles: 0, recoveredInstances: 0, guessedInstances: 0, unreadableFiles: 0 };
    // web-components covers apps/**, and reads the React, Vue and Angular files with errors for tags.
    expect((await readRepo('samples')).notCounted).toEqual({
      react: one,
      'react-native': none,
      vue: one,
      // The guessed instance in web-angular is third-party, so it isn't listed or counted.
      angular: one,
      'web-components': { syntaxErrorFiles: 3, markupProblemFiles: 0, recoveredInstances: 0, guessedInstances: 0, unreadableFiles: 0 },
    });
  });

  it('leaves out the Button test file', async () => {
    expect(await runScan([SAMPLES, '--out', out], fakeIo())).toBe(0);
    const files = (await readJsonLines(join(out, 'samples', 'files.jsonl'))) as { file: string }[];
    expect(files.some((f) => f.file === 'apps/web-react/src/App.tsx')).toBe(true);
    expect(files.some((f) => f.file.endsWith('Button.test.tsx'))).toBe(false);
    expect((await readRepo('samples')).ignoredFiles).toEqual(['apps/web-react/src/components/Button.test.tsx']);
  });
});

describe('versions', () => {
  it("gives the samples' installed versions, per app and package, as samples/expected/summary.json does", async () => {
    expect(await runScan([SAMPLES, '--out', out], fakeIo())).toBe(0);
    const expected = JSON.parse(await readFile(join(SAMPLES, 'expected', 'summary.json'), 'utf8')) as {
      apps: { app: string; packages: { name: string; installed: string }[] }[];
    };
    const want = expected.apps.flatMap(({ app, packages }) =>
      packages.map((p) => ({ package: p.name, app: `apps/${app}`, installed: p.installed, from: `apps/${app}/package-lock.json` })),
    );
    const key = (v: { app: string; package: string }) => `${v.app} ${v.package}`;
    const versions = (await readRepo('samples')).versions as typeof want;
    expect([...versions].sort((a, b) => key(a).localeCompare(key(b)))).toEqual([...want].sort((a, b) => key(a).localeCompare(key(b))));
  });

  it('leaves versions empty for a repo that failed', async () => {
    const repo = join(tmp, 'no-config');
    await writeFiles(repo, { 'package.json': { dependencies: { '@failte/ui': '^1.0.0' } } });
    expect(await runScan([repo, '--out', out], fakeIo())).toBe(2);
    expect((await readRepo('no-config')).versions).toEqual([]);
  });
});

describe('what could not be counted', () => {
  it('counts a file that cannot be read for its entry, with its warning', async () => {
    const repo = await makeRepo('latin1');
    await writeFile(join(repo, 'src/Latin1.tsx'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    const io = fakeIo();
    expect(await runScan([repo, '--out', out], io)).toBe(0);
    expect((await readRepo('latin1')).notCounted).toEqual({ react: { syntaxErrorFiles: 0, markupProblemFiles: 0, recoveredInstances: 0, guessedInstances: 0, unreadableFiles: 1 } });
    const diagnostics = (await readJsonLines(join(out, 'latin1', 'diagnostics.jsonl'))) as { message: string }[];
    expect(diagnostics.map((d) => d.message)).toContain('src/Latin1.tsx: not UTF-8 text, so it was skipped.');
    expect(io.out()).toContain('  react: 0 instances\n');
    expect(io.out()).toContain("1 file couldn't be read; see diagnostics.jsonl.");
  });

  it('counts a syntax error and its recovered instances on the entry line', async () => {
    const repo = await makeRepo('broken', {
      'src/App.tsx': "import { Button } from '@failte/ui';\nconst x = 1 +;\nexport const App = () => <><Button /><Button /></>;\n",
    });
    const io = fakeIo();
    expect(await runScan([repo, '--out', out], io)).toBe(0);
    expect((await readRepo('broken')).notCounted).toEqual({ react: { syntaxErrorFiles: 1, markupProblemFiles: 0, recoveredInstances: 2, guessedInstances: 0, unreadableFiles: 0 } });
    expect(io.out()).toContain('  react: 2 instances (2 ds, 2 recovered; 1 file with syntax errors)\n');
  });

  it('counts files with markup problems apart from syntax errors', async () => {
    const repo = join(tmp, 'markup');
    await writeFiles(repo, {
      [CONFIG_FILE]: { platforms: { 'web-components': { packages: ['@failte/wc'], tagPrefix: 'failte-' } } },
      'index.html': '<main>\n  <div\n  <failte-card></failte-card>\n</main>\n',
    });
    const io = fakeIo();
    expect(await runScan([repo, '--out', out], io)).toBe(0);
    expect((await readRepo('markup')).notCounted).toEqual({
      'web-components': { syntaxErrorFiles: 0, markupProblemFiles: 1, recoveredInstances: 1, guessedInstances: 0, unreadableFiles: 0 },
    });
    expect(io.out()).toContain('  web-components: 1 instance (1 unresolved, 1 recovered; 1 file with markup problems)\n');
    expect(io.out()).toContain('  1 file has markup problems that may be misread; see diagnostics.jsonl.\n');
    expect(io.out()).not.toContain('syntax errors');
  });

  it('leaves notCounted empty for a repo that failed', async () => {
    const repo = join(tmp, 'no-config');
    await writeFiles(repo, { 'src/App.tsx': 'export const App = () => null;' });
    expect(await runScan([repo, '--out', out], fakeIo())).toBe(2);
    expect((await readRepo('no-config')).notCounted).toEqual({});
    expect((await readRepo('no-config')).components).toEqual({});
    expect((await readRepo('no-config')).tokenCoverage).toBeUndefined();
    const summary = JSON.parse(await readFile(join(out, 'summary.json'), 'utf8'));
    const none = { tokens: 0, hardcoded: 0, unresolved: 0, coverage: null };
    expect(summary).toEqual({
      schemaVersion: '1.6',
      scannedAt: expect.any(String),
      scannerVersion: expect.any(String),
      repos: { scanned: 0, failed: 1 },
      tokenCoverage: { measured: 0, notMeasured: 0, coverage: { color: none, spacing: none, type: none, radius: none, shadow: none, all: none } },
    });
  });
});

describe('inputs', () => {
  it('scans a git URL, and deletes the clone afterwards', async () => {
    const remote = await makeRepo('remote-src');
    const deps = fakeClone({ 'https://github.com/failte/web.git': remote });
    expect(await runScan(['https://github.com/failte/web.git', '--out', out], fakeIo(), deps)).toBe(0);
    const web = await readRepo('web');
    expect(web).toMatchObject({ name: 'web', source: 'git', input: 'https://github.com/failte/web.git', status: 'ok', files: 2 });
    expect(deps.dests).toHaveLength(1);
    expect(existsSync(deps.dests[0]!)).toBe(false);
  });

  it('scans one repo at a time, before reading any', async () => {
    const a = await makeRepo('a');
    const b = await makeRepo('b');
    const io = fakeIo();
    expect(await main(['scan', a, b, '--out', out], io)).toBe(1);
    expect(io.err()).toContain(`${command} scans one repo at a time, and was given 2. Scan each on its own.`);
    expect(existsSync(out)).toBe(false);
  });

  it('refuses arguments that are neither folders nor git URLs, before scanning anything', async () => {
    const local = await makeRepo('local');
    await writeFile(join(tmp, 'notes.txt'), 'x');
    const io = fakeIo();
    const args = [local, 'nope', join(tmp, 'notes.txt'), 'http://example.com/a.git', 'ext::sh -c touch% x', '--out', out];
    expect(await main(['scan', ...args], io)).toBe(1);
    expect(io.err()).toContain('nope is not a folder or a git URL.');
    expect(io.err()).toContain('notes.txt is a file, not a folder.');
    expect(io.err()).toContain('http://example.com/a.git is not a folder or a git URL.');
    expect(existsSync(out)).toBe(false);
  });

  it('needs at least one input', async () => {
    const io = fakeIo();
    expect(await main(['scan'], io)).toBe(1);
    expect(io.err()).toContain('Name at least one folder or git URL');
  });
});

describe('configs', () => {
  it('uses --config for the repo', async () => {
    const a = join(tmp, 'a');
    await writeFiles(a, { 'web/App.tsx': '', 'mobile/App.tsx': '' });
    await writeFiles(tmp, {
      'shared.json': { platforms: { react: { packages: ['@failte/ui'], paths: ['web/**'] } } },
    });
    expect(await runScan([a, '--config', join(tmp, 'shared.json'), '--out', out], fakeIo())).toBe(0);
    expect((await readRepo('a')).entries).toEqual({ react: 1 });
  });

  it('treats a bad --config as a usage error', async () => {
    const local = await makeRepo('local');
    await writeFile(join(tmp, 'bad.json'), '{ nope');
    const io = fakeIo();
    expect(await main(['scan', local, '--config', join(tmp, 'bad.json'), '--out', out], io)).toBe(1);
    expect(io.err()).toContain('is not valid JSON');
    expect(existsSync(out)).toBe(false);
  });

  it('fails a repo with no config', async () => {
    const bare = join(tmp, 'bare');
    await writeFiles(bare, { 'index.ts': '' });
    const io = fakeIo();
    expect(await runScan([bare, '--out', out], io)).toBe(2);
    const failed = await readRepo('bare');
    expect(failed.status).toBe('failed');
    expect(failed.config).toBeNull();
    expect(failed.error).toContain('has no ds-scanner.config.json. Pass --config <file>, or run init in the repo.');
    expect(await readJsonLines(join(out, 'bare', 'diagnostics.jsonl'))).toEqual([{ level: 'error', message: failed.error }]);
    expect(io.err()).toContain('bare: failed.');
  });

  it('fails a repo whose config has problems, naming the file and each problem', async () => {
    const dir = await makeRepo('broken', {
      [CONFIG_FILE]: { platforms: { reactt: {}, vue: { paths: 'src/**' } } },
    });
    expect(await runScan([dir, '--out', out], fakeIo())).toBe(2);
    const { error } = await readRepo('broken');
    expect(error).toContain(`${join(tmp, 'broken', 'ds-scanner.config.json')} has 4 problems:`);
    expect(error).toContain('platforms.reactt needs an "adapter", because reactt is not a platform.');
    expect(error).toContain('platforms.vue.paths must be a list of strings.');
    expect(error).toContain('platforms.vue needs "packages" or "manifest".');
  });

  it('checks what a scan needs from the config', () => {
    const problems = (json: unknown) => {
      try {
        checkConfig(json, 'c.json');
        return [];
      } catch (error) {
        return (error as ConfigError).problems.map((p) => p.replace(/^c\.json: /, ''));
      }
    };
    expect(problems([])).toEqual(['must be a JSON object.']);
    expect(problems({})).toEqual(['has no "platforms". Run init to write one.']);
    expect(problems({ platforms: {} })).toEqual(['"platforms" has no entries.']);
    expect(problems({ platforms: { 'web-components': { manifest: 'cem.json' } } })).toEqual([]);
    expect(problems({ platforms: { react: { packages: [] } } })).toEqual(['platforms.react needs "packages" or "manifest".']);
    // Keys a scan doesn't use yet are accepted, as in samples/ds-scanner.config.json.
    expect(problems({ platforms: { vue: { packages: ['x'], globalComponents: ['A'] } }, scan: { ignore: ['**/*.test.*'] } })).toEqual([]);
  });

  it('accepts the samples config', async () => {
    const json = JSON.parse(await readFile(join(SAMPLES, CONFIG_FILE), 'utf8'));
    expect(() => checkConfig(json, CONFIG_FILE)).not.toThrow();
  });
});

describe('files', () => {
  it('never reads node_modules or .git, and skips the results folder', async () => {
    const dir = await makeRepo('repo', {
      'node_modules/x/index.js': '',
      'src/node_modules/y.js': '',
      '.git/config': '',
      'out/old.txt': '',
    });
    expect(await runScan([dir, '--out', join(dir, 'out')], fakeIo())).toBe(0);
    const files = await readJsonLines(join(dir, 'out', 'repo', 'files.jsonl'));
    expect(files.map((f) => (f as { file: string }).file)).toEqual([CONFIG_FILE, 'src/App.tsx']);
  });

  it('ignores tests, specs, stories and dist folders by default', async () => {
    const dir = await makeRepo('repo', {
      'src/Button.tsx': '',
      'src/Button.test.tsx': '',
      'src/Button.spec.tsx': '',
      'src/Button.stories.tsx': '',
      'src/deep/Card.stories.mdx': '',
      'dist/index.js': '',
      'packages/ui/dist/esm/index.js': '',
      'src/distance.ts': '',
    });
    expect(await runScan([dir, '--out', out], fakeIo())).toBe(0);
    const files = (await readJsonLines(join(out, 'repo', 'files.jsonl'))) as { file: string }[];
    expect(files.map((f) => f.file)).toEqual([CONFIG_FILE, 'src/App.tsx', 'src/Button.tsx', 'src/distance.ts']);
    // A dist folder is not walked, so it is recorded as a folder.
    expect((await readRepo('repo')).ignoredFiles).toEqual([
      'dist/',
      'packages/ui/dist/',
      'src/Button.spec.tsx',
      'src/Button.stories.tsx',
      'src/Button.test.tsx',
      'src/deep/Card.stories.mdx',
    ]);
  });

  it('adds scan.ignore patterns to the defaults', async () => {
    const dir = await makeRepo('repo', {
      [CONFIG_FILE]: { ...REACT_CONFIG, scan: { ignore: ['**/__tests__/', 'generated/'] } },
      'src/__tests__/App.ts': '',
      'src/Button.test.tsx': '',
      'generated/api.ts': '',
    });
    const io = fakeIo();
    expect(await runScan([dir, '--out', out], io)).toBe(0);
    const files = (await readJsonLines(join(out, 'repo', 'files.jsonl'))) as { file: string }[];
    expect(files.map((f) => f.file)).toEqual([CONFIG_FILE, 'src/App.tsx']);
    expect((await readRepo('repo')).ignoredFiles).toEqual(['generated/', 'src/Button.test.tsx', 'src/__tests__/']);
    expect(io.out()).toContain('repo: 2 files, 3 ignored (react 2)');
  });

  it('stops at folders only for folder patterns', async () => {
    const dir = join(tmp, 'tree');
    await writeFiles(dir, { 'a.test.d/b.ts': '', 'a.test.d/c.test.ts': '', 'build/x.js': '', 'keep.ts': '' });
    expect(await listFiles(dir, { ignore: [...DEFAULT_IGNORE, 'build/**'] })).toEqual({
      files: ['a.test.d/b.ts', 'keep.ts'],
      ignored: ['a.test.d/c.test.ts', 'build/'],
    });
    expect(await listFiles(dir)).toEqual({ files: ['a.test.d/b.ts', 'a.test.d/c.test.ts', 'build/x.js', 'keep.ts'], ignored: [] });
  });

  it('matches paths patterns against the whole path', () => {
    const match = (pattern: string, path: string) => globToRegExp(pattern).test(path);
    expect(match('apps/web/**', 'apps/web/src/a.tsx')).toBe(true);
    expect(match('apps/web/**', 'apps/website/a.tsx')).toBe(false);
    expect(match('apps/*/src/*.tsx', 'apps/web/src/a.tsx')).toBe(true);
    expect(match('apps/*/src/*.tsx', 'apps/web/src/deep/a.tsx')).toBe(false);
    expect(match('**/*.vue', 'App.vue')).toBe(true);
    expect(match('**/*.vue', 'a/b/App.vue')).toBe(true);
    expect(match('apps/{web,mobile}/**', 'apps/mobile/x.ts')).toBe(true);
    expect(match('src/[ab].ts', 'src/b.ts')).toBe(true);
    expect(match('src/[!ab].ts', 'src/b.ts')).toBe(false);
    expect(match('src/?.ts', 'src/a.ts')).toBe(true);
    expect(match('./src/', 'src/a/b.ts')).toBe(true);
    expect(match('src/a.ts', 'src/a+ts')).toBe(false);
  });
});

describe('git', () => {
  it('records the commit and remote, and notes uncommitted changes', async () => {
    const dir = await makeRepo('tracked');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
    git('init', '-q');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'first');
    git('remote', 'add', 'origin', 'https://user:secret-token@github.com/failte/tracked.git');
    await writeFile(join(dir, 'src/App.tsx'), 'changed');

    const io = fakeIo();
    expect(await runScan([dir, '--out', out], io)).toBe(0);
    const repo = await readRepo('tracked');
    expect(repo.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(repo.remoteUrl).toBe('https://github.com/failte/tracked.git');
    const diagnostics = await readJsonLines(join(out, 'tracked', 'diagnostics.jsonl'));
    expect(diagnostics).toEqual([{ level: 'warning', message: expect.stringContaining('Has uncommitted changes') }]);
    expect(await readFile(join(out, 'tracked', 'snapshot.json'), 'utf8')).not.toContain('secret-token');
  });

  it('notes a folder that is not in a git repo', async () => {
    const dir = await makeRepo('plain');
    expect(await runScan([dir, '--out', out], fakeIo())).toBe(0);
    expect((await readRepo('plain')).commit).toBeNull();
    expect(await readJsonLines(join(out, 'plain', 'diagnostics.jsonl'))).toEqual([
      { level: 'warning', message: 'Not in a git repo, so the commit is unknown.' },
    ]);
  });

  it('fails a repo that cannot be cloned, says why, and still cleans up', async () => {
    const missing = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' });
    const deps = fakeClone({ 'git@github.com:failte/gone.git': missing });
    expect(await runScan(['https://user:tok@github.com/failte/private.git', '--out', out], fakeIo(), deps)).toBe(2);
    const priv = await readRepo('private');
    expect(priv.input).toBe('https://github.com/failte/private.git');
    expect(priv.error).toBe("Could not clone https://github.com/failte/private.git: fatal: repository 'https://user:tok@github.com/failte/private.git' not found");
    expect(await runScan(['git@github.com:failte/gone.git', '--out', out], fakeIo(), deps)).toBe(2);
    expect((await readRepo('gone')).error).toBe('git is not installed or not on the PATH. Install git to scan git URLs.');
    for (const dest of deps.dests) expect(existsSync(dest)).toBe(false);
  });

  it('refuses the ext:: and file:// transports when cloning for real', async () => {
    const marker = join(tmp, 'ran');
    const repo = await makeRepo('local-src');
    for (const url of [`ext::sh -c touch% ${marker}`, `file://${repo}`]) {
      await expect(runGit(cloneArgs(url, join(tmp, 'dest')))).rejects.toThrow(/transport .* not allowed/);
    }
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(tmp, 'dest'))).toBe(false);
  });

  it('recognizes git URLs', () => {
    for (const url of ['https://github.com/failte/web.git', 'ssh://git@host/failte/web', 'git@github.com:failte/web.git']) {
      expect(isGitUrl(url)).toBe(true);
    }
    for (const url of ['http://github.com/a.git', 'ext::sh -c x', 'file:///tmp/a', '--upload-pack=x', 'github.com/a', 'git@host://a']) {
      expect(isGitUrl(url)).toBe(false);
    }
    expect(repoNameFromUrl('https://github.com/failte/web.git')).toBe('web');
    expect(repoNameFromUrl('git@github.com:failte/mobile-app.git/')).toBe('mobile-app');
    expect(redactUrl('https://x:secret@github.com/a.git')).toBe('https://github.com/a.git');
    expect(redactUrl('git@github.com:a.git')).toBe('git@github.com:a.git');
  });
});

describe('results folders', () => {
  it('names folders after repos, adding -2 for repeats', () => {
    expect(uniqueNames(['web', 'web', 'Web', 'my app', '.hidden', ''])).toEqual(['web', 'web-2', 'Web-3', 'my-app', 'hidden', 'repo']);
    // reports/ holds the report command's reports, so no repo may take it.
    expect(uniqueNames(['reports', 'Reports'])).toEqual(['reports-2', 'Reports-3']);
  });

  it('replaces earlier results, but leaves other folders alone', async () => {
    const dir = await makeRepo('web');
    await writeFiles(out, { 'web/snapshot.json': '{}', 'web/stale.txt': 'old' });
    expect(await runScan([dir, '--out', out], fakeIo())).toBe(0);
    expect(existsSync(join(out, 'web', 'stale.txt'))).toBe(false);

    await mkdir(join(tmp, 'out2', 'web'), { recursive: true });
    await writeFile(join(tmp, 'out2', 'web', 'important.txt'), 'keep');
    const io = fakeIo();
    expect(await runScan([dir, '--out', join(tmp, 'out2')], io)).toBe(2);
    expect(await readFile(join(tmp, 'out2', 'web', 'important.txt'), 'utf8')).toBe('keep');
    expect(io.err()).toContain("already exists and doesn't hold scan results");
  });
});

describe('options and cleanup', () => {
  it('parses options', () => {
    expect(parseScanArgs(['a', '--config', 'c.json', '--out=o', 'b'])).toEqual({
      inputs: ['a', 'b'],
      config: 'c.json',
      out: 'o',
      strict: false,
      json: false,
      help: false,
      extension: {},
    });
    expect(parseScanArgs(['a', '--json']).json).toBe(true);
    expect(() => parseScanArgs(['--nope'])).toThrow('Unknown option for scan: --nope');
    expect(() => parseScanArgs(['--out'])).toThrow('--out needs a value.');
  });

  it('removes every temporary folder at once, as on Ctrl-C', async () => {
    const temp = new TempDirs();
    const dirs = [await temp.create(), await temp.create()];
    await writeFile(join(dirs[0]!, 'file'), 'x');
    temp.removeAllSync();
    for (const dir of dirs) expect(existsSync(dir)).toBe(false);
    expect(temp.size).toBe(0);
  });
});
