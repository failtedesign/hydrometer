import type { Diagnostic, Instance } from 'ds-scanner-contract';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIAGNOSTICS_FILE, INSTANCES_FILE, SNAPSHOT_FILE, SUMMARY_FILE, type Snapshot, type SummaryFile } from '../commands/scan.js';
import { UsageError } from '../errors.js';
import type { StyleValue } from '../tokens/measure.js';
import { VALUES_FILE } from '../tokens/repo.js';
import { shownPath } from '../shown-path.js';

/** A line of instances.jsonl. */
export type InstanceLine = Instance & { repo: string; commit: string | null };

/** A line of values.jsonl. */
export type ValueLine = StyleValue & { repo: string; commit: string | null };

export interface RepoData {
  snapshot: Snapshot;
  instances: InstanceLine[];
  diagnostics: Diagnostic[];
  /** The hardcoded and unresolved style values; empty when token coverage wasn't measured. */
  values: ValueLine[];
}

/** The results of the last scan in a results folder. */
export interface Results {
  summary: SummaryFile;
  /** The repos of that scan, by name. */
  repos: RepoData[];
}

/** The major version of the results formats this scanner reads. */
const READS_MAJOR = '1';

/**
 * Reads the last scan in a results folder: `summary.json`, and the repos whose snapshot has the
 * same `scannedAt`. Older repo folders left in the folder are skipped. `shown` is how the folder is
 * written in messages.
 */
export function loadResults(dir: string, shown: string): Results {
  const summaryPath = join(dir, SUMMARY_FILE);
  if (!existsSync(dir)) throw new UsageError(`${shown} doesn't exist. Pass the folder scan wrote its results to.`);
  if (!existsSync(summaryPath)) {
    throw new UsageError(`${shown} has no ${SUMMARY_FILE}, so it doesn't hold a scan's results. Run scan with --out ${shown} first.`);
  }
  const summary = readJson<SummaryFile>(summaryPath, shownPath(shown, [SUMMARY_FILE]));
  const repos: RepoData[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const path = join(dir, entry.name, SNAPSHOT_FILE);
    if (!entry.isDirectory() || !existsSync(path)) continue;
    const snapshot = readJson<Snapshot>(path, shownPath(shown, [entry.name, SNAPSHOT_FILE]));
    if (snapshot.scannedAt !== summary.scannedAt) continue;
    repos.push({
      snapshot,
      instances: readLines<InstanceLine>(join(dir, entry.name, INSTANCES_FILE)),
      diagnostics: readLines<Diagnostic>(join(dir, entry.name, DIAGNOSTICS_FILE)),
      values: readLines<ValueLine>(join(dir, entry.name, VALUES_FILE)),
    });
  }
  return { summary, repos };
}

function readJson<T extends { schemaVersion?: unknown }>(path: string, shown: string): T {
  let value: T;
  try {
    value = JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (error) {
    throw new UsageError(`${shown} isn't valid JSON (${(error as Error).message}). Scan again to write it.`);
  }
  const version = typeof value?.schemaVersion === 'string' ? value.schemaVersion : undefined;
  if (!version) throw new UsageError(`${shown} has no schemaVersion, so an older scanner wrote it. Scan again to write it.`);
  if (version.split('.')[0] !== READS_MAJOR) {
    throw new UsageError(`${shown} has schemaVersion "${version}", which this version of the scanner can't read. Upgrade the scanner, or scan again with this one.`);
  }
  return value;
}

function readLines<T>(path: string): T[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}
