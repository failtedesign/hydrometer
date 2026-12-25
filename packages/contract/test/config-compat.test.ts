import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkFolders, incompatibilities } from '../scripts/check-config-compat.mjs';
import { CONTRACT } from '../../cli/test/helpers.js';

// A published config schema never changes in a way that could reject a config it accepted.

type Schema = Record<string, unknown>;
const check = incompatibilities as (before: Schema, after: Schema) => string[];
const CONFIG = JSON.parse(readFileSync(join(CONTRACT, 'schema', 'config.v1.json'), 'utf8')) as Schema;

/** A small config schema, to change one thing at a time. */
const BASE = (): Schema => ({
  type: 'object',
  required: ['platforms'],
  additionalProperties: false,
  properties: {
    platforms: {
      type: 'object',
      minProperties: 1,
      additionalProperties: {
        type: 'object',
        additionalProperties: false,
        properties: {
          adapter: { type: 'string', enum: ['react', 'vue'] },
          packages: { type: 'array', items: { type: 'string' }, minItems: 1 },
          paths: { $ref: '#/definitions/strings' },
        },
      },
    },
    scan: { type: 'object', properties: { ignore: { $ref: '#/definitions/strings' } } },
    ownership: { description: 'Reserved.', 'x-reserved': true },
  },
  definitions: { strings: { type: 'array', items: { type: 'string' } } },
});

/** BASE with `change` applied to a copy. */
const changed = (change: (s: any) => void): Schema => {
  const s = BASE();
  change(s);
  return s;
};

describe('changes that keep every config valid', () => {
  it('finds none for the same schema, or for the config schema compared with itself', () => {
    expect(check(BASE(), BASE())).toEqual([]);
    expect(check(CONFIG, CONFIG)).toEqual([]);
  });

  it('allows a new optional key, a wider type or enum, a lower minimum and a reserved key taking a shape', () => {
    expect(check(BASE(), changed((s) => (s.properties.metrics = { type: 'object' })))).toEqual([]);
    expect(check(BASE(), changed((s) => (s.properties.platforms.additionalProperties.properties.adapter.enum = ['react', 'vue', 'angular'])))).toEqual([]);
    expect(check(BASE(), changed((s) => (s.properties.platforms.additionalProperties.properties.packages.type = ['array', 'string'])))).toEqual([]);
    expect(check(BASE(), changed((s) => (s.properties.platforms.additionalProperties.properties.packages.minItems = 0)))).toEqual([]);
    expect(check(BASE(), changed((s) => (s.properties.ownership = { type: 'object', additionalProperties: false })))).toEqual([]);
  });
});

describe('changes that could reject a config', () => {
  it('names each one, with where it is', () => {
    expect(check(BASE(), changed((s) => delete s.properties.scan))).toEqual(['(the whole config): no longer accepts the key scan']);
    expect(check(BASE(), changed((s) => s.required.push('scan')))).toEqual(['(the whole config): now requires scan']);
    expect(check(BASE(), changed((s) => (s.properties.platforms.additionalProperties.properties.adapter.enum = ['react'])))).toEqual([
      'platforms.<any key>.adapter: no longer accepts "vue"',
    ]);
    expect(check(BASE(), changed((s) => (s.properties.platforms.additionalProperties.properties.packages.minItems = 2)))).toEqual([
      'platforms.<any key>.packages: minItems is now 2',
    ]);
    expect(check(BASE(), changed((s) => (s.properties.scan.additionalProperties = false)))).toEqual(["scan: no longer accepts keys it doesn't list"]);
  });

  it('follows $ref, and asks for a check by hand where it cannot tell', () => {
    expect(check(BASE(), changed((s) => (s.definitions.strings.items = { type: 'string', pattern: '^[a-z]' })))).toEqual([
      'platforms.<any key>.paths[]: has a new pattern, ^[a-z]; check by hand that it accepts everything it did',
      'scan.ignore[]: has a new pattern, ^[a-z]; check by hand that it accepts everything it did',
    ]);
    expect(check(BASE(), changed((s) => (s.properties.scan.oneOf = [{ required: ['ignore'] }])))).toEqual(['scan: has a new or changed oneOf; check by hand']);
    // An allOf whose text is unchanged, but whose $ref leads to a changed definition.
    const withEntry = (min: number) =>
      changed((s) => {
        s.definitions.entry = { anyOf: [{ properties: { packages: { minItems: min } } }] };
        s.properties.platforms.additionalProperties = { allOf: [{ $ref: '#/definitions/entry' }] };
      });
    expect(check(withEntry(1), withEntry(2))).toEqual(['platforms.<any key> (allOf 1) (anyOf 1).packages: minItems is now 2']);
  });

  it('compares each published file with the current one, and skips a version not yet published', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'config-compat-'));
    try {
      await writeFile(join(tmp, 'config.v1.json'), JSON.stringify(BASE()));
      const current = join(tmp, 'current');
      await mkdir(current);
      await writeFile(join(current, 'config.v1.json'), JSON.stringify(changed((s) => s.required.push('scan'))));
      await writeFile(join(current, 'config.v2.json'), JSON.stringify({ type: 'string' }));
      expect(checkFolders(tmp, current)).toEqual(['config.v1.json: (the whole config): now requires scan']);
      // A breaking change made before the public launch is accepted when it's listed.
      expect(checkFolders(tmp, current, ['config.v1.json: (the whole config): now requires scan'])).toEqual([]);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});
