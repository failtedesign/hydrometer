import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { command } from '../brand.js';
import { UsageError } from '../errors.js';
import type { Io } from '../io.js';
import type { FlagValues } from '../extension/contract.js';
import { currentExtension, extensionFlagHelp, readExtensionFlag } from '../extension/load.js';
import { when } from '../report/html.js';
import { loadResults } from '../report/load.js';
import { renderRepoReport, renderScanReport, type Siblings } from '../report/render.js';
import { REPORTS_DIR, type Snapshot } from './scan.js';
import { shownPath } from '../shown-path.js';

export function reportHelp(): string {
  return `Usage: ${command} report <results-folder> [options]

Writes HTML reports of the last scan in a results folder: one for the scan, and one for
each repo, into <results-folder>/${REPORTS_DIR}/. Reports are never overwritten.

Options:
${extensionFlagHelp('report', 16)}  --force         Write new reports for a scan that already has them, named ...-2.html.
  -h, --help      Show this help.

Exit codes: 0 when the reports were written or already exist, 1 for a usage error.
`;
}

export interface ReportOptions {
  dir?: string;
  force: boolean;
  help: boolean;
  /** The values of an extension's flags. */
  extension: FlagValues;
}

export function parseReportArgs(args: string[]): ReportOptions {
  const options: ReportOptions = { force: false, help: false, extension: {} };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--force') options.force = true;
    else if (arg.startsWith('-')) {
      const next = readExtensionFlag('report', args, i, options.extension, reportHelp());
      if (next === undefined) throw new UsageError(`Unknown option for report: ${arg}\n\n${reportHelp()}`);
      i = next;
    }
    else if (options.dir !== undefined) throw new UsageError(`report reads one results folder at a time.\n\n${reportHelp()}`);
    else options.dir = arg;
  }
  return options;
}

/** What report needs from the outside world. Tests replace the clock. */
export interface ReportDeps {
  now: () => Date;
}

/** `2026-12-15T213454Z` from a scan's ISO time: sortable, and safe in a file name. */
export function stamp(iso: string): string {
  return `${iso.slice(0, 10)}T${iso.slice(11, 19).replace(/:/g, '')}Z`;
}

export async function runReport(args: string[], io: Io, deps: ReportDeps = { now: () => new Date() }): Promise<number> {
  const options = parseReportArgs(args);
  if (options.help) {
    io.stdout.write(reportHelp());
    return 0;
  }
  if (options.dir === undefined) throw new UsageError(`Name the results folder scan wrote, such as scan-results.\n\n${reportHelp()}`);
  const dir = resolve(options.dir);
  const reportsDir = join(dir, REPORTS_DIR);
  const fromCwd = relative(process.cwd(), reportsDir);
  const shown = fromCwd === '' ? '.' : fromCwd.startsWith('..') ? reportsDir : fromCwd;
  // An extension starts first, so a problem with its flags or files stops the run before anything is read or written.
  const extension = currentExtension()?.report;
  const run = extension ? await extension.begin({ flags: options.extension, reportsDir, shown }) : {};
  const results = loadResults(dir, options.dir);

  // Reports are never overwritten: a scan already reported is reported again only with --force, under new names.
  const base = stamp(results.summary.scannedAt);
  const names = (prefix: string) => ({ scan: `${prefix}.html`, repo: (name: string) => `${prefix}-${name}.html` });
  let next = names(base);
  const scanTime = when(results.summary.scannedAt);
  if (existsSync(join(reportsDir, next.scan))) {
    if (!options.force) {
      const existing = [next.scan, ...results.repos.map((r) => next.repo(r.snapshot.name))].filter((f) => existsSync(join(reportsDir, f)));
      io.stdout.write(`The scan of ${scanTime} already has reports, so nothing was written:\n${existing.map((f) => `  ${shownPath(shown, [f])}\n`).join('')}Pass --force to write new ones beside them.\n`);
      return 0;
    }
    let n = 2;
    while (existsSync(join(reportsDir, names(`${base}-${n}`).scan))) n++;
    next = names(`${base}-${n}`);
  }

  const siblings: Siblings = { scan: next.scan, repos: Object.fromEntries(results.repos.map((r) => [r.snapshot.name, next.repo(r.snapshot.name)])) };
  const files: { file: string; html: string; repo?: Snapshot }[] = [];
  const writtenAt = deps.now().toISOString();
  files.push({ file: next.scan, html: renderScanReport(results, siblings, run) });
  for (const repo of results.repos) {
    files.push({ file: next.repo(repo.snapshot.name), html: renderRepoReport(repo, siblings, run), repo: repo.snapshot });
  }

  await mkdir(reportsDir, { recursive: true });
  for (const { file, html } of files) await writeFile(join(reportsDir, file), html);
  const after = (await run.written?.({ results, files, reportsDir, shown, writtenAt }))?.lines ?? [];

  io.stdout.write(`Wrote ${files.length} report${files.length === 1 ? '' : 's'} of the scan of ${scanTime}:\n`);
  for (const { file, html } of files) io.stdout.write(`  ${shownPath(shown, [file])} (${size(Buffer.byteLength(html))})\n`);
  for (const line of after) io.stdout.write(`${line}\n`);
  return 0;
}

/** `84 KB` or `2.3 MB`. */
export function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
