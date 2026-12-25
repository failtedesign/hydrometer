/** Token coverage for one repo, as scan records it. */
import type { Diagnostic } from 'ds-scanner-contract';
import { posix } from 'node:path';
import type { ScanConfig, TokensConfig } from '../config/config.js';
import type { AssignedFile } from '../scan/files.js';
import { CATEGORIES } from './dtcg.js';
import { loadTokens } from './dtcg.js';
import { hasStylesheets, measureTokens, type Coverage, type StyleValue, type TokenCoverage, type TokenPrefixes } from './measure.js';

export const VALUES_FILE = 'values.jsonl';

export interface RepoTokens {
  coverage: TokenCoverage;
  values: StyleValue[];
  diagnostics: Diagnostic[];
  /** Whether the repo has stylesheets, so a coverage that wasn't measured is worth saying. */
  hasStylesheets: boolean;
}

/** The prefixes a config gives, with Sass's and Less's taken from the CSS one when left out. */
export function prefixesOf(tokens: TokensConfig): TokenPrefixes {
  const css = tokens.cssPrefix ?? '--';
  return { css, sass: tokens.sassPrefix ?? `$${css.slice(2)}`, less: tokens.lessPrefix ?? `@${css.slice(2)}` };
}

/**
 * Measures a repo's token coverage. `base` is the folder the tokens files are relative to, the
 * config's, and `shownBase` how messages name it.
 */
export function repoTokens(root: string, config: ScanConfig, files: readonly AssignedFile[], base: string, shownBase: string): RepoTokens {
  const styled = hasStylesheets(files.map((f) => f.file));
  if (!config.tokens) {
    return { coverage: { measured: false, reason: 'The config has no "tokens" key naming the design tokens files.' }, values: [], diagnostics: [], hasStylesheets: styled };
  }
  const loaded = loadTokens(base, config.tokens.files, (file) => (shownBase === '.' ? file : posix.join(shownBase, file)));
  const diagnostics: Diagnostic[] = loaded.problems.map((message) => ({ level: 'warning', message: `Token coverage: ${message}` }));
  if (loaded.tokens.length === 0) {
    return { coverage: { measured: false, reason: loaded.problems.join(' ') }, values: [], diagnostics, hasStylesheets: styled };
  }
  const platforms = Object.fromEntries(Object.entries(config.platforms).map(([entry, p]) => [entry, p.adapter ?? entry]));
  const measured = measureTokens(root, files, loaded.tokens, prefixesOf(config.tokens), Object.keys(config.platforms), { modules: config.tokens.modules ?? [], platforms });
  return { coverage: measured.coverage, values: measured.values, diagnostics: [...diagnostics, ...measured.diagnostics], hasStylesheets: styled };
}

/** `57.1%`: a coverage as a percentage with one decimal. */
export function coveragePercent(coverage: number): string {
  return `${(Math.round(coverage * 1000) / 10).toFixed(1)}%`;
}

const LABELS: Record<string, string> = { color: 'color', spacing: 'spacing', type: 'type', radius: 'radius', shadow: 'shadow' };

/** The terminal's line for a repo's token coverage, or undefined when there's nothing to say. */
export function tokenLine(repo: RepoTokens): string | undefined {
  const c = repo.coverage;
  if (!c.measured) return repo.hasStylesheets ? `Token coverage wasn't measured: ${c.reason} See the tokens guide.` : undefined;
  const all = c.repo.all;
  if (all.coverage === null && all.unresolved === 0) return c.files === 0 ? undefined : 'Token coverage: no color, spacing, type, radius or shadow values found.';
  const parts = CATEGORIES.filter((k) => c.repo[k].coverage !== null).map((k) => `${LABELS[k]} ${coveragePercent(c.repo[k].coverage!)}`);
  const counts = [`${all.hardcoded} hardcoded value${all.hardcoded === 1 ? '' : 's'}`, ...(all.unresolved ? [`${all.unresolved} unresolved`] : [])];
  const share = all.coverage === null ? 'not measured' : coveragePercent(all.coverage);
  return `Token coverage ${share}${parts.length ? ` (${parts.join(', ')})` : ''}; ${counts.join(', ')}; see ${VALUES_FILE}.`;
}

/** Token coverage across the repos of a scan: each category's counts summed over the repos measured. */
export interface SummaryTokens {
  /** Repos whose token coverage was measured, and those whose wasn't. */
  measured: number;
  notMeasured: number;
  coverage: Coverage;
}

export function summarizeTokens(coverages: readonly TokenCoverage[]): SummaryTokens {
  const coverage = Object.fromEntries([...CATEGORIES, 'all'].map((k) => [k, { tokens: 0, hardcoded: 0, unresolved: 0, coverage: null }])) as unknown as Coverage;
  let measured = 0;
  for (const c of coverages) {
    if (!c.measured) continue;
    measured++;
    for (const [key, counts] of Object.entries(c.repo)) {
      const sum = coverage[key as keyof Coverage];
      sum.tokens += counts.tokens;
      sum.hardcoded += counts.hardcoded;
      sum.unresolved += counts.unresolved;
    }
  }
  for (const c of Object.values(coverage)) {
    const total = c.tokens + c.hardcoded;
    c.coverage = total === 0 ? null : Math.round((c.tokens / total) * 1000) / 1000;
  }
  return { measured, notMeasured: coverages.length - measured, coverage };
}
