#!/usr/bin/env node
// A test adapter that speaks the out-of-process protocol by hand, without the CLI's host, the way an
// adapter in another language would. Its first argument picks how it behaves:
//   good          one Button per file, after asking the resolver where './x' leads
//   version=<v>   says it was written for contract <v>
//   newer-minor   says 1.99.0, and adds a field the core doesn't know to each instance
//   invalid       sends one instance with line 0 and one diagnostic without a message, beside a good instance
//   crash         writes to stderr and exits with code 3 on the first scanFile
//   hang          never answers scanFile
//   noise         writes a log line to stdout
//   throw         answers scanFile with an error
//   bad-hello     says hello without its extensions
// The last argument is the adapter name the core adds, which it ignores.
import { createInterface } from 'node:readline';

const mode = process.argv[2] ?? 'good';
const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const version = mode.startsWith('version=') ? mode.slice('version='.length) : mode === 'newer-minor' ? '1.99.0' : '1.4.0';

const hello = { type: 'hello', name: 'test', version: '0.1.0', contractVersion: version, platform: 'react', extensions: ['.tsx'], collect: true };
if (mode === 'newer-minor') hello.languages = ['tsx'];
if (mode === 'bad-hello') delete hello.extensions;
send(hello);

let context;
let resolveId = 1;
const waiting = new Map();

createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'request') context = m.context;
  else if (m.type === 'collect') send({ type: 'collected', id: m.id, facts: [{ seen: m.file.path }] });
  else if (m.type === 'facts') {
    // Nothing to keep: the test checks the core sent them.
    process.stderr.write(`facts ${m.facts.length}\n`);
  } else if (m.type === 'resolved') waiting.get(m.id)?.(m.result);
  else if (m.type === 'scanFile') scan(m);
  else if (m.type === 'done') process.exit(0);
});

function instance(file, extra = {}) {
  return { component: 'Button', entry: context.entry, adapter: context.adapter, platform: 'react', source: 'ds', file, line: 1, column: 1, syntax: 'jsx', props: {}, ...extra };
}

async function scan(m) {
  const file = m.file.path;
  if (mode === 'crash') {
    process.stderr.write('Something broke inside the test adapter.\n');
    process.exit(3);
  }
  if (mode === 'hang') return;
  if (mode === 'noise') process.stdout.write('scanning a file\n');
  if (mode === 'throw') return send({ type: 'error', id: m.id, message: 'The test adapter can\'t read this file.' });
  const id = resolveId++;
  const result = await new Promise((resolve) => {
    waiting.set(id, resolve);
    send({ type: 'resolve', id, call: 'import', fromFile: file, specifier: './x' });
  });
  const instances = [instance(file, { props: { resolved: result === null ? null : result.kind } })];
  const diagnostics = [];
  if (mode === 'newer-minor') instances[0].confidence = 0.9;
  if (mode === 'invalid') {
    instances.push(instance(file, { line: 0 }));
    diagnostics.push({ level: 'warning', file });
  }
  send({ type: 'scanned', id: m.id, instances, diagnostics });
}
