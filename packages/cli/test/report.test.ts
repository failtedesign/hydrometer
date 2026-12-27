import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseReportArgs, runReport, size, stamp } from '../src/commands/report.js';
import { runScan, type ScanDeps } from '../src/commands/scan.js';
import { CONFIG_FILE } from '../src/constants.js';
import { main } from '../src/main.js';
import { fileLink, parseRemote, repoLinks } from '../src/report/links.js';
import { runGit } from '../src/scan/git.js';
import { checkResults, fakeIo, SAMPLES, writeFiles } from './helpers.js';

let tmp: string;
let out: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'report-test-'));
  out = join(tmp, 'out');
});
afterEach(async () => {
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const at = (iso: string) => () => new Date(iso);
const scanDeps = (iso: string): ScanDeps => ({ git: runGit, clone: async () => Promise.reject(new Error('no clone')), now: at(iso) });
const T1 = '2026-03-01T09:30:05.000Z';
const T2 = '2026-04-01T10:00:00.000Z';

/** The text of an HTML page, without tags, with spaces collapsed. */
const text = (html: string) => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/ ([.,;])/g, '$1');
const data = (html: string) => JSON.parse(/<script type="application\/json" id="report-data">([\s\S]*?)<\/script>/.exec(html)![1]!);

async function scanSamples(): Promise<void> {
  expect(await runScan([SAMPLES, '--out', out], fakeIo(), scanDeps(T1))).toBe(0);
}

async function report(args: string[] = [], iso = T1) {
  const io = fakeIo();
  const code = await runReport([out, ...args], io, { now: at(iso) });
  return { code, out: io.out() };
}

const read = (file: string) => readFile(join(out, 'reports', file), 'utf8');

describe('report on the samples', () => {
  it('writes a report of the scan and one for the repo, names them by scan time, and says where and how big', async () => {
    await scanSamples();
    const { code, out: terminal } = await report();
    expect(code).toBe(0);
    expect(readdirSync(join(out, 'reports')).sort()).toEqual(['2026-03-01T093005Z-samples.html', '2026-03-01T093005Z.html']);
    expect(terminal).toMatch(/^Wrote 2 reports of the scan of 1 Mar 2026, 09:30 UTC:\n {2}.*reports[\\/]2026-03-01T093005Z\.html \(\d+ KB\)\n {2}.*reports[\\/]2026-03-01T093005Z-samples\.html \(\d+ KB\)\n$/);
  });

  it('makes no external requests, and gives every element its own id', async () => {
    await scanSamples();
    await report();
    for (const file of ['2026-03-01T093005Z.html', '2026-03-01T093005Z-samples.html']) {
      const html = await read(file);
      // Nothing is loaded: no external scripts, styles, images, fonts or frames. Links to files are only <a href>.
      // The fonts and logos are embedded as data: URIs, and nothing else is let in.
      expect(html, file).not.toMatch(/<(?:link|iframe|object|embed|video|audio|source)\b|@import/i);
      const loads = [...html.matchAll(/\bsrc="([^"]*)"|url\(\s*"?([^")]*)/gi)].map((m) => m[1] ?? m[2]);
      expect(loads.length, file).toBeGreaterThan(0);
      expect(loads.filter((u) => !u!.startsWith('data:')), file).toEqual([]);
      expect(html, file).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:"`);
      const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
      expect(ids.length, file).toBe(new Set(ids).size);
    }
  });

  it('shows the numbers of samples/expected/ in each section', async () => {
    await scanSamples();
    await report();
    const expected = JSON.parse(await readFile(join(SAMPLES, 'expected', 'summary.json'), 'utf8'));
    const html = await read('2026-03-01T093005Z.html');
    const page = text(html);
    const instances = expected.apps.reduce((n: number, a: { instances: number }) => n + a.instances, 0);
    // Summary: each repo, its files and its instances.
    expect(page).toContain('1 repos scanned 0 repos failed');
    expect(page).toMatch(new RegExp(`samples Scanned 63 ${instances} `));
    // Most used components: each design system component's uses, by its name in each entry, from the expected files.
    for (const app of ['web-react', 'web-vue']) {
      const { totals } = JSON.parse(await readFile(join(SAMPLES, 'expected', `${app}.json`), 'utf8'));
      for (const [component, uses] of Object.entries(totals.byPlatform[app === 'web-react' ? 'react' : 'vue'].dsComponents)) {
        expect(page).toMatch(new RegExp(`${component.replace(/\./g, '\\.')} (react|vue) \\d+`));
        expect(Number(uses)).toBeGreaterThan(0);
      }
    }
    expect(page).toContain('Component Entry Uses Button react 7 FailteButton vue 7 ftng-button angular 7');
    // Unresolved instances, and files with syntax errors and their recovered instances.
    const unresolved = expected.apps.reduce((n: number, a: { unresolved: number }) => n + a.unresolved, 0);
    expect((page.match(/ (react|vue|angular|react-native|web-components) \1 (createElement|template|jsx|h) /g) ?? []).length).toBe(unresolved);
    for (const [file, component] of [['apps/web-react/src/pages/Promo.tsx', 'Alert'], ['apps/web-vue/src/components/PromoCard.vue', 'FailteCard'], ['apps/web-angular/src/app/promo/promo.component.html', 'ftng-card']]) {
      expect(page).toMatch(new RegExp(`${file}:\\d+:\\d+ Syntax errors .*? 1: ${component}`));
    }
    expect(page).toContain('Unreadable files (0) Files that couldn\'t be read, and were skipped. None.');
    // Every instance, as data the page draws from.
    const { groups } = data(html);
    const instanceGroups = groups.filter((g: { head?: string[] }) => !g.head);
    expect(instanceGroups.reduce((n: number, g: { rows: unknown[] }) => n + g.rows.length, 0)).toBe(instances);
    // Token coverage: the counts of summary.json, a chart per category, and every hardcoded value by suggested token.
    const tokens = expected.tokenCoverage.coverage;
    expect(page).toContain(`samples Whole repo ${(tokens.all.coverage * 100).toFixed(1)}% ${(tokens.color.coverage * 100).toFixed(1)}% ${(tokens.spacing.coverage * 100).toFixed(1)}%`);
    expect(page).toMatch(new RegExp(` ${tokens.all.tokens} ${tokens.all.hardcoded} ${tokens.all.unresolved} samples react `));
    expect(html).toContain('aria-labelledby="tokens-chart-title tokens-chart-desc"');
    expect(page).toContain(`Hardcoded values by suggested token (${tokens.all.hardcoded})`);
    expect(page).toContain(`Hardcoded style values (${tokens.all.hardcoded})`);
    expect(page).toContain(`Unresolved style values (${tokens.all.unresolved})`);
    const valueGroups = groups.filter((g: { head?: string[] }) => g.head);
    expect(valueGroups[0].head).toEqual(['Where', 'Property', 'Value', 'Match']);
    expect(valueGroups.reduce((n: number, g: { rows: unknown[] }) => n + g.rows.length, 0)).toBe(tokens.all.hardcoded);
    expect(page).toContain('space.2 · 8px · 8 values · write space[2] or tokens.space[2] or var(--failte-space-2) or Space2 or p-2 or px-2');
  });

  it('opens with the key findings, in plain words, each linking to its section', async () => {
    await scanSamples();
    await report();
    const findings = (html: string) => [.../<section class="findings" id="findings">([\s\S]*?)<\/section>/.exec(html)![1]!.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]!).replace(/ ([:)])/g, '$1').trim());
    const scan = await read('2026-03-01T093005Z.html');
    expect(findings(scan)).toEqual([
      'Button, FailteButton and ftng-button are the most used design system components, with 7 uses each.',
      '37% of the style values counted use design tokens, across 1 repo. The lowest is shadow, at 0%; the highest is radius, at 60%.',
      'The most-used hardcoded value is #5c5770, written 4 times in 1 repo; the token color.text.muted has the same value.',
      "2 instances (in samples) are unresolved: their component can't be known without running the code.",
      '3 files (in samples) have syntax errors or markup problems. They were still read, but some of their instances may be missing or misread.',
    ]);
    // Before the contents and the tables, with links into the sections, which exist.
    expect(scan.indexOf('id="findings"')).toBeLessThan(scan.indexOf('class="toc"'));
    for (const [, id] of scan.split('id="findings"')[1]!.split('</section>')[0]!.matchAll(/href="#([^"]+)"/g)) expect(scan, id).toContain(`id="${id}"`);
    expect(findings(await read('2026-03-01T093005Z-samples.html'))).toEqual([
      'Button, FailteButton and ftng-button are the most used design system components, with 7 uses each.',
      '37% of the style values counted use design tokens. The lowest is shadow, at 0%; the highest is radius, at 60%.',
      'The most-used hardcoded value is #5c5770, written 4 times; the token color.text.muted has the same value.',
      "2 instances are unresolved: their component can't be known without running the code.",
      '3 files have syntax errors or markup problems. They were still read, but some of their instances may be missing or misread.',
    ]);
  });

  it('draws charts as inline SVG, with their numbers on them and in a text alternative', async () => {
    await scanSamples();
    await report();
    const scan = await read('2026-03-01T093005Z.html');
    expect(scan).toContain('<svg viewBox="0 0 720 ');
    expect(scan).toContain('<title id="tokens-chart-title">Token coverage by category</title>');
    expect(scan).toContain('<desc id="tokens-chart-desc">Color: 50% (18 of 36); Spacing: 29% (10 of 34); Type: 26% (6 of 23); Radius: 60% (6 of 10); Shadow: 0% (0 of 4).</desc>');
    const repo = await read('2026-03-01T093005Z-samples.html');
    expect(repo).toContain('<title id="tokens-part-chart-title">Token coverage by entry</title>');
    expect(repo).toMatch(/<desc id="tokens-part-chart-desc">[^<]*react: 34%[^<]*vue: 56%/);
  });

  it('collapses the detail sections, with their counts in their headings, and opens them without JavaScript', async () => {
    await scanSamples();
    await report();
    const scan = await read('2026-03-01T093005Z.html');
    expect(scan).toContain('<details class="detail repo" id="repo-samples"><summary><h2>Repo: samples</h2></summary>');
    expect(scan).toContain('<details class="detail" id="unresolved-samples"><summary><h3>Unresolved instances <span class="count">(2)</span></h3></summary>');
    expect(scan).toMatch(/<details class="detail" id="instances-samples"><summary><h3>Every instance by component <span class="count">\(80\)<\/span><\/h3><\/summary>/);
    expect(scan).not.toMatch(/<details class="detail[^"]*"[^>]* open/);
    const repo = await read('2026-03-01T093005Z-samples.html');
    for (const [id, title] of [['problems', 'Files with syntax errors or markup problems <span class="count">(3)</span>'], ['unreadable', 'Unreadable files <span class="count">(0)</span>']]) {
      expect(repo).toContain(`<details class="detail" id="${id}"><summary><h2>${title}</h2></summary>`);
    }
  });

  it('passes the accessibility check, every report of the scan', async () => {
    await scanSamples();
    await report();
    const { violations } = await import('../../../site/a11y.mjs');
    for (const file of ['2026-03-01T093005Z.html', '2026-03-01T093005Z-samples.html']) {
      expect(await violations(join(out, 'reports'), file), file).toEqual([]);
    }
  }, 60_000);

  it("gives the repo's report the same sections for that repo, without the summary across repos", async () => {
    await scanSamples();
    await report();
    const page = text(await read('2026-03-01T093005Z-samples.html'));
    expect(page).not.toContain('repos scanned');
    for (const title of ['Most used components', 'Token coverage', 'Unresolved instances', 'Files with syntax errors or markup problems', 'Unreadable files', 'Every instance by component']) {
      expect(page).toContain(title);
    }
    expect(page).toContain('The scan report covers every repo of this scan');
  });

  it('says nothing about what the free CLI does not measure', async () => {
    await scanSamples();
    await report();
    for (const file of ['2026-03-01T093005Z.html', '2026-03-01T093005Z-samples.html']) {
      const page = text(await read(file));
      expect(page, file).not.toMatch(/component share|third-party|drift|latest version|reach|unused|prop usage|team|owner|history/i);
    }
  });

  it('links files and lines to the repo on GitHub, at the scanned commit, inside the samples folder', async () => {
    await scanSamples();
    await report();
    const html = await read('2026-03-01T093005Z-samples.html');
    const snapshot = JSON.parse(await readFile(join(out, 'samples', 'snapshot.json'), 'utf8'));
    if (!repoLinks(snapshot.remoteUrl, snapshot.commit, snapshot.pathInRepo)) return; // A checkout without a GitHub remote.
    expect(html).toContain(`href="https://github.com/failtedesign/hydrometer/blob/${snapshot.commit}/samples/apps/web-react/src/pages/Promo.tsx#L5"`);
    expect(data(html).repos[0].fileBase).toBe(`https://github.com/failtedesign/hydrometer/blob/${snapshot.commit}/samples/`);
  });
});

describe('never overwriting', () => {
  it('writes nothing for a scan already reported, and new reports beside them with --force', async () => {
    await scanSamples();
    await report();
    const first = await read('2026-03-01T093005Z.html');
    const again = await report();
    expect(again.code).toBe(0);
    expect(again.out).toContain('The scan of 1 Mar 2026, 09:30 UTC already has reports, so nothing was written:');
    expect(again.out).toContain('Pass --force to write new ones beside them.');
    expect(await read('2026-03-01T093005Z.html')).toBe(first);

    const forced = await report(['--force']);
    expect(forced.out).toContain('2026-03-01T093005Z-2.html');
    expect(forced.out).toContain('2026-03-01T093005Z-2-samples.html');
    expect(await read('2026-03-01T093005Z.html')).toBe(first);
    expect(existsSync(join(out, 'reports', 'history.json'))).toBe(false);
  });
});

describe('words a client knows', () => {
  it('calls a scanned repo Scanned', async () => {
    const repo = join(tmp, 'shop');
    await writeFiles(repo, {
      [CONFIG_FILE]: { platforms: { react: { packages: ['@failte/ui'] } } },
      'package.json': { name: 'shop', dependencies: { '@failte/ui': '^1.2.0' } },
      'src/App.tsx': "import { Button } from '@failte/ui';\nexport const App = () => <Button />;",
    });
    expect(await runScan([repo, '--out', out], fakeIo(), scanDeps(T1))).toBe(0);
    await report();
    const page = text(await read('2026-03-01T093005Z-shop.html'));
    expect(page).toContain('Status Scanned');
    expect(page).toContain('Button is the most used design system component, with 1 use.');
  });
});

describe('missing numbers', () => {
  it('says why the commit and links are missing', async () => {
    const repo = join(tmp, 'plain');
    await writeFiles(repo, {
      [CONFIG_FILE]: { platforms: { react: { packages: ['@failte/ui'] } } },
      'package.json': { name: 'plain', dependencies: { '@failte/ui': '^1.2.0' } },
      'src/App.tsx': "import { Button } from '@failte/ui';\nexport const App = () => <Button variant=\"solid\" />;",
    });
    expect(await runScan([repo, '--out', out], fakeIo(), scanDeps(T1))).toBe(0);
    await report();
    const page = text(await read('2026-03-01T093005Z-plain.html'));
    expect(page).toContain("Not in a git repo, so the commit is unknown and files aren't linked.");
  });

  it("notes a remote it can't link to", async () => {
    const repo = join(tmp, 'elsewhere');
    await writeFiles(repo, { [CONFIG_FILE]: { platforms: { react: { packages: ['@failte/ui'] } } }, 'src/App.tsx': 'export const App = () => null;' });
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo });
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'init');
    git('remote', 'add', 'origin', 'https://git.example.com/failte/elsewhere.git');
    expect(await runScan([repo, '--out', out], fakeIo(), scanDeps(T1))).toBe(0);
    await report();
    const page = text(await read('2026-03-01T093005Z-elsewhere.html'));
    expect(page).toContain("Files aren't linked: only GitHub, GitLab and Bitbucket remotes are, and this one is https://git.example.com/failte/elsewhere.git.");
    expect(page).toContain('Folder in the repo the root');
  });
});

describe('reading the results folder', () => {
  it('refuses a folder without summary.json, and results of a newer major format', async () => {
    const io = fakeIo();
    expect(await main(['report', join(tmp, 'nothing')], io)).toBe(1);
    expect(io.err()).toContain("doesn't exist. Pass the folder scan wrote its results to.");
    await writeFiles(out, { 'web/snapshot.json': '{}' });
    const none = fakeIo();
    expect(await main(['report', out], none)).toBe(1);
    expect(none.err()).toContain("has no summary.json, so it doesn't hold a scan's results. Run scan with --out");
    await writeFiles(out, { 'summary.json': { schemaVersion: '2.0', scannedAt: T1 } });
    const newer = fakeIo();
    expect(await main(['report', out], newer)).toBe(1);
    expect(newer.err()).toContain('has schemaVersion "2.0", which this version of the scanner can\'t read.');
    await rm(out, { recursive: true });
  });

  it('reports only the repo of the last scan, and scan leaves reports/ alone', async () => {
    const web = join(tmp, 'web');
    const admin = join(tmp, 'admin');
    for (const repo of [web, admin]) await writeFiles(repo, { [CONFIG_FILE]: { platforms: { react: { packages: ['@failte/ui'] } } }, 'src/App.tsx': 'export const App = () => null;' });
    expect(await runScan([admin, '--out', out], fakeIo(), scanDeps(T1))).toBe(0);
    await report();
    expect(await runScan([web, '--out', out], fakeIo(), scanDeps(T2))).toBe(0);
    const second = await report([], T2);
    expect(second.out).toContain('Wrote 2 reports');
    expect(second.out).not.toContain('admin');
    expect(existsSync(join(out, 'reports', '2026-03-01T093005Z-admin.html'))).toBe(true);
  });

  it('parses options', () => {
    expect(parseReportArgs(['out', '--force'])).toEqual({ dir: 'out', force: true, help: false, extension: {} });
    expect(() => parseReportArgs(['a', 'b'])).toThrow('report reads one results folder at a time.');
    expect(() => parseReportArgs(['--nope'])).toThrow('Unknown option for report: --nope');
    expect(stamp('2026-12-15T21:34:54.571Z')).toBe('2026-12-15T213454Z');
    expect(size(900)).toBe('1 KB');
    expect(size(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('links', () => {
  const SHA = 'a1b2c3';
  it('links GitHub, GitLab and Bitbucket from https, ssh and scp-style remotes, pinned to the commit', () => {
    for (const remote of ['https://github.com/failte/web.git', 'git@github.com:failte/web.git', 'ssh://git@github.com/failte/web', 'https://github.com/failte/web/']) {
      expect(fileLink(repoLinks(remote, SHA, '')!, 'src/App.tsx', 12), remote).toBe(`https://github.com/failte/web/blob/${SHA}/src/App.tsx#L12`);
    }
    expect(repoLinks('https://github.com/failte/web.git', SHA, '')!.commit).toBe(`https://github.com/failte/web/commit/${SHA}`);
    const gitlab = repoLinks('git@gitlab.example.com:design/platform/web.git', SHA, '')!;
    expect(gitlab.host).toBe('GitLab');
    expect(fileLink(gitlab, 'src/App.vue', 3)).toBe(`https://gitlab.example.com/design/platform/web/-/blob/${SHA}/src/App.vue#L3`);
    expect(gitlab.commit).toBe(`https://gitlab.example.com/design/platform/web/-/commit/${SHA}`);
    const bitbucket = repoLinks('https://user@bitbucket.org/failte/web.git', SHA, '')!;
    expect(fileLink(bitbucket, 'src/App.tsx', 7)).toBe(`https://bitbucket.org/failte/web/src/${SHA}/src/App.tsx#lines-7`);
    expect(bitbucket.commit).toBe(`https://bitbucket.org/failte/web/commits/${SHA}`);
  });

  it("puts the scanned folder's path in the repo before the file, and encodes each part", () => {
    const links = repoLinks('https://github.com/failte/monorepo.git', SHA, 'samples/')!;
    expect(fileLink(links, 'apps/web/src/My Page.tsx', 4)).toBe(`https://github.com/failte/monorepo/blob/${SHA}/samples/apps/web/src/My%20Page.tsx#L4`);
    expect(fileLink(links, 'apps/web/src/App.tsx')).toBe(`https://github.com/failte/monorepo/blob/${SHA}/samples/apps/web/src/App.tsx`);
  });

  it('gives no links for other hosts, without a commit, or for a remote that is not a URL', () => {
    expect(repoLinks('https://git.example.com/failte/web.git', SHA, '')).toBeUndefined();
    expect(repoLinks('https://notgitlab.com/failte/web.git', SHA, '')).toBeUndefined();
    expect(repoLinks('https://github.com/failte/web.git', null, '')).toBeUndefined();
    expect(repoLinks(null, SHA, '')).toBeUndefined();
    expect(parseRemote('/local/path/web')).toBeUndefined();
    expect(parseRemote('https://github.com/failte')).toBeUndefined();
  });
});

describe('a large repo', () => {
  it('keeps instances as data, drawn when opened, so the page stays small', async () => {
    const lines = Array.from({ length: 400 }, (_, i) => `<Button key={${i}} />`).join('\n');
    const repo = join(tmp, 'big');
    const files: Record<string, unknown> = { [CONFIG_FILE]: { platforms: { react: { packages: ['@failte/ui'] } } } };
    for (let f = 0; f < 50; f++) files[`src/Page${f}.tsx`] = `import { Button } from '@failte/ui';\nexport const P = () => <>\n${lines}\n</>;`;
    await writeFiles(repo, files);
    expect(await runScan([repo, '--out', out], fakeIo(), scanDeps(T1))).toBe(0);
    await report();
    const html = await read('2026-03-01T093005Z-big.html');
    const { groups, files: paths } = data(html);
    expect(groups[0].rows).toHaveLength(20_000);
    // Each file path is stored once, and no instance row is in the HTML until it's drawn.
    expect(paths).toHaveLength(50);
    expect(html.match(/<tr>/g)!.length).toBeLessThan(100);
    expect(Buffer.byteLength(html)).toBeLessThan(1.5 * 1024 * 1024);
  });
});
