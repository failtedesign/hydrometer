import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScan } from '../src/commands/scan.js';
import { contractSchemas } from '../src/contract/version.js';
import { SchemaSet, describeProblems } from '../src/contract/validate.js';
import { CONTRACT_SCHEMAS, contractValidator, fakeIo, readLines, SAMPLES } from './helpers.js';

// The CLI checks what adapters send with its own validator, as it has no runtime dependencies.
// These tests hold it to Ajv's answers, on real results and on many broken copies of them.

let tmp: string;
const corpus: Record<string, unknown[]> = {};

const FILE = { path: 'src/App.tsx', absolutePath: '/repo/src/App.tsx' };
const MESSAGES: unknown[] = [
  { type: 'hello', name: 'react', version: '1.0.0', contractVersion: '1.4.0', platform: 'react', extensions: ['.tsx'], collect: true },
  { type: 'request', contractVersion: '1.4.0', context: { root: '/repo', entry: 'react', adapter: 'react', platform: 'react', packages: ['@failte/ds-react'], options: { globalComponents: ['FailteButton'] }, catalogNames: ['Button'], customElements: ['failte-badge'] } },
  { type: 'collect', id: 1, file: FILE },
  { type: 'collected', id: 1, facts: [{ registered: 'FailteButton' }, 3, 'x', null] },
  { type: 'facts', facts: [{ file: 'src/main.ts', fact: { registered: 'FailteButton' } }] },
  { type: 'scanFile', id: 2, file: FILE },
  { type: 'scanned', id: 2, instances: [], diagnostics: [{ level: 'warning', message: 'Careful.', file: 'src/App.tsx', line: 3, column: 1 }] },
  { type: 'resolve', id: 1, call: 'import', fromFile: 'src/App.tsx', specifier: './ui' },
  { type: 'resolve', id: 2, call: 'export', file: 'src/ui/index.ts', name: 'FailteCard' },
  { type: 'resolved', id: 1, result: { kind: 'file', file: 'src/ui/index.ts' } },
  { type: 'resolved', id: 2, result: { kind: 'package', package: '@failte/ds-react', subpath: '', name: 'Card', via: ['src/ui/index.ts'] } },
  { type: 'resolved', id: 3, result: null },
  { type: 'error', id: 2, message: "Can't read this file." },
  { type: 'error', message: 'Out of memory.' },
  { type: 'done' },
];

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'validate-test-'));
  const out = join(tmp, 'out');
  await runScan([SAMPLES, '--out', out], fakeIo());
  const dir = join(out, 'samples');
  const lines = await readLines(join(dir, 'instances.jsonl'));
  const instances = lines.map(({ repo: _repo, commit: _commit, ...instance }) => instance);
  const diagnostics = await readLines(join(dir, 'diagnostics.jsonl'));
  corpus['instance.json'] = instances;
  corpus['instances-line.json'] = lines;
  corpus['diagnostic.json'] = diagnostics;
  corpus['snapshot.json'] = [JSON.parse(await readFile(join(dir, 'snapshot.json'), 'utf8'))];
  corpus['summary.json'] = [JSON.parse(await readFile(join(out, 'summary.json'), 'utf8'))];
  corpus['message.json'] = [...MESSAGES, { type: 'scanned', id: 4, instances: instances.slice(0, 20), diagnostics }];
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

/** Broken copies of a value: each property removed, emptied, or of the wrong type, and an unknown property added, at every depth. */
function mutations(value: unknown, depth = 0): unknown[] {
  if (depth > 3 || typeof value !== 'object' || value === null) return [];
  const results: unknown[] = [];
  if (Array.isArray(value)) {
    value.slice(0, 3).forEach((item, i) => {
      for (const changed of mutations(item, depth + 1)) results.push(value.map((v, j) => (j === i ? changed : v)));
    });
    results.push([...value, value[0]], []);
    return results;
  }
  const record = value as Record<string, unknown>;
  results.push({ ...record, unknownField: 1 });
  for (const key of Object.keys(record)) {
    const { [key]: _removed, ...rest } = record;
    results.push(rest);
    for (const wrong of [null, 0, -1, 1.5, '', 'x', true, [], {}]) results.push({ ...record, [key]: wrong });
    for (const changed of mutations(record[key], depth + 1)) results.push({ ...record, [key]: changed });
  }
  return results;
}

describe('the CLI\'s validator', () => {
  const schemas = new SchemaSet(Object.fromEntries(Object.entries(CONTRACT_SCHEMAS).map(([name, schema]) => [name, schema as Record<string, unknown>])));

  it.each(['instance.json', 'instances-line.json', 'diagnostic.json', 'message.json', 'snapshot.json', 'summary.json'])(
    'agrees with Ajv on %s, for real values and broken copies of them',
    (name) => {
      const validate = contractValidator(name);
      const values = corpus[name]!;
      expect(values.length).toBeGreaterThan(0);
      let checked = 0;
      const disagreements: string[] = [];
      // Every real value, and the broken copies of the first few, which is plenty to cover each keyword.
      for (const [i, value] of values.entries()) {
        for (const candidate of [value, ...(i < 6 ? mutations(value) : [])]) {
          checked++;
          const ours = schemas.validate(name, candidate);
          const theirs = validate(candidate);
          if ((ours.length === 0) !== theirs) {
            disagreements.push(`${JSON.stringify(candidate).slice(0, 300)}\n  ours: ${describeProblems(ours) || 'valid'}\n  Ajv: ${JSON.stringify(validate.errors)}`);
          }
        }
      }
      expect(disagreements.slice(0, 5)).toEqual([]);
      expect(checked).toBeGreaterThan(values.length);
    },
    60_000,
  );

  it('is given the contract\'s own schemas, bundled with the CLI', () => {
    const vendored = fileURLToPath(new URL('../vendor/contract/v1/', import.meta.url));
    expect(readdirSync(vendored).sort()).toEqual(Object.keys(CONTRACT_SCHEMAS).sort());
    for (const [name, schema] of Object.entries(CONTRACT_SCHEMAS)) expect(JSON.parse(readFileSync(join(vendored, name), 'utf8')), name).toEqual(schema);
    expect(contractSchemas().validate('message.json', { type: 'done' })).toEqual([]);
  });

  it('says where a value is wrong, and how', () => {
    const problems = schemas.validate('instance.json', { ...(corpus['instance.json']![0] as object), line: 0, source: 'elsewhere', extra: 1 });
    expect(describeProblems(problems)).toBe('/source must be one of "ds", "local", "third-party", "unresolved"; /line must be at least 1; /extra is not allowed');
  });

  it('accepts unknown properties only when asked to, and still checks the known ones', () => {
    const instance = { ...(corpus['instance.json']![0] as object), confidence: 0.9 };
    expect(schemas.validate('instance.json', instance)).not.toEqual([]);
    expect(schemas.validate('instance.json', instance, { allowUnknownProperties: true })).toEqual([]);
    expect(describeProblems(schemas.validate('instance.json', { ...instance, line: 0 }, { allowUnknownProperties: true }))).toBe('/line must be at least 1');
  });

  it('refuses a schema with a keyword it doesn\'t check, rather than ignoring it', () => {
    expect(() => new SchemaSet({ 'x.json': { type: 'object', propertyNames: { pattern: '^a' } } })).toThrow('x.json: the keyword propertyNames isn\'t supported');
  });
});
