import { existsSync } from 'node:fs';
import { command } from '../src/brand.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, checkConfig, loadConfig } from '../src/config/config.js';
import { JsonSyntaxError, parseJson } from '../src/config/json-source.js';
import { closest, configSchema } from '../src/config/keys.js';
import { CONFIG_FILE } from '../src/constants.js';
import { main } from '../src/main.js';
import { replaceBrand } from '../../../scripts/rename.mjs';
import { CONTRACT, checkResults, fakeIo, SAMPLES, writeFiles } from './helpers.js';

type BrandUrls = { configSchemaUrl: string; docsUrl: string; homeUrl: string };

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'schema-test-'));
});
afterEach(async () => {
  // Every results folder a test wrote is checked against the contract before it's removed.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const CLI = join(SAMPLES, '../packages/cli');
const validate = new Ajv({ allErrors: true, strict: false }).compile(configSchema);

/** The config as a file would hold it, with one key per line. */
const pretty = (json: unknown) => `${JSON.stringify(json, null, 2)}\n`;

const VALID = {
  $schema: 'https://example.com/config.v1.json',
  designSystem: { components: 'ds-components.json' },
  platforms: {
    react: { packages: ['@failte/ds-react'], paths: ['apps/web/**'] },
    'react-v2.3.4': { adapter: 'react', packages: ['@failte/ds-react-legacy'] },
    'react-native': { packages: ['@failte/ds-native'] },
    vue: { packages: ['@failte/ds-vue'], globalComponents: ['FailteButton'] },
    'web-components': { manifest: 'cem.json', tagPrefix: 'failte-' },
  },
  scan: { ignore: ['**/*.test.*'] },
};

describe('the schema', () => {
  it('ships with the CLI, copied from the contract package, and has no product name', async () => {
    const pkg = JSON.parse(await readFile(join(CLI, 'package.json'), 'utf8')) as { files: string[] };
    expect(pkg.files).toContain('schema');
    const brand = JSON.parse(await readFile(join(CLI, 'brand.json'), 'utf8')) as BrandUrls & { name: string };
    const text = await readFile(join(CLI, 'schema/config.v1.json'), 'utf8');
    expect(text).toBe(await readFile(join(CONTRACT, 'schema/config.v1.json'), 'utf8'));
    expect(text.toLowerCase()).not.toContain(brand.name.toLowerCase());
    expect(brand.configSchemaUrl).toBe('https://hydrometer-ds.com/schemas/config.v1.json');
  });

  it('keeps its URL, and the site\'s, through a rename', async () => {
    const brand = JSON.parse(await readFile(join(CLI, 'brand.json'), 'utf8')) as BrandUrls & Parameters<typeof replaceBrand>[1];
    const next = { ...brand, name: 'Gauge', commands: ['gauge'], npmPackage: '@gauge/gauge', npmScope: '@gauge' };
    for (const url of [brand.configSchemaUrl, brand.docsUrl, brand.homeUrl]) {
      expect(replaceBrand(`"$schema": "${url}"`, brand, next).text).toBe(`"$schema": "${url}"`);
    }
  });

  it('accepts the samples config, the repo config and every kind of entry', async () => {
    for (const file of [join(SAMPLES, CONFIG_FILE), join(SAMPLES, '..', CONFIG_FILE)]) {
      if (!existsSync(file)) continue;
      expect(validate(JSON.parse(await readFile(file, 'utf8'))), file).toBe(true);
    }
    expect(validate(VALID)).toBe(true);
    expect(() => checkConfig(VALID, 'c.json')).not.toThrow();
  });

  it('accepts what init writes', async () => {
    await writeFiles(tmp, {
      'package.json': { name: 'app', dependencies: { react: '^18', '@failte/ds-react': '^5' } },
    });
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/ds-react', '--no-catalog'], fakeIo())).toBe(0);
    const written = JSON.parse(await readFile(join(tmp, CONFIG_FILE), 'utf8'));
    expect(written.$schema).toBe('https://hydrometer-ds.com/schemas/config.v1.json');
    expect(validate(written)).toBe(true);
  });

  it('rejects what the CLI rejects', () => {
    const bad: unknown[] = [
      [],
      {},
      { platforms: {} },
      { platforms: { reactt: { packages: ['x'] } } },
      { platforms: { 'React Legacy': { adapter: 'react', packages: ['x'] } } },
      { platforms: { 'web..legacy': { adapter: 'react', packages: ['x'] } } },
      { platforms: { react: { adapter: 'vue', packages: ['x'] } } },
      { platforms: { legacy: { adapter: 'svelte', packages: ['x'] } } },
      { platforms: { react: { packages: [] } } },
      { platforms: { react: { paths: 'src/**', packages: ['x'] } } },
      { platforms: { react: { packages: ['x'], tagPrefix: 1 } } },
      { platforms: { react: { packages: ['x'] } }, scan: { ignore: 'x' } },
    ];
    for (const json of bad) {
      expect(validate(json), JSON.stringify(json)).toBe(false);
      expect(() => checkConfig(json, 'c.json'), JSON.stringify(json)).toThrow(ConfigError);
    }
  });

  it('flags unknown keys, which the CLI warns about', () => {
    const json = { platforms: { react: { packages: ['x'], pahts: ['src/**'] } }, scna: {} };
    expect(validate(json)).toBe(false);
    expect(checkConfig(json, 'c.json').warnings).toEqual([
      'c.json: platforms.react has an unknown key "pahts", which is ignored. Did you mean "paths"?',
      'c.json: has an unknown key "scna", which is ignored. Did you mean "scan"?',
    ]);
  });
});

describe('parseJson', () => {
  it('agrees with JSON.parse', () => {
    for (const text of ['{}', '[]', '0', '-1.5e3', '"a\\u00e9\\n\\"b"', 'true', 'null', '{"a":[1,{"b":false}],"c":"d"}', ' {\n "a" : 1 }\n']) {
      expect(parseJson(text).value).toEqual(JSON.parse(text));
    }
    const proto = parseJson('{"__proto__": {"x": 1}}').value as Record<string, unknown>;
    expect(Object.keys(proto)).toEqual(['__proto__']);
    expect(Object.getPrototypeOf(proto)).toBe(Object.prototype);
  });

  it('rejects what JSON.parse rejects, with a position', () => {
    const cases: [string, number, number, string][] = [
      ['{\n  "a": 1,\n}', 3, 1, 'Remove the comma before "}"'],
      ['[1,]', 1, 4, 'Remove the comma before "]"'],
      ['{\n  // note\n}', 2, 3, 'Comments are not allowed'],
      ["{'a': 1}", 1, 2, 'Expected a key in double quotes'],
      ['{"a" 1}', 1, 6, 'Expected ":" after the key "a"'],
      ['{"a": 1 "b": 2}', 1, 9, 'Expected "," or "}" after the value of "a"'],
      ['{"a": "x', 1, 7, 'no closing quote'],
      ['{"a": 01}', 1, 8, 'Expected "," or "}"'],
      ['{"a": tru}', 1, 7, 'Expected a value'],
      ['{} {}', 1, 4, 'Expected the end of the file'],
      ['', 1, 1, 'Expected a value, but found the end of the file'],
    ];
    for (const [text, line, column, message] of cases) {
      expect(() => JSON.parse(text), text).toThrow();
      try {
        parseJson(text);
        expect.unreachable(text);
      } catch (error) {
        expect(error, text).toBeInstanceOf(JsonSyntaxError);
        expect((error as JsonSyntaxError).message, text).toContain(message);
        expect((error as JsonSyntaxError).position, text).toMatchObject({ line, column });
      }
    }
  });

  it('locates keys and values, after a byte order mark too', () => {
    const source = parseJson('﻿{\n  "platforms": {\n    "react": { "pahts": [] }\n  }\n}');
    expect(source.locate(['platforms', 'react', 'pahts'])).toEqual({
      key: { offset: 35, line: 3, column: 16, length: 7 },
      value: { offset: 44, line: 3, column: 25 },
    });
    expect(source.locate(['nope'])).toBeUndefined();
  });
});

describe('closest', () => {
  it('suggests a close, unambiguous match', () => {
    const keys = ['adapter', 'packages', 'paths', 'manifest', 'tagPrefix', 'globalComponents'];
    expect(closest('pahts', keys)).toBe('paths');
    expect(closest('pakages', keys)).toBe('packages');
    expect(closest('Paths', keys)).toBe('paths');
    expect(closest('tag_prefix', keys)).toBe('tagPrefix');
    expect(closest('globalComponent', keys)).toBe('globalComponents');
    expect(closest('reactt', ['react', 'vue'])).toBe('react');
    expect(closest('color', keys)).toBeUndefined();
    // "pat" is as close to "path" as to "pan": no guess.
    expect(closest('pat', ['path', 'pan'])).toBeUndefined();
    // Short words allow one edit only.
    expect(closest('pas', ['paths'])).toBeUndefined();
  });
});

describe('config messages', () => {
  it('give the line and column of each problem', async () => {
    const file = join(tmp, CONFIG_FILE);
    await writeFile(file, pretty({ platforms: { reactt: { packages: ['x'] }, vue: { paths: 'src/**', packages: ['y'] } } }));
    const error = await loadConfig(file, 'c.json').catch((e: unknown) => e);
    expect((error as ConfigError).message).toBe(
      [
        'c.json has 2 problems:',
        '  - c.json:3:5: platforms.reactt needs an "adapter", because reactt is not a platform. Did you mean "react"? Otherwise, set "adapter" to one of: react, react-native, vue, angular, web-components.',
        '  - c.json:9:16: platforms.vue.paths must be a list of strings.',
      ].join('\n'),
    );
    expect((error as ConfigError).fixes).toMatchObject([{ parent: ['platforms'], from: 'reactt', to: 'react' }]);
  });

  it('give the position of invalid JSON', async () => {
    const file = join(tmp, CONFIG_FILE);
    await writeFile(file, '{\n  "platforms": {},\n}\n');
    await expect(loadConfig(file, 'c.json')).rejects.toThrow('c.json:3:1: is not valid JSON. Remove the comma before "}": JSON does not allow a trailing comma.');
  });

  it('suggest a platform for a misspelled adapter', () => {
    expect(() => checkConfig({ platforms: { legacy: { adapter: 'reac', packages: ['x'] } } }, 'c.json')).toThrow(
      'platforms.legacy.adapter must be one of: react, react-native, vue, angular, web-components. Did you mean "react"?',
    );
  });

  it("don't suggest a platform that already has an entry", () => {
    expect(() => checkConfig({ platforms: { react: { packages: ['x'] }, reactt: { packages: ['y'] } } }, 'c.json')).toThrow(
      'platforms.reactt needs an "adapter", because reactt is not a platform. Use one of:',
    );
  });

  it('make unknown keys problems with strict', () => {
    const json = { platforms: { react: { packages: ['x'], pahts: [] } } };
    expect(() => checkConfig(json, 'c.json', { strict: true })).toThrow('c.json: platforms.react has an unknown key "pahts". Did you mean "paths"?');
  });
});

describe('scan and init with unknown keys', () => {
  const TYPO = { platforms: { react: { packages: ['@failte/ds-react'], pahts: ['src/**'] } } };

  it('scan warns, points to config --fix, and fails with --strict', async () => {
    await writeFiles(tmp, { [`repo/${CONFIG_FILE}`]: pretty(TYPO), 'repo/src/App.tsx': '' });
    const repo = join(tmp, 'repo');
    const io = fakeIo();
    expect(await main(['scan', repo, '--out', join(tmp, 'out')], io)).toBe(0);
    expect(io.out()).toContain(
      `  Warning: ${join(repo, CONFIG_FILE)}:7:7: platforms.react has an unknown key "pahts", which is ignored. Did you mean "paths"?\n` +
        `  Warning: Not in a git repo, so the commit is unknown.\n` +
        `  To use the suggestion, run: ${command} config ${join(repo, CONFIG_FILE)} --fix\n`,
    );

    const strict = fakeIo();
    expect(await main(['scan', repo, '--out', join(tmp, 'out'), '--strict'], strict)).toBe(2);
    expect(strict.err()).toContain(`repo: failed. ${join(repo, CONFIG_FILE)}:7:7: platforms.react has an unknown key "pahts". Did you mean "paths"?\n`);
    expect(strict.err()).toContain(`  To use the suggestion, run: ${command} config ${join(repo, CONFIG_FILE)} --fix\n`);
  });

  it('scan prints a shared config hint', async () => {
    await writeFiles(tmp, { 'shared.json': pretty(TYPO), 'a/x.ts': '' });
    const io = fakeIo();
    const cwd = process.cwd();
    process.chdir(tmp);
    try {
      expect(await main(['scan', 'a', '--config', 'shared.json', '--out', 'out'], io)).toBe(0);
    } finally {
      process.chdir(cwd);
    }
    expect(io.out()).toContain(
      'Warning: shared.json:7:7: platforms.react has an unknown key "pahts", which is ignored. Did you mean "paths"?\n' +
        `To use the suggestion, run: ${command} config shared.json --fix\n\n`,
    );
    expect(io.out().match(/To use the suggestion/g)).toHaveLength(1);
  });

  it('init --catalog-only takes --strict, and init refuses it otherwise', async () => {
    await writeFiles(tmp, { [CONFIG_FILE]: pretty(TYPO) });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--catalog-only', '--strict'], io)).toBe(1);
    expect(io.err()).toContain(`${CONFIG_FILE}:7:7: platforms.react has an unknown key "pahts". Did you mean "paths"?`);
    expect(io.err()).toContain(`To use the suggestion, run: ${command} config ${join(tmp, CONFIG_FILE)} --fix`);

    const plain = fakeIo();
    expect(await main(['init', '--dir', tmp, '--strict'], plain)).toBe(1);
    expect(plain.err()).toContain('--strict only applies with --catalog-only');
  });
});

describe('config', () => {
  const TYPOS = {
    platforms: {
      reactt: { packages: ['@failte/ds-react'], pahts: ['apps/web/**'] },
      vue: { packages: ['@failte/ds-vue'], globalComponent: ['FailteButton'], color: 'x' },
    },
  };

  it('reports problems and suggestions without a terminal, and changes nothing', async () => {
    const file = join(tmp, CONFIG_FILE);
    await writeFile(file, pretty(TYPOS));
    const io = fakeIo();
    expect(await main(['config', tmp], io)).toBe(1);
    expect(io.err()).toContain(`${join(tmp, CONFIG_FILE)}:3:5: platforms.reactt needs an "adapter"`);
    expect(io.err()).toContain(`To use the suggestions, run: ${command} config ${join(tmp, CONFIG_FILE)} --fix`);
    expect(await readFile(file, 'utf8')).toBe(pretty(TYPOS));
  });

  it('--fix replaces every key with a suggestion, keeping the rest of the file', async () => {
    const file = join(tmp, CONFIG_FILE);
    const text = pretty(TYPOS).replace('"vue": {', '"vue":   {  ');
    await writeFile(file, text);
    const io = fakeIo();
    expect(await main(['config', file, '--fix'], io)).toBe(0);
    expect(io.out()).toContain(`Replaced 3 keys in ${file}: "reactt" → "react", "pahts" → "paths", "globalComponent" → "globalComponents".`);
    expect(await readFile(file, 'utf8')).toBe(
      text.replace('"reactt"', '"react"').replace('"pahts"', '"paths"').replace('"globalComponent"', '"globalComponents"'),
    );
    expect(io.out()).toContain(`Warning: ${file}:18:7: platforms.vue has an unknown key "color", which is ignored.\n`);
    expect(io.out()).toContain(`${file} can be used, with 1 warning.\n`);
  });

  it('asks for each key in a terminal: keep as typed or replace', async () => {
    const file = join(tmp, CONFIG_FILE);
    await writeFile(file, pretty(TYPOS));
    const io = fakeIo(['y', 'maybe', 'n', '']);
    expect(await main(['config', file], io)).toBe(0);
    expect(io.out()).toContain('Replace "reactt" with "react"? [Y/n] ');
    expect(io.out()).toContain('Answer y to replace it, or n to keep it as typed.');
    const after = await readFile(file, 'utf8');
    expect(after).toContain('"react": {');
    expect(after).toContain('"pahts"');
    expect(after).toContain('"globalComponents"');
    expect(io.out()).not.toContain('--fix');
  });

  it('with --strict, fails while unknown keys are left', async () => {
    const file = join(tmp, CONFIG_FILE);
    await writeFile(file, pretty({ platforms: { react: { packages: ['x'], color: 'x' } } }));
    const io = fakeIo();
    expect(await main(['config', file, '--strict'], io)).toBe(1);
    expect(io.err()).toContain('platforms.react has an unknown key "color".');
    expect(await main(['config', file], fakeIo())).toBe(0);
  });

  it('says when the config is fine, and handles missing files and bad JSON', async () => {
    await writeFile(join(tmp, CONFIG_FILE), pretty(VALID));
    const io = fakeIo();
    expect(await main(['config', tmp], io)).toBe(0);
    expect(io.out()).toBe(`${join(tmp, CONFIG_FILE)} can be used.\n`);

    const missing = fakeIo();
    expect(await main(['config', join(tmp, 'nope.json')], missing)).toBe(1);
    expect(missing.err()).toContain('nope.json: not found.');

    await writeFile(join(tmp, 'bad.json'), '{ "platforms": { } ');
    const bad = fakeIo();
    expect(await main(['config', join(tmp, 'bad.json')], bad)).toBe(1);
    expect(bad.err()).toContain('bad.json:1:20: is not valid JSON.');

    expect(await main(['config', 'a', 'b'], fakeIo())).toBe(1);
  });
});
