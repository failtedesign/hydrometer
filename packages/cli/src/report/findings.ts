import type { Snapshot } from '../commands/scan.js';
import type { PageAdded } from '../extension/contract.js';
import { isMarkupWarning, isSyntaxErrorWarning } from '../parse/warnings.js';
import { esc } from './html.js';
import type { RepoData } from './load.js';
import { CATEGORY_NAMES, measuredRepos, sumCoverage } from './tokens.js';
import { CATEGORIES } from '../tokens/dtcg.js';

/**
 * The key findings that open a report: plain sentences worked out from the results, each
 * linking to the section it comes from. A finding with nothing to say is left out.
 */

/** Where a finding's sections are: in the scan report, a repo's sections have its name in their ids. */
interface Ids {
  components: string;
  tokens: string;
  /** The hardcoded values: across repos in the scan report, the repo's own in a repo report. */
  values: string;
  repo: (name: string) => string;
  unresolved: (name: string) => string;
  problems: (name: string) => string;
  instances: (name: string) => string;
}

const SCAN_IDS: Ids = {
  components: 'components',
  tokens: 'tokens',
  values: 'tokens-values',
  repo: (name) => `repo-${name}`,
  unresolved: (name) => `unresolved-${name}`,
  problems: (name) => `problems-${name}`,
  instances: (name) => `instances-${name}`,
};

const REPO_IDS: Ids = {
  components: 'components',
  tokens: 'tokens',
  values: 'values',
  repo: () => 'repo',
  unresolved: () => 'unresolved',
  problems: () => 'problems',
  instances: () => 'instances',
};

/** `85%`: a share as a whole percentage, for findings and charts. */
export function wholePct(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** `a`, `a and b`, `a, b and c`. */
export function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const a = (id: string, html: string) => `<a href="#${esc(id)}">${html}</a>`;
const code = (text: string) => `<code>${esc(text)}</code>`;

/** The findings for a whole scan, as HTML sentences: an extension's first, then the CLI's. */
export function scanFindings(repos: RepoData[], added: PageAdded = {}): string[] {
  const ok = repos.filter((r) => r.snapshot.status === 'ok');
  return [
    ...(added.findings ?? []),
    mostUsedFinding(ok, SCAN_IDS),
    tokenFinding(ok, SCAN_IDS, true),
    hardcodedFinding(ok, SCAN_IDS, true),
    ...certaintyFindings(repos, SCAN_IDS, true),
  ].filter((f): f is string => f !== undefined);
}

/** The findings for one repo, as HTML sentences: an extension's first, then the CLI's. */
export function repoFindings(repo: RepoData, added: PageAdded = {}): string[] {
  const ok = repo.snapshot.status === 'ok' ? [repo] : [];
  return [
    ...(added.findings ?? []),
    mostUsedFinding(ok, REPO_IDS),
    tokenFinding(ok, REPO_IDS, false),
    hardcodedFinding(ok, REPO_IDS, false),
    ...certaintyFindings([repo], REPO_IDS, false),
  ].filter((f): f is string => f !== undefined);
}

/** The design system components with the most uses, across the repos' entries. */
function mostUsedFinding(ok: RepoData[], ids: Ids): string | undefined {
  const uses = componentUses(ok);
  if (uses.length === 0) return undefined;
  const most = uses[0]!.uses;
  const top = uses.filter((c) => c.uses === most).map((c) => code(c.component));
  return `${a(ids.components, `${list(top)} ${top.length === 1 ? 'is' : 'are'} the most used design system component${top.length === 1 ? '' : 's'}`)}, with ${plural(most, 'use')}${top.length === 1 ? '' : ' each'}.`;
}

/** Each design system component's uses, by its name in each entry, summed across repos, most used first. */
export function componentUses(repos: readonly RepoData[]): { component: string; entry: string; uses: number }[] {
  const byKey = new Map<string, { component: string; entry: string; uses: number }>();
  for (const { snapshot } of repos) {
    for (const [entry, counts] of Object.entries(snapshot.components ?? {})) {
      for (const [component, n] of Object.entries(counts)) {
        const key = `${entry}\0${component}`;
        const found = byKey.get(key) ?? { component, entry, uses: 0 };
        found.uses += n;
        byKey.set(key, found);
      }
    }
  }
  return [...byKey.values()].sort((x, y) => y.uses - x.uses || x.component.localeCompare(y.component, 'en') || x.entry.localeCompare(y.entry, 'en'));
}

/** What makes the numbers less certain: failed repos, unresolved and guessed instances, and files with syntax errors. */
function certaintyFindings(repos: RepoData[], ids: Ids, acrossRepos: boolean): string[] {
  const findings: string[] = [];
  const names = (rs: RepoData[], id: (name: string) => string) => (acrossRepos ? ` (in ${list(rs.map((r) => a(id(r.snapshot.name), esc(r.snapshot.name))))})` : '');
  const failed = repos.filter((r) => r.snapshot.status === 'failed');
  if (failed.length > 0) {
    findings.push(`${list(failed.map((r) => a(ids.repo(r.snapshot.name), esc(r.snapshot.name))))} failed to scan, so ${failed.length === 1 ? "it's" : "they're"} left out of every number.`);
  }
  const ok = repos.filter((r) => r.snapshot.status === 'ok');
  const unresolved = ok.filter((r) => r.instances.some((i) => i.source === 'unresolved'));
  const count = unresolved.reduce((n, r) => n + r.instances.filter((i) => i.source === 'unresolved').length, 0);
  if (count > 0) {
    const link = acrossRepos ? plural(count, 'instance') : a(ids.unresolved(''), plural(count, 'instance'));
    findings.push(`${link}${names(unresolved, ids.unresolved)} ${count === 1 ? 'is' : 'are'} unresolved: ${count === 1 ? 'its' : 'their'} component can't be known without running the code.`);
  }
  const guessed = ok.filter((r) => r.instances.some((i) => i.guessed));
  const guesses = guessed.reduce((n, r) => n + r.instances.filter((i) => i.guessed).length, 0);
  if (guesses > 0) {
    const link = a(ids.instances(acrossRepos ? guessed[0]!.snapshot.name : ''), plural(guesses, 'instance'));
    const where = acrossRepos && guessed.length > 1 ? names(guessed, ids.instances) : acrossRepos ? ` in ${esc(guessed[0]!.snapshot.name)}` : '';
    findings.push(`${link}${where} ${guesses === 1 ? 'was' : 'were'} matched to ${guesses === 1 ? 'its' : 'their'} component only by Angular's naming convention, so the match may be wrong. Design system components listed in the catalog are matched by their selectors instead.`);
  }
  const withProblems = ok.filter((r) => r.diagnostics.some((d) => isSyntaxErrorWarning(d) || isMarkupWarning(d)));
  const files = withProblems.reduce((n, r) => n + new Set(r.diagnostics.filter((d) => isSyntaxErrorWarning(d) || isMarkupWarning(d)).map((d) => d.file)).size, 0);
  if (files > 0) {
    const link = acrossRepos ? plural(files, 'file') : a(ids.problems(''), plural(files, 'file'));
    findings.push(`${link}${names(withProblems, ids.problems)} ${files === 1 ? 'has' : 'have'} syntax errors or markup problems. ${files === 1 ? 'It was' : 'They were'} still read, but some of ${files === 1 ? 'its' : 'their'} instances may be missing or misread.`);
  }
  return findings;
}

/** The overall token coverage, its lowest and highest category, and the repos it wasn't measured in. */
function tokenFinding(ok: RepoData[], ids: Ids, acrossRepos: boolean): string | undefined {
  const measured = measuredRepos(ok).filter((r) => r.coverage.all.tokens + r.coverage.all.hardcoded > 0);
  if (measured.length === 0) return undefined;
  const total = sumCoverage(measured.map((r) => r.coverage));
  const shareOf = (c: { tokens: number; hardcoded: number }) => c.tokens / (c.tokens + c.hardcoded);
  const first = `${a(ids.tokens, `${wholePct(shareOf(total.all))} of the style values counted`)} use design tokens${acrossRepos ? `, across ${plural(measured.length, 'repo')}` : ''}.`;
  const categories = CATEGORIES.filter((c) => total[c].tokens + total[c].hardcoded > 0).map((c) => ({ name: CATEGORY_NAMES[c].toLowerCase(), share: shareOf(total[c]) }));
  const sorted = [...categories].sort((x, y) => x.share - y.share || x.name.localeCompare(y.name, 'en'));
  const low = sorted[0]!;
  const high = sorted[sorted.length - 1]!;
  const spread = sorted.length > 1 && low.share !== high.share ? ` The lowest is ${low.name}, at ${wholePct(low.share)}; the highest is ${high.name}, at ${wholePct(high.share)}.` : '';
  const notMeasured = acrossRepos ? ok.filter((r) => r.snapshot.tokenCoverage && !r.snapshot.tokenCoverage.measured).map((r) => a(ids.repo(r.snapshot.name), esc(r.snapshot.name))) : [];
  const missing = notMeasured.length > 0 ? ` It wasn't measured in ${list(notMeasured)}: see the Token coverage section for why.` : '';
  return `${first}${spread}${missing}`;
}

/** The hardcoded value written most often, and the token it could be. */
function hardcodedFinding(ok: RepoData[], ids: Ids, acrossRepos: boolean): string | undefined {
  const counts = new Map<string, { value: string; n: number; repos: Set<string>; suggestion?: RepoData['values'][number]['suggestion'] }>();
  for (const r of measuredRepos(ok)) {
    for (const v of r.values) {
      if (v.kind !== 'hardcoded') continue;
      const key = `${v.category}\0${v.value.toLowerCase()}`;
      const c = counts.get(key) ?? { value: v.value, n: 0, repos: new Set<string>(), suggestion: v.suggestion };
      c.n += 1;
      c.repos.add(r.snapshot.name);
      counts.set(key, c);
    }
  }
  if (counts.size === 0) return undefined;
  const top = [...counts.entries()].sort(([ka, x], [kb, y]) => y.n - x.n || ka.localeCompare(kb, 'en'))[0]![1];
  const times = top.n === 1 ? 'once' : top.n === 2 ? 'twice' : `${top.n} times`;
  const where = acrossRepos ? ` in ${plural(top.repos.size, 'repo')}` : '';
  const s = top.suggestion;
  const instead = !s
    ? 'no token is close to it'
    : s.match === 'exact'
      ? `the token ${code(s.token)} has the same value`
      : `the nearest token is ${code(s.token)}, ${esc(s.value)}`;
  return `${a(ids.values, 'The most-used hardcoded value')} is ${code(top.value)}, written ${times}${where}; ${instead}.`;
}
