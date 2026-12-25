import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js';
import { runScan } from '../src/commands/scan.js';
import { CONFIG_FILE } from '../src/constants.js';
import type { Io } from '../src/io.js';

export const SAMPLES = join(dirname(fileURLToPath(import.meta.url)), '../../../samples');
export const CONTRACT = join(dirname(fileURLToPath(import.meta.url)), '../../contract');
export const ALL_DS = ['@failte/ds-react', '@failte/ds-native', '@failte/ds-vue', '@failte/ds-angular', '@failte/ds-wc'];

/** Streams for a command. With `answers`, it is interactive and stdin gives one answer per line. */
export function fakeIo(answers?: string[]): Io & { out: () => string; err: () => string } {
  let out = '';
  let err = '';
  const sink = (append: (s: string) => void) =>
    new Writable({
      write(chunk, _encoding, done) {
        append(String(chunk));
        done();
      },
    });
  return {
    stdin: Readable.from(answers ? answers.map((a) => `${a}\n`) : []),
    stdout: sink((s) => (out += s)),
    stderr: sink((s) => (err += s)),
    interactive: answers !== undefined,
    out: () => out,
    err: () => err,
  };
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value));
}

/** Writes files under root: a string or bytes are written as they are, anything else as JSON. */
export async function writeFiles(root: string, files: Record<string, unknown>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, typeof content === 'string' || content instanceof Uint8Array ? content : JSON.stringify(content));
  }
}

/** The contract's schemas by file name, such as `instance.json`. */
export const CONTRACT_SCHEMAS: Record<string, { $id: string } & Record<string, unknown>> = Object.fromEntries(
  readdirSync(join(CONTRACT, 'schema/v1'))
    .filter((name) => name.endsWith('.json'))
    .map((name) => [name, JSON.parse(readFileSync(join(CONTRACT, 'schema/v1', name), 'utf8'))]),
);

let ajv: Ajv2020 | undefined;

/** A validator for one of the contract's schemas, with the others loaded so references between them resolve. */
export function contractValidator(name: string): ValidateFunction {
  if (!ajv) {
    ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
    for (const schema of Object.values(CONTRACT_SCHEMAS)) ajv.addSchema(schema);
    for (const schema of Object.values(extraSchemas)) ajv.addSchema(schema);
  }
  const schema = resultSchemas[name] ?? CONTRACT_SCHEMAS[name];
  if (!schema) throw new Error(`No contract schema ${name}`);
  return ajv.getSchema(schema.$id)!;
}

let extraSchemas: Record<string, { $id: string }> = {};
let resultSchemas: Record<string, { $id: string }> = {};

/**
 * Checks results against the schemas in `dir` instead of the contract's, for the files it has: an
 * extension's tests use this, since an extension adds fields the contract's results schemas don't allow.
 */
export function useResultSchemas(dir: string): void {
  extraSchemas = Object.fromEntries(
    readdirSync(dir)
      .filter((name) => name.endsWith('.json'))
      .map((name) => [name, JSON.parse(readFileSync(join(dir, name), 'utf8'))]),
  );
  resultSchemas = extraSchemas;
  ajv = undefined;
}

/** The results files each schema checks, by file name. */
const RESULT_SCHEMAS: Record<string, string> = {
  'instances.jsonl': 'instances-line.json',
  'values.jsonl': 'values-line.json',
  'diagnostics.jsonl': 'diagnostic.json',
  'snapshot.json': 'snapshot.json',
  'summary.json': 'summary.json',
};

/**
 * Checks every snapshot.json, summary.json, instances.jsonl and diagnostics.jsonl under root against the contract's schemas,
 * and throws with each bad line. Test files that scan call it before removing their temp folder,
 * so every results folder a test writes is checked.
 */
export async function checkResults(root: string): Promise<void> {
  const problems: string[] = [];
  const visit = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        // samples/expected holds hand-written expected results, not a scan's.
        if (entry.name !== 'node_modules' && entry.name !== '.git' && entry.name !== 'expected') await visit(path);
        continue;
      }
      const schema = RESULT_SCHEMAS[entry.name];
      if (!schema) continue;
      const validate = contractValidator(schema);
      const text = await readFile(path, 'utf8');
      // A .json file is one document; a .jsonl file has one per line.
      const lines = entry.name.endsWith('.jsonl') ? text.split('\n').filter(Boolean) : [text];
      lines.forEach((line, index) => {
        if (!validate(JSON.parse(line))) {
          problems.push(`${relative(root, path)}:${index + 1}: ${JSON.stringify(validate.errors)}`);
        }
      });
    }
  };
  await visit(root);
  if (problems.length) throw new Error(`Results that don't match the contract:\n${problems.join('\n')}`);
}

/** A line of instances.jsonl, as the tests read it. */
export type Line = Record<string, unknown> & { component: string | null; file: string; line: number; column: number };

export async function readLines(path: string): Promise<Record<string, unknown>[]> {
  return (await readFile(path, 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Scans a repo made of `files` in `tmp`/repo, with `config` unless the files include one, and reads its results. */
export async function scanFiles(tmp: string, files: Record<string, unknown>, config: unknown) {
  const root = join(tmp, 'repo');
  await writeFiles(root, { [CONFIG_FILE]: config, ...files });
  const out = join(tmp, 'out');
  const io = fakeIo();
  const code = await runScan([root, '--out', out], io);
  const dir = join(out, 'repo');
  return {
    code,
    out: io.out(),
    instances: (await readLines(join(dir, 'instances.jsonl'))) as Line[],
    diagnostics: await readLines(join(dir, 'diagnostics.jsonl')),
    repo: JSON.parse(await readFile(join(dir, 'snapshot.json'), 'utf8')),
  };
}

/** Each instance as `component source`, with alias, parent, via and filePlatform when set. */
export function summary(instances: Line[]): string[] {
  return instances.map((i) =>
    [
      i.component ?? '(unresolved)',
      i.source,
      i.alias ? `alias=${i.alias}` : '',
      i.parent ? `parent=${i.parent}` : '',
      i.via ? `via=${(i.via as string[]).join(',')}` : '',
      i.filePlatform ? `filePlatform=${i.filePlatform}` : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
}
