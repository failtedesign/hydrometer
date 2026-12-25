import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import type { Adapter, AdapterFile, CollectedFact, EntryContext, Instance, Resolver } from 'ds-scanner-contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runAdapter } from '../src/scan/run-adapter.js';
import { contractValidator, writeFiles } from './helpers.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'run-adapter-test-'));
  await writeFiles(tmp, FILES);
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

// A small repo: a global registration in main.ts, a barrel, and a local component.
const FILES = {
  'src/main.ts': "register('FailteButton');\n",
  'src/App.tsx': [
    "import { FailteCard } from './ui';",
    "import { Local } from './Local';",
    'export const App = () => (',
    '  <>',
    '    <FailteButton />',
    '    <FailteCard />',
    '    <Local />',
    '    <Mystery />',
    '  </>',
    ');',
    '',
  ].join('\n'),
  'src/ui/index.ts': "export { Card as FailteCard } from '@failte/ds-react';\n",
  'src/Local.tsx': "import { Card } from '@failte/ds-react';\nexport const Local = () => <Card />;\n",
};

const CONTEXT: EntryContext = {
  root: '',
  entry: 'web',
  adapter: 'test',
  platform: 'react',
  packages: ['@failte/ds-react'],
  options: {},
};

/** The core's answers for the repo above, as a real resolver would give them. */
const RESOLVER: Resolver = {
  async resolveImport(fromFile, specifier) {
    if (!specifier.startsWith('.')) return { kind: 'package', package: specifier, subpath: '' };
    const base = posix.join(posix.dirname(fromFile), specifier);
    const file = [`${base}.tsx`, `${base}.ts`, `${base}/index.ts`].find((f) => f in FILES);
    return file ? { kind: 'file', file } : undefined;
  },
  async resolveExport(file, name) {
    if (file === 'src/ui/index.ts' && name === 'FailteCard') {
      return { kind: 'package', package: '@failte/ds-react', subpath: '', name: 'Card', via: ['src/ui/index.ts'] };
    }
    if (file === 'src/Local.tsx' && name === 'Local') return { kind: 'file', file, name, via: [] };
    return undefined;
  },
};

/**
 * A test adapter, with regular expressions in place of a parser. `collect` finds global
 * registrations; `scanFile` finds capitalized tags and resolves each one.
 */
function testAdapter(seen: CollectedFact[][] = []): Adapter {
  return {
    name: 'test',
    contractVersion: '1.0.0',
    extensions: ['.ts', '.tsx'],
    collect(file) {
      const text = readFileSync(file.absolutePath, 'utf8');
      return [...text.matchAll(/register\('(\w+)'\)/g)].map((m) => ({ global: m[1]! }));
    },
    async scanFile(file, context) {
      seen.push([...context.facts]);
      const text = readFileSync(file.absolutePath, 'utf8');
      const imports = new Map<string, string>();
      for (const m of text.matchAll(/import \{ (\w+) \} from '([^']+)'/g)) imports.set(m[1]!, m[2]!);
      const globals = new Set(context.facts.map((f) => (f.fact as { global: string }).global));
      const instances: Instance[] = [];
      for (const [index, line] of text.split('\n').entries()) {
        for (const m of line.matchAll(/<([A-Z]\w*)/g)) {
          const base = { entry: context.entry, adapter: context.adapter, platform: context.platform, file: file.path, line: index + 1, column: m.index + 1, syntax: 'jsx' as const, props: {} };
          const name = m[1]!;
          const specifier = imports.get(name);
          if (specifier) {
            const target = await context.resolver.resolveImport(file.path, specifier);
            if (target?.kind === 'package') {
              instances.push({ ...base, component: name, source: context.packages.includes(target.package) ? 'ds' : 'third-party' });
              continue;
            }
            const found = target && (await context.resolver.resolveExport(target.file, name));
            if (found?.kind === 'package') {
              instances.push({ ...base, component: found.name, source: 'ds', alias: name, via: found.via });
              continue;
            }
            if (found) {
              instances.push({ ...base, component: found.name, source: 'local' });
              continue;
            }
          }
          if (globals.has(name)) instances.push({ ...base, component: name, source: 'ds', registered: 'global' });
          else instances.push({ ...base, component: null, source: 'unresolved' });
        }
      }
      return { instances, diagnostics: [] };
    },
  };
}

function files(): AdapterFile[] {
  return Object.keys(FILES).map((path) => ({ path, absolutePath: join(tmp, path) }));
}

/** Every order of a list. */
function orders<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));
}

describe('running an adapter', () => {
  it('finds instances with facts from other files and answers from the resolver', async () => {
    const { instances } = await runAdapter(testAdapter(), files(), { ...CONTEXT, root: tmp }, RESOLVER);
    expect(instances.map((i) => [i.file, i.line, i.source, i.component, i.alias ?? i.registered ?? i.via])).toEqual([
      ['src/App.tsx', 5, 'ds', 'FailteButton', 'global'],
      ['src/App.tsx', 6, 'ds', 'Card', 'FailteCard'],
      ['src/App.tsx', 7, 'local', 'Local', undefined],
      ['src/App.tsx', 8, 'unresolved', null, undefined],
      ['src/Local.tsx', 2, 'ds', 'Card', undefined],
    ]);
    expect(instances[1]!.via).toEqual(['src/ui/index.ts']);
  });

  it('gives the same results for files in any order', async () => {
    const all = orders(files());
    expect(all).toHaveLength(24);
    const first = await runAdapter(testAdapter(), all[0]!, { ...CONTEXT, root: tmp }, RESOLVER);
    for (const order of all.slice(1)) {
      expect(await runAdapter(testAdapter(), order, { ...CONTEXT, root: tmp }, RESOLVER)).toEqual(first);
    }
  });

  it('gives every file the same facts, sorted by file, whatever the order', async () => {
    const seen: CollectedFact[][] = [];
    const twoFacts = { ...FILES, 'src/a.ts': "register('Alpha');\n" };
    await writeFiles(tmp, twoFacts);
    const list = Object.keys(twoFacts).map((path) => ({ path, absolutePath: join(tmp, path) }));
    await runAdapter(testAdapter(seen), [...list].reverse(), { ...CONTEXT, root: tmp }, RESOLVER);
    await runAdapter(testAdapter(seen), list, { ...CONTEXT, root: tmp }, RESOLVER);
    const expected = [
      { file: 'src/a.ts', fact: { global: 'Alpha' } },
      { file: 'src/main.ts', fact: { global: 'FailteButton' } },
    ];
    for (const facts of seen) expect(facts).toEqual(expected);
  });

  it('runs an adapter without a collect pass', async () => {
    const { collect: _, ...adapter } = testAdapter();
    const { instances } = await runAdapter(adapter, files(), { ...CONTEXT, root: tmp }, RESOLVER);
    // Without the facts, the globally registered button can't be resolved.
    expect(instances.find((i) => i.line === 5 && i.file === 'src/App.tsx')?.source).toBe('unresolved');
  });

  it('gives instances that match the contract', async () => {
    const { instances } = await runAdapter(testAdapter(), files(), { ...CONTEXT, root: tmp }, RESOLVER);
    const validate = contractValidator('instance.json');
    for (const instance of instances) expect(validate(instance), JSON.stringify(validate.errors)).toBe(true);
  });
});
