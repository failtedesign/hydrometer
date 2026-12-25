import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Adapter, FileResult, JsonValue } from 'ds-scanner-contract';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadCatalogNames } from '../src/catalog/load.js';
import { entryAdapter, loadConfig, type ScanConfig } from '../src/config/config.js';
import { CONFIG_FILE } from '../src/constants.js';
import { openProcessAdapter } from '../src/contract/process-adapter.js';
import { BUILT_IN_ADAPTERS, entryInput, webComponentTags } from '../src/scan/count.js';
import { DEFAULT_IGNORE, assignFiles, listFiles, type AssignedFile } from '../src/scan/files.js';
import { RepoResolver } from '../src/scan/resolver.js';
import { runAdapter } from '../src/scan/run-adapter.js';
import type { CatalogNames } from '../src/catalog/load.js';
import { PLATFORMS, type Platform } from '../src/platforms.js';
import { SAMPLES } from './helpers.js';

// The conformance suite: each built-in adapter must give the same events in process and as
// a separate process served by `adapter-host`, file by file, and the same events whatever order its
// files come in. A difference names the adapter, the file and the first event that differs.

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

/** What one run gave, by file: the facts from `collect`, and the instances and diagnostics from `scanFile`. */
interface Run {
  facts: Map<string, readonly JsonValue[]>;
  results: Map<string, FileResult>;
  /** What `runAdapter` returns: every file's results, sorted. */
  total: FileResult;
}

interface Sample {
  config: ScanConfig;
  files: AssignedFile[];
  allFiles: string[];
  catalogNames: CatalogNames;
  customElements: string[];
}

let sample: Sample;

beforeAll(async () => {
  const { config } = await loadConfig(join(SAMPLES, CONFIG_FILE), `samples/${CONFIG_FILE}`);
  const listed = await listFiles(SAMPLES, { ignore: [...DEFAULT_IGNORE, ...(config.scan?.ignore ?? [])] });
  const { names } = loadCatalogNames(SAMPLES, 'samples');
  sample = {
    config,
    files: assignFiles(listed.files, config),
    allFiles: listed.files,
    catalogNames: names,
    customElements: webComponentTags(SAMPLES, config, names, new Map()),
  };
});

/** The samples' config entry for a platform. */
function entryFor(platform: Platform): [string, ScanConfig['platforms'][string]] {
  const found = Object.entries(sample.config.platforms).find(([entry, settings]) => entryAdapter(entry, settings) === platform);
  if (!found) throw new Error(`samples/${CONFIG_FILE} has no ${platform} entry.`);
  return found;
}

/** Runs an adapter over its entry's files in samples/, as a scan does, recording each call's result. */
async function record(platform: Platform, adapter: Adapter, order: 'forward' | 'reverse'): Promise<Run> {
  const [entry, settings] = entryFor(platform);
  // A fresh resolver for each run, so nothing one run learned can help another.
  const resolver = new RepoResolver(SAMPLES, sample.allFiles);
  const input = entryInput(SAMPLES, entry, settings, adapter, platform, sample.files, sample.catalogNames, sample.customElements, resolver);
  const files = order === 'forward' ? input.files : [...input.files].reverse();
  const run: Run = { facts: new Map(), results: new Map(), total: { instances: [], diagnostics: [] } };
  run.total = await runAdapter(adapter, files, input.context, input.resolver, {
    collected: (file, facts) => run.facts.set(file, structuredClone(facts)),
    scanned: (file, result) => run.results.set(file, structuredClone(result)),
  });
  return run;
}

/** The same run, with the adapter served by `adapter-host` in its own process. */
async function recordOutOfProcess(platform: Platform): Promise<Run> {
  const opened = await openProcessAdapter({ command: [process.execPath, CLI, 'adapter-host', platform], cwd: SAMPLES, label: platform });
  try {
    return await record(platform, opened.adapter, 'forward');
  } finally {
    await opened.close();
  }
}

/**
 * The first difference between two runs, as a sentence naming the adapter, the file and the event,
 * or undefined when they are the same. JSON is compared, as the protocol carries it.
 */
export function firstDifference(platform: string, expected: Run, actual: Run, how: string): string | undefined {
  const json = (value: unknown) => JSON.stringify(value);
  const files = [...new Set([...expected.results.keys(), ...actual.results.keys(), ...expected.facts.keys(), ...actual.facts.keys()])].sort();
  for (const file of files) {
    const facts: [unknown, unknown] = [expected.facts.get(file), actual.facts.get(file)];
    if (json(facts[0]) !== json(facts[1])) {
      return `The ${platform} adapter ${how} gave different facts from collect for ${file}:\n  expected ${json(facts[0])}\n  got      ${json(facts[1])}`;
    }
    const a = expected.results.get(file);
    const b = actual.results.get(file);
    if (!a || !b) return `The ${platform} adapter ${how} ${a ? 'never scanned' : 'scanned an extra file,'} ${file}.`;
    for (const kind of ['instances', 'diagnostics'] as const) {
      const length = Math.max(a[kind].length, b[kind].length);
      for (let i = 0; i < length; i++) {
        if (json(a[kind][i]) !== json(b[kind][i])) {
          const event = kind === 'instances' ? 'instance' : 'diagnostic';
          return `The ${platform} adapter ${how} gave a different ${event} ${i + 1} of ${a[kind].length} for ${file}:\n  expected ${json(a[kind][i]) ?? '(none)'}\n  got      ${json(b[kind][i]) ?? '(none)'}`;
        }
      }
    }
  }
  if (json(expected.total) !== json(actual.total)) return `The ${platform} adapter ${how} gave the same results file by file, but not in total.`;
  return undefined;
}

/** Fails with the difference itself, so it reads as written. */
function same(difference: string | undefined): void {
  if (difference) throw new Error(difference);
}

describe.each(PLATFORMS.filter((p) => BUILT_IN_ADAPTERS[p]))('the %s adapter', (platform) => {
  const adapter = BUILT_IN_ADAPTERS[platform]!;
  let inProcess: Run;

  beforeAll(async () => {
    inProcess = await record(platform, adapter, 'forward');
  });

  it('has files in samples/ to check, with instances in them', () => {
    expect(inProcess.results.size).toBeGreaterThan(0);
    expect([...inProcess.results.values()].some((r) => r.instances.length > 0)).toBe(true);
  });

  it('gives the same facts, instances and diagnostics as a separate process, file by file', async () => {
    same(firstDifference(platform, inProcess, await recordOutOfProcess(platform), 'in a separate process'));
  }, 30_000);

  it('gives the same results when its files come in reverse order', async () => {
    same(firstDifference(platform, inProcess, await record(platform, adapter, 'reverse'), 'with its files in reverse order'));
  });
});

describe('a difference', () => {
  const run = (instances: unknown[], facts: JsonValue[] = []): Run => ({
    facts: new Map([['src/App.tsx', facts]]),
    results: new Map([['src/App.tsx', { instances: instances as FileResult['instances'], diagnostics: [] }]]),
    total: { instances: instances as FileResult['instances'], diagnostics: [] },
  });

  it('names the adapter, the file and the first event that differs', () => {
    expect(firstDifference('react', run([{ component: 'Button' }, { component: 'Card' }]), run([{ component: 'Button' }, { component: 'Badge' }]), 'in a separate process')).toBe(
      'The react adapter in a separate process gave a different instance 2 of 2 for src/App.tsx:\n  expected {"component":"Card"}\n  got      {"component":"Badge"}',
    );
  });

  it('names a missing event', () => {
    expect(firstDifference('vue', run([{ component: 'Button' }]), run([]), 'with its files in reverse order')).toBe(
      'The vue adapter with its files in reverse order gave a different instance 1 of 1 for src/App.tsx:\n  expected {"component":"Button"}\n  got      (none)',
    );
  });

  it('names different facts', () => {
    expect(firstDifference('vue', run([], ['a']), run([], ['b']), 'in a separate process')).toBe(
      'The vue adapter in a separate process gave different facts from collect for src/App.tsx:\n  expected ["a"]\n  got      ["b"]',
    );
  });

  it('is undefined for the same runs', () => {
    expect(firstDifference('vue', run([{ component: 'Button' }], ['a']), run([{ component: 'Button' }], ['a']), 'in a separate process')).toBeUndefined();
  });
});
