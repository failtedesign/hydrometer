import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { vueAdapter } from '../src/adapters/vue.js';
import { runAdapterHost, runAdapters } from '../src/commands/adapters.js';
import { runScan, type ScanDeps } from '../src/commands/scan.js';
import { AdapterRefusedError, checkContractVersion, CONTRACT_VERSION } from '../src/contract/version.js';
import { UsageError } from '../src/errors.js';
import { main } from '../src/main.js';
import { runGit } from '../src/scan/git.js';
import { processAdapters, type OpenAdapter } from '../src/scan/open-adapter.js';
import { checkResults, CONTRACT, fakeIo, readLines, SAMPLES, writeFiles } from './helpers.js';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const FIXTURE = fileURLToPath(new URL('./fixtures/protocol-adapter.mjs', import.meta.url));
const AT = new Date('2026-12-16T10:00:00Z');
const RESULT_FILES = ['snapshot.json', 'instances.jsonl', 'diagnostics.jsonl', 'files.jsonl'];

const deps = (openAdapter?: OpenAdapter): ScanDeps => ({
  git: runGit,
  clone: async () => Promise.reject(new Error('no clone')),
  now: () => AT,
  ...(openAdapter ? { openAdapter } : {}),
});

/** The built-in adapters, each served by `adapter-host` in its own process. */
const hosted = (timeoutMs?: number) => processAdapters([process.execPath, CLI, 'adapter-host'], timeoutMs);

/** The test adapter in fixtures/, behaving as `mode` says. */
const testAdapter = (mode: string, timeoutMs?: number) => processAdapters([process.execPath, FIXTURE, mode], timeoutMs);

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'process-adapter-test-'));
});
afterEach(async () => {
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

describe('the contract version', () => {
  it('is the one in packages/contract/contract.json', () => {
    const { contractVersion } = JSON.parse(readFileSync(join(CONTRACT, 'contract.json'), 'utf8')) as { contractVersion: string };
    expect(CONTRACT_VERSION).toBe(contractVersion);
  });

  it.each([
    ['the same version', '1.4.0', true, false],
    ['an older minor', '1.0.0', true, false],
    ['a newer patch', '1.4.9', true, false],
    ['a newer minor', '1.7.0', true, true],
    ['a newer major', '2.0.0', false, false],
    ['an older major', '0.9.0', false, false],
    ['a prerelease of the same major', '1.4.0-beta.1', true, false],
  ])('accepts or refuses %s', (_name, version, accepted, newerMinor) => {
    const check = checkContractVersion('test', version, '1.4.0');
    expect([check.accepted, check.newerMinor]).toEqual([accepted, newerMinor]);
  });

  it.each([['1.4'], ['v1.4.0'], [''], [14], [undefined]])('refuses %j, which isn\'t semver', (version) => {
    const check = checkContractVersion('test', version, '1.4.0');
    expect(check.accepted).toBe(false);
    expect(check.message).toContain("isn't a version like 1.4.0");
  });

  it('says what to do about a different major version', () => {
    expect(checkContractVersion('swiftui', '2.1.0', '1.4.0').message).toBe(
      "The swiftui adapter was written for contract 2.1.0, and this version of the scanner implements contract 1.4.0. Their major versions differ, so its results can't be trusted. Upgrade the scanner, or use a version of the adapter written for contract 1.x.",
    );
    expect(checkContractVersion('swiftui', '0.3.0', '1.4.0').message).toContain('Use a version of the adapter written for contract 1.x.');
  });
});

describe('built-in adapters out of process', () => {
  it('give samples/ the same results as in process, byte for byte', async () => {
    const inProcess = join(tmp, 'in');
    const outOfProcess = join(tmp, 'out');
    expect(await runScan([SAMPLES, '--out', inProcess], fakeIo(), deps())).toBe(0);
    expect(await runScan([SAMPLES, '--out', outOfProcess], fakeIo(), deps(hosted()))).toBe(0);
    for (const file of RESULT_FILES) {
      expect(await readFile(join(outOfProcess, 'samples', file), 'utf8'), file).toBe(await readFile(join(inProcess, 'samples', file), 'utf8'));
    }
    expect(await readFile(join(outOfProcess, 'summary.json'), 'utf8')).toBe(await readFile(join(inProcess, 'summary.json'), 'utf8'));
  }, 60_000);
});

describe('an adapter in a separate process', () => {
  const FILES = {
    'ds-scanner.config.json': { platforms: { react: { packages: ['@failte/ds-react'] } } },
    'src/a.tsx': 'export const A = () => null;\n',
    'src/b.tsx': 'export const B = () => null;\n',
    'src/x.tsx': 'export const X = () => null;\n',
  };

  async function scan(mode: string, timeoutMs?: number) {
    const repo = join(tmp, 'repo');
    await writeFiles(repo, FILES);
    const out = join(tmp, 'out');
    const io = fakeIo();
    const code = await runScan([repo, '--out', out], io, deps(testAdapter(mode, timeoutMs)));
    const dir = join(out, 'repo');
    return {
      code,
      io,
      snapshot: JSON.parse(await readFile(join(dir, 'snapshot.json'), 'utf8')) as { status: string; error?: string },
      instances: await readLines(join(dir, 'instances.jsonl')),
      diagnostics: await readLines(join(dir, 'diagnostics.jsonl')),
    };
  }

  it('gets a collect and scanFile call for each file, and its resolve calls answered', async () => {
    const { code, instances } = await scan('good');
    expect(code).toBe(0);
    expect(instances.map((i) => [i.file, (i.props as Record<string, unknown>).resolved])).toEqual([
      ['src/a.tsx', 'file'],
      ['src/b.tsx', 'file'],
      ['src/x.tsx', 'file'],
    ]);
  });

  it.each([
    ['a newer major version', 'version=2.0.0', 'was written for contract 2.0.0'],
    ['an older major version', 'version=0.9.0', 'was written for contract 0.9.0'],
    ['a version that isn\'t semver', 'version=latest', '"latest", isn\'t a version like 1.10.0'],
    ['an invalid hello', 'bad-hello', "The test adapter sent an invalid hello, so it can't be run: must have extensions."],
  ])('stops the scan before any file is read, for %s', async (_name, mode, message) => {
    const repo = join(tmp, 'repo');
    await writeFiles(repo, FILES);
    const out = join(tmp, 'out');
    await expect(runScan([repo, '--out', out], fakeIo(), deps(testAdapter(mode)))).rejects.toThrow(AdapterRefusedError);
    await expect(runScan([repo, '--out', out], fakeIo(), deps(testAdapter(mode)))).rejects.toThrow(message);
    expect(existsSync(join(out, 'repo'))).toBe(false);
  });

  it('makes a refusal end the command with exit code 1, as main does for every usage error', async () => {
    const io = fakeIo();
    expect(await main(['scan', '--no-such-option'], io)).toBe(1);
    expect(new AdapterRefusedError('refused')).toBeInstanceOf(UsageError);
  });

  it('runs an adapter on a newer minor version with a warning, and keeps fields the core doesn\'t know, in its hello too', async () => {
    const { code, instances, diagnostics } = await scan('newer-minor');
    expect(code).toBe(0);
    expect(instances.map((i) => i.confidence)).toEqual([0.9, 0.9, 0.9]);
    expect(diagnostics).toContainEqual({
      level: 'warning',
      message:
        "The test adapter was written for contract 1.99.0, newer than this version of the scanner's 1.10.0. It runs, and fields this version doesn't know are kept as they are. Upgrade the scanner to check them.",
      entry: 'react',
      adapter: 'react',
    });
    // The extra field isn't in the contract's schema, so the results don't match it until the core knows the field.
    await rm(join(tmp, 'out'), { recursive: true });
  });

  it('counts only valid instances, and reports each invalid event as an error naming the file and field', async () => {
    const { code, instances, diagnostics } = await scan('invalid');
    expect(code).toBe(0);
    expect(instances).toHaveLength(3);
    expect(diagnostics.filter((d) => d.file === 'src/a.tsx')).toEqual([
      {
        level: 'error',
        message: "src/a.tsx: the test adapter sent an invalid instance, which isn't counted: /line must be at least 1.",
        file: 'src/a.tsx',
        entry: 'react',
        adapter: 'react',
      },
      {
        level: 'error',
        message: "src/a.tsx: the test adapter sent an invalid diagnostic, which isn't counted: must have message.",
        file: 'src/a.tsx',
        entry: 'react',
        adapter: 'react',
      },
    ]);
  });

  it('fails the repo, with its stderr, when the adapter exits before it finishes', async () => {
    const { code, snapshot } = await scan('crash');
    expect(code).toBe(2);
    expect(snapshot.status).toBe('failed');
    expect(snapshot.error).toBe('The test adapter exited with code 3 before it finished. Its stderr:\nfacts 3\nSomething broke inside the test adapter.');
  });

  it('fails the repo when the adapter doesn\'t answer in time', async () => {
    const { snapshot } = await scan('hang', 300);
    expect(snapshot.status).toBe('failed');
    expect(snapshot.error).toBe("The test adapter didn't answer scanFile for src/a.tsx within 300 ms. Its stderr:\nfacts 3");
  });

  it('fails the repo when the adapter writes something other than a message to stdout', async () => {
    const { snapshot } = await scan('noise');
    expect(snapshot.error).toContain("The test adapter wrote a line that isn't JSON to stdout: scanning a file. Only protocol messages may go to stdout; logs belong on stderr.");
  });

  it('fails the repo with the adapter\'s error when a call fails', async () => {
    const { snapshot } = await scan('throw');
    expect(snapshot.error).toBe("The test adapter failed on src/a.tsx: The test adapter can't read this file. Its stderr:\nfacts 3");
  });

  it('fails the repo when the adapter can\'t be started', async () => {
    const repo = join(tmp, 'repo');
    await writeFiles(repo, FILES);
    const out = join(tmp, 'out');
    expect(await runScan([repo, '--out', out], fakeIo(), deps(processAdapters(['no-such-adapter-program'])))).toBe(2);
    const snapshot = JSON.parse(await readFile(join(out, 'repo', 'snapshot.json'), 'utf8')) as { error: string };
    expect(snapshot.error).toBe("Couldn't start the react adapter: no-such-adapter-program wasn't found.");
  });
});

describe('adapters', () => {
  it('lists the built-in adapters', async () => {
    const io = fakeIo();
    expect(await runAdapters([], io)).toBe(0);
    expect(io.out()).toContain(`implements contract ${CONTRACT_VERSION}. Built-in adapters:`);
    expect(io.out()).toMatch(/^react-native\s+react-native\s+\S+\s+1\.10\.0\s+accepted$/m);
  });

  it('prints JSON with --json', async () => {
    const io = fakeIo();
    expect(await runAdapters(['--json'], io)).toBe(0);
    const output = JSON.parse(io.out()) as { contractVersion: string; adapters: { name: string; accepted: boolean; builtIn: boolean }[] };
    expect(output.contractVersion).toBe(CONTRACT_VERSION);
    expect(output.adapters.map((a) => a.name)).toEqual(['react', 'react-native', 'vue', 'angular', 'web-components']);
    expect(output.adapters.every((a) => a.accepted && a.builtIn)).toBe(true);
  });

  it('shows an adapter the core would refuse, and exits with 1', async () => {
    const io = fakeIo();
    expect(await runAdapters([], io, { react: { name: 'react', contractVersion: '2.0.0' }, vue: { name: 'vue', contractVersion: '1.11.0' } })).toBe(1);
    expect(io.out()).toMatch(/^react\s+react\s+\S+\s+2\.0\.0\s+refused$/m);
    expect(io.out()).toMatch(/^vue\s+vue\s+\S+\s+1\.11\.0\s+accepted, with a warning$/m);
    expect(io.out()).toContain('Refused: The react adapter was written for contract 2.0.0');
  });

  it('refuses arguments and unknown options', async () => {
    await expect(runAdapters(['react'], fakeIo())).rejects.toThrow(UsageError);
    await expect(runAdapters(['--all'], fakeIo())).rejects.toThrow('Unknown option for adapters: --all');
  });

  it('is in the main help', async () => {
    const io = fakeIo();
    await main(['--help'], io);
    expect(io.out()).toContain('adapters      List the adapters');
    expect(io.out()).toContain('adapter-host  Serve a built-in adapter');
  });
});

describe('adapter-host', () => {
  it('needs one built-in adapter', async () => {
    await expect(runAdapterHost([], fakeIo())).rejects.toThrow('Name one adapter to serve.');
    await expect(runAdapterHost(['swiftui'], fakeIo())).rejects.toThrow("There's no built-in adapter named swiftui.");
  });

  it('says hello, and exits with 1 when the core closes stdin without done', async () => {
    const io = fakeIo();
    expect(await runAdapterHost(['vue'], io)).toBe(1);
    const hello = JSON.parse(io.out().split('\n')[0]!) as Record<string, unknown>;
    expect(hello).toMatchObject({ type: 'hello', name: 'vue', platform: 'vue', contractVersion: CONTRACT_VERSION, extensions: [...vueAdapter.extensions], collect: true });
    expect(io.err()).toBe('The core closed stdin without sending done.\n');
  });
});
