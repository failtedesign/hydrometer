import dgram from 'node:dgram';
import dns from 'node:dns';
import { readdirSync, readFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScan } from '../src/commands/scan.js';
import { CONFIG_FILE } from '../src/constants.js';
import { main } from '../src/main.js';
import { cloneArgs, runGit } from '../src/scan/git.js';
import { ALL_DS, fakeIo, SAMPLES, writeJson } from './helpers.js';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..');
const NETWORK_MODULES = ['http', 'https', 'http2', 'net', 'tls', 'dns', 'dgram'];
/** The git commands the CLI may run: the clone of a URL the user passes in, and commands that only read the local repo. */
const LOCAL_GIT = new Set(['rev-parse', 'config', 'status']);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
}

const sources = walk(join(CLI, 'src')).filter((f) => f.endsWith('.ts'));
const vendored = walk(join(CLI, 'vendor')).filter((f) => /\.(c|m)?js$/.test(f));

describe('no network code', () => {
  const imports = new RegExp(
    String.raw`(?:from\s*|require\(\s*|import\(\s*)['"](?:node:)?(${NETWORK_MODULES.join('|')})(?:/[^'"]*)?['"]`,
    'g',
  );

  it('imports no network module, in the CLI or its vendored parsers', () => {
    const found = [...sources, ...vendored].flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(imports)].map((m) => `${relative(CLI, file)}: ${m[1]}`),
    );
    expect(found).toEqual([]);
  });

  it('calls no fetch, XMLHttpRequest or WebSocket', () => {
    const calls = /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/;
    expect([...sources, ...vendored].filter((file) => calls.test(readFileSync(file, 'utf8'))).map((f) => relative(CLI, f))).toEqual([]);
  });

  it('starts processes only from scan/git.ts, and only git, apart from adapters in a separate process, which no scan starts yet', () => {
    const spawning = sources.filter((file) => /['"](?:node:)?child_process['"]/.test(readFileSync(file, 'utf8')));
    expect(spawning.map((f) => relative(CLI, f)).sort()).toEqual([join('src', 'contract', 'process-adapter.ts'), join('src', 'scan', 'git.ts')]);
    const git = readFileSync(join(CLI, 'src', 'scan', 'git.ts'), 'utf8');
    expect([...git.matchAll(/\b(execFile|spawn|exec|fork|execSync|spawnSync|execFileSync)\(\s*'([^']*)'/g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(['execFile git']);
    // The out-of-process protocol is for tests and adapter-host until a config can name an adapter's command.
    const users = sources.filter((file) => /\b(processAdapters|openProcessAdapter)\(/.test(readFileSync(file, 'utf8'))).map((f) => relative(CLI, f));
    expect(users.sort()).toEqual([join('src', 'contract', 'process-adapter.ts'), join('src', 'scan', 'open-adapter.ts')]);
  });

  it('runs only local git commands, apart from the clone', () => {
    const commands = sources.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/\bgit\(\[\s*'([^']+)'/g)].map((m) => m[1]!));
    expect(commands.length).toBeGreaterThan(0);
    expect(commands.filter((c) => !LOCAL_GIT.has(c))).toEqual([]);
    // The clone fetches only the URL passed in, over https or ssh, without submodules or tags.
    const clone = cloneArgs('https://example.com/web.git', '/tmp/web');
    expect(clone.slice(clone.indexOf('clone'))).toEqual(['clone', '--depth', '1', '--single-branch', '--no-tags', '--quiet', '--', 'https://example.com/web.git', '/tmp/web']);
  });
});

describe('offline', () => {
  let tmp: string;
  const attempts: string[] = [];

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'offline-test-'));
    attempts.length = 0;
    const block = (what: string) => () => {
      attempts.push(what);
      throw new Error(`network call: ${what}`);
    };
    vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(block('net.Socket.connect'));
    vi.spyOn(net, 'connect').mockImplementation(block('net.connect'));
    vi.spyOn(net, 'createConnection').mockImplementation(block('net.createConnection'));
    vi.spyOn(tls, 'connect').mockImplementation(block('tls.connect'));
    vi.spyOn(http, 'request').mockImplementation(block('http.request'));
    vi.spyOn(http, 'get').mockImplementation(block('http.get'));
    vi.spyOn(https, 'request').mockImplementation(block('https.request'));
    vi.spyOn(https, 'get').mockImplementation(block('https.get'));
    vi.spyOn(http2, 'connect').mockImplementation(block('http2.connect'));
    vi.spyOn(dns, 'lookup').mockImplementation(block('dns.lookup'));
    vi.spyOn(dns, 'resolve').mockImplementation(block('dns.resolve'));
    vi.spyOn(dns.promises, 'lookup').mockImplementation(block('dns.promises.lookup'));
    vi.spyOn(dgram, 'createSocket').mockImplementation(block('dgram.createSocket'));
    vi.stubGlobal('fetch', block('fetch'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    await rm(tmp, { recursive: true, force: true });
  });

  it('blocks network calls in this test', () => {
    expect(() => fetch('https://example.com')).toThrow('network call: fetch');
    expect(() => net.connect(443, 'example.com')).toThrow('network call');
    attempts.length = 0;
  });

  it('runs init, config and scan on the samples with no network, and gets the same results', async () => {
    const dir = join(tmp, 'samples');
    await cp(SAMPLES, dir, { recursive: true });
    await rm(join(dir, CONFIG_FILE));
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], fakeIo())).toBe(0);
    expect(await main(['config', dir], fakeIo())).toBe(0);

    // The samples' own config and catalog, so the results can be compared with the expected ones.
    const out = join(tmp, 'out');
    const git: string[][] = [];
    const io = fakeIo();
    const code = await runScan([SAMPLES, '--out', out], io, {
      git: (args, options) => {
        git.push(args);
        return runGit(args, options);
      },
      clone: async () => {
        throw new Error('no clone expected');
      },
    });
    expect(code, io.err()).toBe(0);
    const expected = JSON.parse(await readFile(join(SAMPLES, 'expected', 'summary.json'), 'utf8'));
    const summary = JSON.parse(await readFile(join(out, 'summary.json'), 'utf8'));
    expect(summary.tokenCoverage.coverage).toEqual(expected.tokenCoverage.coverage);
    expect(git.length).toBeGreaterThan(0);
    expect(git.map((args) => args[0]).filter((c) => !LOCAL_GIT.has(c!))).toEqual([]);
    expect(attempts).toEqual([]);
  });

  it('lists the installed versions from the lock file, without asking a registry for the latest', async () => {
    const dir = join(tmp, 'web');
    await cp(join(SAMPLES, 'apps', 'web-react'), dir, { recursive: true });
    await writeJson(join(dir, CONFIG_FILE), { platforms: { react: { packages: ['@failte/ds-react'] } } });
    const io = fakeIo();
    expect(await main(['scan', dir, '--out', join(tmp, 'out')], io)).toBe(0);
    const repo = JSON.parse(await readFile(join(tmp, 'out', 'web', 'snapshot.json'), 'utf8'));
    expect(repo.status).toBe('ok');
    expect(repo.versions).toEqual([{ package: '@failte/ds-react', app: '.', installed: '4.2.0', from: 'package-lock.json' }]);
    expect(io.out()).not.toContain('latest');
    expect(attempts).toEqual([]);
  });
});
