import type { Diagnostic } from 'ds-scanner-contract';
import { brand } from '../brand.js';
import type { Snapshot } from '../commands/scan.js';
import { isMarkupWarning, isSyntaxErrorWarning, isUnreadableWarning } from '../parse/warnings.js';
import { CHART_STYLE } from './charts.js';
import { componentUses, repoFindings, scanFindings } from './findings.js';
import type { PageAdded, ReportRun } from '../extension/contract.js';
import { brandBlock, CSP, look, madeWith, type Look } from './theme.js';
import { detailSection, esc, link, note, pct, scriptJson, section, SCRIPT, STYLE, table, when, type Cell } from './html.js';
import { fileLink, repoLinks, type RepoLinks } from './links.js';
import type { InstanceLine, RepoData, Results } from './load.js';
import { repoValues, tokenSection, type AddGroup } from './tokens.js';

/** The data the inline script draws instance lists from. */
interface InstanceData {
  repos: { name: string; fileBase: string; lineAnchor: string }[];
  files: string[];
  /** Each row: file index, line, column, then three columns: platform, entry and notes unless `head` names them. */
  groups: { repo: number; rows: [number, number, number, string, string, string][]; head?: string[] }[];
}

interface Context {
  data: InstanceData;
  fileIndex: Map<string, number>;
  repoIndex: Map<string, number>;
  /** An extension's notes on an instance. */
  notes?: ReportRun['instanceNotes'];
}

/** What a report links to beside it: the other reports of the same scan, by repo name, and the scan report. */
export interface Siblings {
  scan: string;
  repos: Record<string, string>;
}

/** What an extension adds to the reports: its brand, what it adds to each page, and to each repo's facts. */
export type ReportAdditions = Pick<ReportRun, 'brand' | 'scanPage' | 'repoPage' | 'repoFacts' | 'instanceNotes'>;

/** The report for a whole scan: the summary across repos, then a section for each repo. */
export function renderScanReport(results: Results, siblings: Siblings, added: ReportAdditions = {}): string {
  const { summary, repos } = results;
  const ctx = context(added);
  const page_ = added.scanPage?.(results) ?? {};
  const sections = page_.sections ?? [];
  const toc: [string, string][] = [
    ['findings', 'Key findings'],
    ['summary', 'Summary'],
    ['components', 'Most used components'],
    ...sections.map((x): [string, string] => [x.id, x.title]),
    ['tokens', 'Token coverage'],
    ...repos.map((r): [string, string] => [`repo-${r.snapshot.name}`, `Repo: ${r.snapshot.name}`]),
  ];
  const body = [
    summarySection(summary, repos, siblings, page_.summary),
    componentsSection(repos.filter((r) => r.snapshot.status === 'ok')),
    ...sections.map((x) => x.html),
    tokenSection(repos, true),
    ...repos.map(
      (r) =>
        `<details class="detail repo" id="repo-${esc(r.snapshot.name)}"><summary><h2>Repo: ${esc(r.snapshot.name)}</h2></summary>\n${repoDetails(r, siblings, added)}\n${repoProblems(r, ctx, 3)}</details>`,
    ),
  ];
  const repoCount = `${summary.repos.scanned + summary.repos.failed} repo${summary.repos.scanned + summary.repos.failed === 1 ? '' : 's'}`;
  return page(`Design system usage: ${repoCount}`, summary.scannedAt, summary.scannerVersion, toc, findingsSection(scanFindings(repos, page_)), body.join('\n'), ctx.data, look(added.brand));
}

/** The report for one repo: the same sections, from its own snapshot, without the summary across repos. */
export function renderRepoReport(repo: RepoData, siblings: Siblings, added: ReportAdditions = {}): string {
  const { snapshot } = repo;
  const ctx = context(added);
  const page_ = added.repoPage?.(repo) ?? {};
  const sections = page_.sections ?? [];
  const toc: [string, string][] = [
    ['findings', 'Key findings'],
    ['repo', 'Repo'],
    ['components', 'Most used components'],
    ...sections.map((x): [string, string] => [x.id, x.title]),
    ['tokens', 'Token coverage'],
    ...(snapshot.status === 'ok' && snapshot.tokenCoverage?.measured
      ? ([
          ['values', 'Hardcoded style values'],
          ['unresolved-values', 'Unresolved style values'],
        ] as [string, string][])
      : []),
    ['unresolved', 'Unresolved instances'],
    ['problems', 'Files with syntax errors or markup problems'],
    ['unreadable', 'Unreadable files'],
    ['instances', 'Every instance by component'],
  ];
  const body = [
    section('repo', 'Repo', repoDetails(repo, siblings, added)),
    componentsSection(snapshot.status === 'ok' ? [repo] : []),
    ...sections.map((x) => x.html),
    tokenSection([repo], false),
    repoProblems(repo, ctx, 2),
  ];
  return page(`Design system usage: ${snapshot.name}`, snapshot.scannedAt, snapshot.scannerVersion, toc, findingsSection(repoFindings(repo, page_)), body.join('\n'), ctx.data, look(added.brand));
}

/** The design system components with the most uses, and where to find each use. */
function componentsSection(repos: RepoData[]): string {
  const uses = componentUses(repos);
  const rows: Cell[][] = uses.map((c) => [{ html: `<code>${esc(c.component)}</code>`, sort: c.component }, c.entry, c.uses]);
  const where = repos.length === 1 ? '"Every instance by component" lists' : "Each repo's section lists";
  return section(
    'components',
    'Most used components',
    `<p class="intro">How many times each design system component is used, by its name on each platform, most used first. ${where} every use, with its file and line.</p>\n${table(['Component', 'Entry', 'Uses'], rows, { numeric: [2], empty: 'No design system component is used.' })}`,
  );
}

function context(added: ReportAdditions): Context {
  return { data: { repos: [], files: [], groups: [] }, fileIndex: new Map(), repoIndex: new Map(), ...(added.instanceNotes && { notes: added.instanceNotes }) };
}

/** The index of a repo in the report's data, added the first time. */
function repoIndexOf(ctx: Context, repo: RepoData, links: RepoLinks | undefined): number {
  let at = ctx.repoIndex.get(repo.snapshot.name);
  if (at === undefined) {
    at = ctx.data.repos.push({ name: repo.snapshot.name, fileBase: links?.fileBase ?? '', lineAnchor: links?.lineAnchor ?? '' }) - 1;
    ctx.repoIndex.set(repo.snapshot.name, at);
  }
  return at;
}

function fileIdOf(ctx: Context, file: string): number {
  let at = ctx.fileIndex.get(file);
  if (at === undefined) ctx.fileIndex.set(file, (at = ctx.data.files.push(file) - 1));
  return at;
}

/** The key findings, before everything else. */
function findingsSection(findings: string[]): string {
  const items = findings.length > 0 ? `<ul class="findings">${findings.map((f) => `<li>${f}</li>`).join('\n')}</ul>` : '<p class="empty">Nothing was counted, so there is nothing to find.</p>';
  return `<section class="findings" id="findings"><h2>Key findings</h2>\n${items}\n</section>`;
}

function page(title: string, scannedAt: string, version: string, toc: [string, string][], findings: string, body: string, data: InstanceData, l: Look): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${esc(title)}</title>
<style>${l.css}${STYLE}${CHART_STYLE}</style>
</head>
<body>
<main>
<header class="top">
${brandBlock(l)}
<h1>${esc(title)}</h1>
<p class="meta">Scanned ${esc(when(scannedAt))} by ${esc(brand.name)} ${esc(version)}.</p>
</header>
${findings}
<nav class="toc" aria-label="Contents"><strong>Contents</strong><ol>${toc.map(([id, text]) => `<li><a href="#${esc(id)}">${esc(text)}</a></li>`).join('')}</ol></nav>
${body}
<footer>Written by ${esc(brand.name)} ${esc(version)} from the results of the scan of ${esc(when(scannedAt))}. Every count comes from the files in the results folder: <code>summary.json</code>, and each repo's <code>snapshot.json</code>, <code>instances.jsonl</code>, <code>diagnostics.jsonl</code> and <code>values.jsonl</code>.${madeWith(l)}</footer>
</main>
<script type="application/json" id="report-data">${scriptJson(data)}</script>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

function summarySection(summary: Results['summary'], repos: RepoData[], siblings: Siblings, added: PageAdded['summary'] = {}): string {
  const { scanned, failed } = summary.repos;
  const stats = [`<div class="stat"><b>${scanned}</b><span>repos scanned</span></div>`, `<div class="stat"><b>${failed}</b><span>repos failed</span></div>`];
  for (const { at, html } of [...(added.stats ?? [])].sort((a, b) => a.at - b.at)) stats.splice(at, 0, html);
  const head = ['Repo', 'Status', 'Files', 'Instances', 'Commit'];
  const numeric = [2, 3];
  const rows: Cell[][] = repos.map(({ snapshot: s }) => [
    { html: link(siblings.repos[s.name], s.name), sort: s.name },
    s.status === 'ok' ? 'Scanned' : { html: `<span class="error">Failed</span>`, sort: 'Failed' },
    s.files,
    totalInstances(s),
    s.commit ? { html: `<code>${esc(s.commit.slice(0, 12))}</code>`, sort: s.commit } : '–',
  ]);
  for (const column of [...(added.columns ?? [])].sort((a, b) => a.at - b.at)) {
    head.splice(column.at, 0, column.head);
    rows.forEach((row, i) => row.splice(column.at, 0, column.cells[i] ?? '–'));
    if (column.numeric) numeric.push(column.at);
  }
  const left = failed - repos.filter((r) => r.snapshot.status === 'failed').length;
  const notes = [
    failed > 0 ? note(`Failed repos are left out of every number below. Each failed repo's section says why.`) : '',
    left > 0 ? note(`${left} failed ${left === 1 ? "repo has" : 'repos have'} no results folder, because the folder in the way didn't hold scan results; the scan's terminal output says why.`) : '',
  ];
  const intro = added.intro ?? 'What was scanned: each repo, how many of its files were read, and the component instances found in them.';
  return section('summary', 'Summary', `<p class="intro">${intro}</p>\n<div class="stats">\n${stats.join('\n')}\n</div>\n${notes.join('')}\n${table(head, rows, { numeric, empty: 'No repo was scanned.' })}\n<p>Each repo also has a report of its own; the repo's name links to it.</p>`);
}

export function totalInstances(s: Snapshot): number {
  return Object.values(s.instances).reduce((sum, bySource) => sum + Object.values(bySource).reduce((n, v) => n + (v ?? 0), 0), 0);
}

function repoDetails({ snapshot: s, diagnostics }: RepoData, siblings: Siblings, added: ReportAdditions = {}): string {
  const links = repoLinks(s.remoteUrl, s.commit, s.pathInRepo);
  const rows: [string, string][] = [
    ['Scanned', esc(s.input)],
    ['Status', s.status === 'ok' ? 'Scanned' : `<span class="error">Failed: ${esc(s.error ?? '')}</span>`],
    ['Config', s.config ? `<code>${esc(s.config)}</code>` : '–'],
    ['Commit', s.commit ? link(links?.commit, s.commit) : '–'],
    ['Remote', s.remoteUrl ? esc(s.remoteUrl) : '–'],
    ['Folder in the repo', s.pathInRepo ? `<code>${esc(s.pathInRepo)}</code>` : s.pathInRepo === '' ? 'the root' : '–'],
    ['Files', `${s.files} (${Object.entries(s.entries).map(([e, n]) => `${esc(e)} ${n}`).join(', ') || 'no entries'})${s.ignoredFiles.length ? `, ${s.ignoredFiles.length} ignored` : ''}`],
    ['Instances', String(totalInstances(s))],
    ...(added.repoFacts?.(s) ?? []),
  ];
  const notes: string[] = [];
  if (!s.commit && s.status === 'ok') notes.push(note("Not in a git repo, so the commit is unknown and files aren't linked."));
  else if (s.commit && !s.remoteUrl) notes.push(note("The repo has no origin remote, so files aren't linked."));
  else if (s.commit && s.remoteUrl && !links) notes.push(note(`Files aren't linked: only GitHub, GitLab and Bitbucket remotes are, and this one is ${s.remoteUrl}.`));
  if (s.pathInRepo === undefined && links) notes.push(note('This snapshot was written before schema 1.1, which records the folder\'s path in its repo. Links assume the folder is the repo\'s root; scan again if they are wrong.'));
  if (diagnostics.some((d) => d.message.startsWith('Has uncommitted changes'))) notes.push(note('The repo had uncommitted changes when it was scanned, so linked files may not match what was counted.'));
  const own = siblings.repos[s.name];
  const back = `<p>${link(siblings.scan, 'The scan report')} covers every repo of this scan${own ? `; ${link(own, 'its own report')} covers this repo alone` : ''}.</p>`;
  return `<p class="intro">What was scanned, at which commit, and where its files link to.</p>\n<table class="facts"><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`).join('')}</tbody></table>\n${notes.join('')}${back}`;
}

/** The sections about what one repo couldn't count, and every instance: in a repo report at level 2, inside a repo's section at level 3. */
function repoProblems(repo: RepoData, ctx: Context, level: number): string {
  const { snapshot: s, instances, diagnostics } = repo;
  const id = (name: string) => (level === 2 ? name : `${name}-${s.name}`);
  if (s.status === 'failed') return '';
  const links = repoLinks(s.remoteUrl, s.commit, s.pathInRepo);
  const addGroup: AddGroup = (r, rows, head) =>
    ctx.data.groups.push({ repo: repoIndexOf(ctx, r, links), rows: rows.map(([file, ...rest]) => [fileIdOf(ctx, file), ...rest]), head }) - 1;
  const where = (file: string, line?: number, column?: number) => {
    const text = `${file}${line ? `:${line}` : ''}${column ? `:${column}` : ''}`;
    return { html: `<code>${link(links ? fileLink(links, file, line) : undefined, text)}</code>`, sort: `${file}:${String(line ?? 0).padStart(7, '0')}` };
  };

  const unresolved = instances.filter((i) => i.source === 'unresolved');
  const unresolvedTable = table(
    ['Where', 'Platform', 'Entry', 'Syntax'],
    unresolved.map((i) => [where(i.file, i.line, i.column), i.platform, i.entry, i.syntax]),
    { empty: 'None: every instance was resolved.' },
  );

  const problems = dedupe(diagnostics.filter((d) => isSyntaxErrorWarning(d) || isMarkupWarning(d)));
  const problemRows: Cell[][] = problems.map((d) => {
    const recovered = instances.filter((i) => i.recovered && i.file === d.file);
    const message = d.message.replace(`${d.file}:${d.line}:${d.column}: `, '').replace(/ Instances in this file .*$| This isn't a syntax error.*$/, '');
    return [
      where(d.file!, d.line, d.column),
      isMarkupWarning(d) ? 'Markup problems' : 'Syntax errors',
      message,
      { html: recovered.length ? `${recovered.length}: ${esc([...new Set(recovered.map((i) => i.component ?? 'unresolved'))].join(', '))}` : '0', sort: recovered.length },
    ];
  });
  const unreadable = dedupe(diagnostics.filter(isUnreadableWarning));
  const unreadableRows: Cell[][] = unreadable.map((d) => [
    { html: `<code>${esc(d.file)}</code>`, sort: d.file! },
    d.message.replace(`${d.file}: `, '').replace(/, so it was skipped\.$/, ''),
  ]);

  return [
    detailSection(id('unresolved'), 'Unresolved instances', unresolved.length, `<p class="intro">Instances whose component can't be known without running the code, such as <code>&lt;Component /&gt;</code> from a variable.</p>\n${unresolvedTable}`, level),
    detailSection(
      id('problems'),
      'Files with syntax errors or markup problems',
      problems.length,
      `<p class="intro">These files were still read. Instances in them are counted and marked recovered, but some may be missing or misread.</p>\n${table(['Where', 'Kind', 'First problem', 'Recovered instances'], problemRows, { numeric: [3], empty: 'None.' })}`,
      level,
    ),
    detailSection(id('unreadable'), 'Unreadable files', unreadable.length, `<p class="intro">Files that couldn't be read, and were skipped.</p>\n${table(['File', 'Reason'], unreadableRows, { empty: 'None.' })}`, level),
    repoValues(repo, level, id, addGroup),
    detailSection(id('instances'), 'Every instance by component', repo.instances.length, instanceGroups(repo, links, ctx), level),
  ].join('\n');
}

function dedupe(diagnostics: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return diagnostics.filter((d) => {
    const key = `${d.file}\0${d.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const SOURCE_ORDER: Record<string, number> = { ds: 0, local: 1, 'third-party': 2, unresolved: 3 };

function instanceGroups(repo: RepoData, links: RepoLinks | undefined, ctx: Context): string {
  const repoIndex = repoIndexOf(ctx, repo, links);
  const groups = new Map<string, { component: string; source: string; rows: InstanceLine[] }>();
  for (const i of repo.instances) {
    const component = i.component ?? '(unresolved)';
    const key = `${component}\0${i.source}`;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { component, source: i.source, rows: [] }));
    group.rows.push(i);
  }
  const sorted = [...groups.values()].sort(
    (a, b) => (SOURCE_ORDER[a.source] ?? 9) - (SOURCE_ORDER[b.source] ?? 9) || b.rows.length - a.rows.length || a.component.localeCompare(b.component, 'en'),
  );
  const fileId = (file: string) => fileIdOf(ctx, file);
  const items = sorted.map((g) => {
    const index = ctx.data.groups.push({
      repo: repoIndex,
      rows: g.rows.map((i) => [fileId(i.file), i.line, i.column, i.platform, i.entry, notesOf(i, ctx.notes)]),
    }) - 1;
    return `<details data-group="${index}"><summary><code>${esc(g.component)}</code> · ${esc(g.source)} · ${g.rows.length} instance${g.rows.length === 1 ? '' : 's'}</summary><div class="rows"></div></details>`;
  });
  const total = repo.instances.length;
  return `<p>${total} instance${total === 1 ? '' : 's'}, by component and source. Open a component to list its instances; each one links to its file and line when the repo's host is known.</p>\n${items.join('\n') || '<p class="empty">No instances.</p>'}`;
}

function notesOf(i: InstanceLine, more: Context['notes']): string {
  const notes: string[] = [];
  if (i.alias) notes.push(`as ${i.alias}`);
  if (i.wraps) notes.push(`wraps ${i.wraps}`);
  if (i.parent) notes.push(`in ${i.parent}`);
  notes.push(...(more?.(i) ?? []));
  if (i.guessed) notes.push('guessed');
  if (i.recovered) notes.push('recovered');
  return notes.join('; ');
}
