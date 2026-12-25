import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { brand } from '../src/brand.js';
import { parseScanArgs, runScan } from '../src/commands/scan.js';
import { EXTENSION_CONTRACT_VERSION, type ExtensionFactory } from '../src/extension/contract.js';
import { activate, checkExtensionVersion, ExtensionRefusedError, findExtension, loadExtension, useExtension } from '../src/extension/load.js';
import { CONTRACT, fakeIo } from './helpers.js';

const FIXTURE = join(import.meta.dirname, 'fixtures/extension/index.mjs');
const testFactory = async (version?: string): Promise<ExtensionFactory> => {
  (globalThis as { TEST_EXTENSION_CONTRACT?: string }).TEST_EXTENSION_CONTRACT = version;
  return ((await import(pathToFileURL(FIXTURE).href)) as { default: ExtensionFactory }).default;
};

afterEach(() => {
  useExtension(undefined);
  delete (globalThis as { TEST_EXTENSION_CONTRACT?: string }).TEST_EXTENSION_CONTRACT;
});

describe('the extension contract version', () => {
  it('is the one in packages/contract/contract.json, apart from the adapter contract\'s', () => {
    const contract = JSON.parse(readFileSync(join(CONTRACT, 'contract.json'), 'utf8')) as { contractVersion: string; extensionContractVersion: string };
    expect(EXTENSION_CONTRACT_VERSION).toBe(contract.extensionContractVersion);
    expect(contract.extensionContractVersion).not.toBe(contract.contractVersion);
  });

  it('accepts the same major version, and a newer minor one with a warning', () => {
    expect(checkExtensionVersion('x', '1.0.0', '1.2.0')).toEqual({ accepted: true });
    const newer = checkExtensionVersion('x', '1.3.0', '1.2.0');
    expect(newer.accepted).toBe(true);
    expect(newer.message).toContain('newer than this version');
  });

  it('refuses another major version, or a version that isn\'t semver, and says what to install', () => {
    const older = checkExtensionVersion('x', '0.9.0', '1.0.0');
    expect(older.accepted).toBe(false);
    expect(older.message).toContain('Install a version of x written for extension contract 1.x.');
    const newer = checkExtensionVersion('x', '2.0.0', '1.0.0');
    expect(newer.accepted).toBe(false);
    expect(newer.message).toContain(`Upgrade ${brand.name} to a version that implements extension contract 2.x`);
    expect(checkExtensionVersion('x', 'one', '1.0.0').accepted).toBe(false);
    expect(checkExtensionVersion('x', undefined, '1.0.0').accepted).toBe(false);
  });
});

describe('loading an extension', () => {
  it('gives the extension the CLI\'s helpers', async () => {
    const { extension } = activate(await testFactory(), 'test-extension');
    expect((extension as unknown as { helpersSeen: string[] }).helpersSeen).toEqual(expect.arrayContaining(['brand', 'command', 'formatJson', 'UsageError', 'VERSION']));
  });

  it('refuses an extension written for another major version before using it', async () => {
    expect(() => activate(async () => undefined as never, 'x')).toThrow();
    const factory = await testFactory('2.0.0');
    expect(() => activate(factory, 'test-extension')).toThrow(ExtensionRefusedError);
  });

  it('finds the package beside the project, or beside the CLI, without the network', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'extension-')));
    try {
      const pkg = join(dir, 'node_modules', ...brand.proPackage.split('/'));
      mkdirSync(pkg, { recursive: true });
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: brand.proPackage, type: 'module', exports: { '.': { default: './index.js' } } }));
      writeFileSync(join(pkg, 'index.js'), 'export default () => ({});\n');
      const elsewhere = pathToFileURL(join(tmpdir(), 'no-cli-here.js')).href;
      expect(findExtension(dir, elsewhere)).toBe(join(pkg, 'index.js'));
      // A global install puts it beside the CLI.
      expect(findExtension(tmpdir(), pathToFileURL(join(dir, 'node_modules', 'cli', 'main.js')).href)).toBe(join(pkg, 'index.js'));
      const empty = mkdtempSync(join(tmpdir(), 'no-extension-'));
      expect(findExtension(empty, elsewhere)).toBeUndefined();
      rmSync(empty, { recursive: true });
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('loads nothing when extensions are turned off', async () => {
    expect(await loadExtension(fakeIo(), { DS_SCANNER_EXTENSIONS: 'off' })).toBeUndefined();
  });
});

describe('an extension\'s flags', () => {
  it('are refused without the extension, as any unknown option', () => {
    expect(() => parseScanArgs(['.', '--loud'])).toThrow('Unknown option for scan: --loud');
  });

  it('are read with the extension, with or without a value, and listed in the help', async () => {
    useExtension(activate(await testFactory(), 'test-extension').extension);
    expect(parseScanArgs(['.', '--colors', 'a.json', '--loud']).extension).toEqual({ colors: 'a.json', loud: true });
    expect(parseScanArgs(['--colors=b.json', '.']).extension).toEqual({ colors: 'b.json' });
    expect(() => parseScanArgs(['.', '--colors'])).toThrow('--colors needs a value.');
    expect(() => parseScanArgs(['.', '--quiet'])).toThrow('Unknown option for scan: --quiet');
    const io = fakeIo();
    await runScan(['--help'], io);
    expect(io.out()).toContain('--colors <file>');
    expect(io.out()).toContain('A test flag without a value.');
  });
});

describe('the CLI without an extension', () => {
  it('runs from its build with extensions off, and with the workspace\'s Pro package found', () => {
    const cli = join(import.meta.dirname, '../dist/cli.js');
    expect(execFileSync(process.execPath, [cli, '--version'], { encoding: 'utf8', env: { ...process.env, DS_SCANNER_EXTENSIONS: 'off' } }).trim()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
