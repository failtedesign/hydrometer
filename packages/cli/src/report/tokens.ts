import { CATEGORIES, type Category } from '../tokens/dtcg.js';
import type { CategoryCount, Coverage, Suggestion } from '../tokens/measure.js';
import { barChart } from './charts.js';
import { detailSection, esc, link, note, pct, section, table, type Cell } from './html.js';
import { fileLink, repoLinks } from './links.js';
import type { RepoData, ValueLine } from './load.js';

/**
 * The token coverage parts of the reports: how much of each repo's styling uses the design
 * system's tokens, by category, and the hardcoded values with the token each could use instead.
 */

export const CATEGORY_NAMES: Record<Category, string> = {
  color: 'Color',
  spacing: 'Spacing',
  type: 'Type',
  radius: 'Radius',
  shadow: 'Shadow',
};

/** A row of a collapsed list of values, drawn by the report's script: file, line, column, then three columns of text. */
export type ValueRow = [string, number, number, string, string, string];

/** Adds a list of values to the report's data and gives its index, for a `<details data-group>`. */
export type AddGroup = (repo: RepoData, rows: ValueRow[], head: string[]) => number;

const counted = (c: CategoryCount) => c.tokens + c.hardcoded;
const share = (c: CategoryCount): number => (counted(c) === 0 ? 0 : c.tokens / counted(c));
const wholePct = (n: number) => `${Math.round(n * 100)}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The repos whose token coverage was measured. */
export function measuredRepos(repos: RepoData[]): (RepoData & { coverage: Coverage })[] {
  return repos.flatMap((r) => {
    const c = r.snapshot.status === 'ok' ? r.snapshot.tokenCoverage : undefined;
    return c?.measured ? [{ ...r, coverage: c.repo }] : [];
  });
}

/** Counts for each category summed over repos. */
export function sumCoverage(coverages: Coverage[]): Coverage {
  const sum = Object.fromEntries([...CATEGORIES, 'all'].map((k) => [k, { tokens: 0, hardcoded: 0, unresolved: 0, coverage: null }])) as unknown as Coverage;
  for (const c of coverages) {
    for (const key of Object.keys(sum) as (keyof Coverage)[]) {
      sum[key].tokens += c[key]?.tokens ?? 0;
      sum[key].hardcoded += c[key]?.hardcoded ?? 0;
      sum[key].unresolved += c[key]?.unresolved ?? 0;
    }
  }
  for (const c of Object.values(sum)) c.coverage = counted(c) === 0 ? null : Math.round((c.tokens / counted(c)) * 1000) / 1000;
  return sum;
}

/** How far a nearest suggestion is off: `ΔE 0.2` or `+1px`. */
export function offBy(s: Suggestion): string {
  if (s.match === 'exact' || s.difference === undefined) return 'exact';
  if (s.measure === 'px') return `nearest, ${s.difference > 0 ? '+' : s.difference < 0 ? '−' : ''}${Math.abs(s.difference)}px`;
  return `nearest, ΔE ${s.difference}`;
}

/** The Token coverage section: charts by category and by repo or entry, the counts, and in the scan report the hardcoded values across repos. */
export function tokenSection(repos: RepoData[], withRepo: boolean): string {
  const ok = repos.filter((r) => r.snapshot.status === 'ok');
  const measured = measuredRepos(ok);
  const notMeasured = ok.flatMap((r) => (r.snapshot.tokenCoverage && !r.snapshot.tokenCoverage.measured ? [{ name: r.snapshot.name, reason: r.snapshot.tokenCoverage.reason }] : []));
  const intro = `<p class="intro">Token coverage is the part of the style values in stylesheets, <code>&lt;style&gt;</code> blocks and <code>style</code> attributes that use the design system's tokens rather than a hardcoded value. It's measured for color, spacing, type, radius and shadow. Values that can't be a token, such as <code>0</code>, percentages and keywords, aren't counted, and neither are unresolved values: variables whose value can't be found in the repo.</p>`;
  const notes = notMeasured
    .map((n) => note(withRepo ? `${n.name}: token coverage wasn't measured. ${n.reason}` : `Token coverage wasn't measured. ${n.reason} See the tokens guide to set it up.`))
    .join('');
  if (measured.length === 0) {
    return section('tokens', 'Token coverage', `${intro}\n${notes || '<p class="empty">No repo was scanned.</p>'}`);
  }
  const total = sumCoverage(measured.map((r) => r.coverage));
  const categories = CATEGORIES.filter((c) => counted(total[c]) > 0);
  const byCategory = barChart(
    'tokens-chart',
    'Token coverage by category',
    categories.map((c) => ({ label: CATEGORY_NAMES[c], value: share(total[c]), text: `${wholePct(share(total[c]))} (${total[c].tokens} of ${counted(total[c])})` })),
    1,
  );
  const parts = withRepo
    ? measured.filter((r) => counted(r.coverage.all) > 0).map((r) => ({ label: r.snapshot.name, c: r.coverage.all }))
    : Object.entries((measured[0]!.snapshot.tokenCoverage as { entries: Record<string, Coverage> }).entries)
        .filter(([, e]) => counted(e.all) > 0)
        .map(([label, e]) => ({ label, c: e.all }));
  const byPart = parts.length > 1
    ? barChart('tokens-part-chart', withRepo ? 'Token coverage by repo' : 'Token coverage by entry', parts.map((p) => ({ label: p.label, value: share(p.c), text: `${wholePct(share(p.c))} (${p.c.tokens} of ${counted(p.c)})` })), 1)
    : '';
  const rows: Cell[][] = [];
  for (const r of measured) {
    const c = r.snapshot.tokenCoverage as { entries: Record<string, Coverage> };
    const row = (entry: string, cov: Coverage): Cell[] => [
      ...(withRepo ? [r.snapshot.name] : []),
      entry,
      { html: esc(pct(cov.all.coverage)), sort: cov.all.coverage ?? -1 },
      ...CATEGORIES.map((k): Cell => ({ html: esc(pct(cov[k].coverage)), sort: cov[k].coverage ?? -1 })),
      cov.all.tokens,
      cov.all.hardcoded,
      cov.all.unresolved,
    ];
    rows.push(row('Whole repo', r.coverage));
    for (const [entry, cov] of Object.entries(c.entries)) rows.push(row(entry, cov));
  }
  const head = [...(withRepo ? ['Repo'] : []), 'Entry', 'Coverage', ...CATEGORIES.map((c) => CATEGORY_NAMES[c]), 'Token uses', 'Hardcoded', 'Unresolved'];
  const offset = withRepo ? 1 : 0;
  const numeric = Array.from({ length: 9 }, (_, i) => i + 1 + offset);
  const across = withRepo ? acrossRepos(measured) : '';
  return section(
    'tokens',
    'Token coverage',
    `${intro}\n${notes}${byCategory}${byPart}${table(head, rows, { numeric, empty: 'No style value was found.' })}\n<p>A dash means no value of that category was found. ${withRepo ? "Each repo's section lists its hardcoded values, with links to their lines." : 'The hardcoded values, with links to their lines, are under Hardcoded style values.'}</p>${across}`,
  );
}

interface TokenGroup {
  key: string;
  /** The suggested token, or none. */
  suggestion?: Suggestion;
  category: Category;
  values: ValueLine[];
}

/** Hardcoded values grouped by the token suggested for them, most values first; values with no suggestion last, by category. */
export function groupByToken(values: ValueLine[]): TokenGroup[] {
  const groups = new Map<string, TokenGroup>();
  for (const v of values) {
    if (v.kind !== 'hardcoded') continue;
    const key = v.suggestion ? `token\0${v.suggestion.token}` : `none\0${v.category}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, suggestion: v.suggestion, category: v.category, values: [] }));
    g.values.push(v);
  }
  return [...groups.values()].sort(
    (a, b) => Number(!a.suggestion) - Number(!b.suggestion) || b.values.length - a.values.length || a.key.localeCompare(b.key, 'en'),
  );
}

function codes(g: TokenGroup): string {
  return [...new Set(g.values.map((v) => v.suggestion?.code).filter((c): c is string => !!c))].map((c) => `<code>${esc(c)}</code>`).join(' or ');
}

function matches(values: ValueLine[]): string {
  const exact = values.filter((v) => v.suggestion?.match === 'exact').length;
  const nearest = values.filter((v) => v.suggestion?.match === 'nearest').length;
  return [exact ? `${exact} exact` : '', nearest ? `${nearest} nearest` : ''].filter(Boolean).join(', ') || '–';
}

/** In the scan report, the hardcoded values of every repo by suggested token, collapsed. */
function acrossRepos(measured: RepoData[]): string {
  const groups = groupByToken(measured.flatMap((r) => r.values));
  const rows: Cell[][] = groups.map((g) => [
    g.suggestion ? { html: `<code>${esc(g.suggestion.token)}</code>`, sort: g.suggestion.token } : { html: `No token suggested (${esc(CATEGORY_NAMES[g.category].toLowerCase())})`, sort: `~${g.category}` },
    g.suggestion ? { html: `<code>${esc(g.suggestion.value)}</code>`, sort: g.suggestion.value } : '–',
    matches(g.values),
    g.values.length,
    [...new Set(g.values.map((v) => v.repo))].join(', '),
  ]);
  const count = groups.reduce((n, g) => n + g.values.length, 0);
  return detailSection(
    'tokens-values',
    'Hardcoded values by suggested token',
    count,
    `<p class="intro">Every hardcoded value across the repos, grouped by the token it could use instead. An exact match has the token's value; a nearest match is the closest token within the limit, so check it's the one meant before changing the code.</p>\n${table(['Suggested token', "Token's value", 'Match', 'Hardcoded values', 'Repos'], rows, { numeric: [3], empty: 'None: every value counted uses a token.' })}`,
    3,
  );
}

/** A repo's hardcoded values by suggested token, each group collapsed, and its unresolved values. Empty when coverage wasn't measured. */
export function repoValues(repo: RepoData, level: number, id: (name: string) => string, addGroup: AddGroup): string {
  const { snapshot: s, values } = repo;
  if (s.status !== 'ok' || !s.tokenCoverage?.measured) return '';
  const links = repoLinks(s.remoteUrl, s.commit, s.pathInRepo);
  const head = ['Where', 'Property', 'Value', 'Match'];
  const groups = groupByToken(values);
  const items = groups.map((g) => {
    const index = addGroup(repo, g.values.map((v) => [v.file, v.line, v.column, v.property, v.value, v.suggestion ? offBy(v.suggestion) : '–']), head);
    const title = g.suggestion
      ? `<code>${esc(g.suggestion.token)}</code> · <code>${esc(g.suggestion.value)}</code> · ${plural(g.values.length, 'value')} · write ${codes(g)}`
      : `No token suggested · ${esc(CATEGORY_NAMES[g.category].toLowerCase())} · ${plural(g.values.length, 'value')}`;
    return `<details data-group="${index}"><summary>${title}</summary><div class="rows"></div></details>`;
  });
  const hardcoded = groups.reduce((n, g) => n + g.values.length, 0);
  const unresolved = values.filter((v) => v.kind === 'unresolved');
  const where = (v: ValueLine) => {
    const text = `${v.file}:${v.line}:${v.column}`;
    return { html: `<code>${link(links ? fileLink(links, v.file, v.line) : undefined, text)}</code>`, sort: `${v.file}:${String(v.line).padStart(7, '0')}` };
  };
  return [
    detailSection(
      id('values'),
      'Hardcoded style values',
      hardcoded,
      `<p class="intro">Values written out where a token could be used, grouped by the token suggested for each. Open a token to list its values; each one links to its line when the repo's host is known. A nearest match is the closest token: for colors by CIEDE2000 difference (ΔE, where under 1 is hard to see), for lengths by pixels, with rem at 16px. Font families and shadows are matched exactly or not at all.</p>\n${items.join('\n') || '<p class="empty">None: every value counted uses a token.</p>'}`,
      level,
    ),
    detailSection(
      id('unresolved-values'),
      'Unresolved style values',
      unresolved.length,
      `<p class="intro">Variables whose value couldn't be found in the repo, such as one set by another package or at run time. They aren't counted in token coverage.</p>\n${table(['Where', 'Property', 'Value', 'Category'], unresolved.map((v) => [where(v), v.property, { html: `<code>${esc(v.value)}</code>`, sort: v.value }, CATEGORY_NAMES[v.category]]), { empty: 'None.' })}`,
      level,
    ),
  ].join('\n');
}
