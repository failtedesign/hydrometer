// Builds the website: the marketing page and the privacy notice, at homeUrl, and the docs from
// the Markdown in docs/, at docsUrl: a home page, a page per guide, a search page, a sitemap and a
// sample report written from a scan of the sample repos. See docs/website.md.
//
//   node site/build.mjs [--out <dir>]                  builds into site/dist/home and site/dist/docs, or <dir>
//   node site/build.mjs --redirect-to <url> --out <dir>  writes pages that send each docs page to <url>
//
// The product's name, commands and addresses come from packages/cli/brand.json; nothing here names
// the product, so a rename is a rebuild. The brand's look comes from site/brand/, the design system's
// tokens, logos and mascot.

import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, normalize, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(REPO, 'site');

/** A file marked with this, on a line of its own, is left off the site. */
export const EXCLUDE = '<!-- site: exclude -->';
/** The line after this one is left off the site. */
export const EXCLUDE_LINE = '<!-- site: exclude-line -->';
/** A heading after this line is left off the site, with everything under it. */
export const EXCLUDE_SECTION = '<!-- site: exclude-section -->';
/** Comments that mark the Markdown for tools, removed before it's shown. */
const MARKER = /^<!-- (site|audit-guide): .* -->$/;

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** GitHub's anchor for a heading, before duplicates get -1, -2: the same rule the guides' links follow. */
export function slugBase(source) {
  return source.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
}

/** Gives each heading on a page its anchor, numbering repeats as GitHub does. */
function slugger() {
  const seen = new Map();
  return (source) => {
    const base = slugBase(source);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  };
}

/**
 * The Markdown as the site shows it: null when the file is left out; otherwise `text`, without the
 * sections left out and without the marker comments, and `left`, the anchors of the headings left
 * out, as GitHub gives them, so links to them can be shown as plain text.
 */
export function prepare(markdown) {
  const lines = markdown.split('\n');
  const slug = slugger();
  let fenced = false;
  const out = [];
  const left = new Set();
  let skipLevel = 0;
  let starting = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) fenced = !fenced;
    if (!fenced && line.trim() === EXCLUDE) return null;
    const heading = !fenced && /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const id = slug(heading[2]);
      if (skipLevel && !starting && heading[1].length <= skipLevel) skipLevel = 0;
      starting = false;
      if (skipLevel) left.add(id);
    }
    if (!fenced && line.trim() === EXCLUDE_SECTION) {
      const next = lines.slice(i + 1).find((l) => l.trim() !== '');
      const level = next && /^(#{1,6})\s/.exec(next);
      if (!level) throw new Error(`${EXCLUDE_SECTION} must come right before a heading.`);
      skipLevel = level[1].length;
      starting = true;
      continue;
    }
    if (skipLevel) continue;
    if (!fenced && line.trim() === EXCLUDE_LINE) {
      i++;
      continue;
    }
    if (!fenced && MARKER.test(line.trim())) continue;
    out.push(line);
  }
  return { text: out.join('\n'), left };
}

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });

/** Parses a guide into tokens, giving each heading its anchor. */
function parse(text) {
  const tokens = md.parse(text, {});
  const slug = slugger();
  const headings = [];
  tokens.forEach((token, i) => {
    if (token.type !== 'heading_open') return;
    const inline = tokens[i + 1];
    const id = slug(inline.content);
    token.attrSet('id', id);
    headings.push({ level: Number(token.tag.slice(1)), id, text: plainText(inline.children) });
  });
  return { tokens, headings };
}

/** The text of inline tokens, as a reader sees it. */
function plainText(children = []) {
  return children.map((c) => (c.type === 'text' || c.type === 'code_inline' ? c.content : c.type === 'softbreak' ? ' ' : '')).join('');
}

// Code blocks can scroll sideways, so keyboard users must be able to reach them.
md.renderer.rules.fence = (tokens, i) => {
  const token = tokens[i];
  const lang = token.info.trim().split(/\s+/)[0];
  return `<pre tabindex="0"><code${lang ? ` class="language-${escapeHtml(lang)}"` : ''}>${escapeHtml(token.content)}</code></pre>\n`;
};
md.renderer.rules.code_block = (tokens, i) => `<pre tabindex="0"><code>${escapeHtml(tokens[i].content)}</code></pre>\n`;
md.renderer.rules.table_open = () => '<div class="table" tabindex="0">\n<table>\n';
md.renderer.rules.table_close = () => '</table>\n</div>\n';
const defaultLinkOpen = md.renderer.rules.link_open ?? ((tokens, i, options, env, self) => self.renderToken(tokens, i, options));
const defaultLinkClose = md.renderer.rules.link_close ?? ((tokens, i, options, env, self) => self.renderToken(tokens, i, options));
md.renderer.rules.link_open = (tokens, i, ...rest) => (tokens[i].meta?.plain ? '' : defaultLinkOpen(tokens, i, ...rest));
md.renderer.rules.link_close = (tokens, i, ...rest) => (tokens[i].meta?.plain ? '' : defaultLinkClose(tokens, i, ...rest));

/** The guides in docs/, read and parsed: the ones left out have `excluded: true`. */
function readGuides(docsDir) {
  return readdirSync(docsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((file) => {
      const prepared = prepare(readFileSync(join(docsDir, file), 'utf8'));
      if (prepared === null) return { file, excluded: true };
      const { tokens, headings } = parse(prepared.text);
      const title = headings.find((h) => h.level === 1)?.text ?? file;
      const firstParagraph = tokens.findIndex((t) => t.type === 'paragraph_open');
      const description = firstParagraph >= 0 ? plainText(tokens[firstParagraph + 1].children) : '';
      return { file, excluded: false, page: file.replace(/\.md$/, '.html'), tokens, headings, left: prepared.left, title, description };
    });
}

/**
 * Points each link and image at the site: guides at their pages, images at their copies. Links to a
 * guide left off the site, or to a file outside docs/, which visitors can't open while the repo is
 * private, become plain text. Returns the problems: links and anchors that lead nowhere.
 */
function resolveLinks(guide, byFile, docsDir, assets) {
  const problems = [];
  const where = `docs/${guide.file}`;
  const walk = (tokens) => {
    const stack = [];
    for (const token of tokens) {
      if (token.children) walk(token.children);
      if (token.type === 'link_close') {
        token.meta = { plain: stack.pop() };
        continue;
      }
      if (token.type === 'image') {
        const src = token.attrGet('src');
        if (/^[a-z]+:/i.test(src)) continue;
        const target = normalize(join(dirname(join(docsDir, guide.file)), src));
        if (!existsSync(target)) problems.push(`${where}: the image ${src} doesn't exist.`);
        else assets.add(relative(docsDir, target));
        continue;
      }
      if (token.type !== 'link_open') continue;
      const href = token.attrGet('href');
      let plain = false;
      if (/^[a-z]+:/i.test(href)) {
        // An outside site: kept.
      } else if (href.startsWith('#')) {
        if (guide.left.has(href.slice(1))) plain = true;
        else if (!guide.headings.some((h) => h.id === href.slice(1))) problems.push(`${where}: ${href} matches no heading on the page.`);
      } else {
        const [path, anchor] = href.split('#');
        const target = normalize(join(dirname(join(docsDir, guide.file)), path));
        const inDocs = !relative(docsDir, target).startsWith('..');
        const name = relative(docsDir, target);
        if (!inDocs) {
          plain = true;
        } else if (name.endsWith('.md')) {
          const linked = byFile.get(name);
          if (!linked) problems.push(`${where}: ${href} links to ${name}, which doesn't exist.`);
          else if (linked.excluded) plain = true;
          else if (anchor && linked.left.has(anchor)) plain = true;
          else {
            if (anchor && !linked.headings.some((h) => h.id === anchor)) problems.push(`${where}: ${href} matches no heading in ${name}.`);
            token.attrSet('href', `${linked.page}${anchor ? `#${anchor}` : ''}`);
          }
        } else if (!existsSync(target)) {
          problems.push(`${where}: ${href} doesn't exist.`);
        } else {
          assets.add(name);
        }
      }
      if (plain) token.meta = { plain: true };
      stack.push(plain);
    }
  };
  walk(guide.tokens);
  return problems;
}

/** The search index: one entry per section of every page. */
function searchEntries(guide) {
  const entries = [];
  let current = { anchor: '', heading: guide.title, text: [] };
  const push = () => entries.push({ page: guide.page, title: guide.title, anchor: current.anchor, heading: current.heading, text: current.text.join(' ').replace(/\s+/g, ' ').trim() });
  guide.tokens.forEach((token, i) => {
    if (token.type === 'heading_open') {
      if (current.text.length || current.anchor) push();
      current = { anchor: token.attrGet('id'), heading: plainText(guide.tokens[i + 1].children), text: [] };
    } else if (token.type === 'inline' && guide.tokens[i - 1]?.type !== 'heading_open') {
      current.text.push(plainText(token.children));
    } else if (token.type === 'fence' || token.type === 'code_block') {
      current.text.push(token.content);
    }
  });
  push();
  return entries;
}

/** CSS custom properties from the design system's tokens: Light by default, Dark by setting or by the system. */
export function tokensCss(tokens) {
  const all = new Map(tokens.color.tokens.map((t) => [t.name, t.value]));
  const resolveValue = (value, theme) => {
    let v = typeof value === 'object' ? value[theme] : value;
    for (let depth = 0; typeof v === 'string' && /^\{.+\}$/.test(v) && depth < 5; depth++) {
      const ref = all.get(v.slice(1, -1));
      v = typeof ref === 'object' ? ref[theme] : ref;
    }
    return v;
  };
  const vars = (theme, onlyThemed) =>
    tokens.color.tokens
      .filter((t) => !onlyThemed || typeof t.value === 'object')
      .map((t) => `  --${t.name}: ${resolveValue(t.value, theme)};`)
      .concat(tokens.shadow.tokens.map((t) => `  --${t.name}: ${typeof t.value === 'object' ? t.value[theme] : t.value};`))
      .join('\n');
  const fixed = [
    ...Object.entries(tokens.type.families).map(([name, value]) => `  --font-${name}: ${value};`),
    ...[tokens.spacing, tokens.radius, tokens.border, tokens.opacity].flatMap((group) => group.tokens.map((t) => `  --${t.name}: ${t.value};`)),
  ].join('\n');
  return [
    `/* Generated by site/build.mjs from site/brand/tokens.json. */`,
    `:root {\n  color-scheme: light;\n${vars('light', false)}\n${fixed}\n}`,
    `:root[data-theme="dark"] {\n  color-scheme: dark;\n${vars('dark', true)}\n}`,
    `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n    color-scheme: dark;\n${vars('dark', true).replace(/^/gm, '  ')}\n  }\n}`,
    '',
  ].join('\n\n');
}

/** The fonts, served from the site: their files and licenses come from the Fontsource packages. */
const FONTS = [
  { family: 'Inter', pkg: '@fontsource-variable/inter', file: 'inter-latin-wght-normal.woff2', weight: '100 900' },
  { family: 'Bricolage Grotesque', pkg: '@fontsource-variable/bricolage-grotesque', file: 'bricolage-grotesque-latin-wght-normal.woff2', weight: '200 800' },
  { family: 'JetBrains Mono', pkg: '@fontsource/jetbrains-mono', file: 'jetbrains-mono-latin-400-normal.woff2', weight: '400' },
  { family: 'JetBrains Mono', pkg: '@fontsource/jetbrains-mono', file: 'jetbrains-mono-latin-500-normal.woff2', weight: '500' },
];

function copyFonts(out) {
  mkdirSync(join(out, 'fonts'), { recursive: true });
  const faces = [];
  for (const font of FONTS) {
    const dir = join(REPO, 'node_modules', font.pkg);
    copyFileSync(join(dir, 'files', font.file), join(out, 'fonts', font.file));
    copyFileSync(join(dir, 'LICENSE'), join(out, 'fonts', `${font.family.replace(/\s/g, '')}-LICENSE.txt`));
    faces.push(`@font-face {\n  font-family: "${font.family}";\n  font-style: normal;\n  font-display: swap;\n  font-weight: ${font.weight};\n  src: url("../fonts/${font.file}") format("woff2");\n}`);
  }
  return `/* The design system's fonts, served from the site. Licenses are beside them, in fonts/. */\n${faces.join('\n\n')}\n`;
}

/**
 * Scans a copy of samples/, as one repo, and writes its HTML reports, for the home page to link to.
 * Returns the scan report's file name and what the home page shows of the scan.
 */
function sampleReport(out) {
  const cli = join(REPO, 'packages/cli/dist/cli.js');
  if (!existsSync(cli)) throw new Error('The CLI isn\'t built, and the sample report needs it. Run npm run build first.');
  const tmp = mkdtempSync(join(tmpdir(), 'site-sample-'));
  try {
    // A copy, outside git, so the report links to no repo. Named samples, as docs/report.md shows its report.
    const repo = join(tmp, 'samples');
    cpSync(join(REPO, 'samples'), repo, { recursive: true, filter: (from) => !from.startsWith(join(REPO, 'samples', 'expected')) });
    execFileSync(process.execPath, [cli, 'scan', repo, '--out', join(tmp, 'results')], { stdio: 'pipe' });
    execFileSync(process.execPath, [cli, 'report', join(tmp, 'results')], { stdio: 'pipe' });
    const reports = join(tmp, 'results', 'reports');
    mkdirSync(join(out, 'sample-report'), { recursive: true });
    const files = readdirSync(reports).filter((file) => file.endsWith('.html'));
    for (const file of files) copyFileSync(join(reports, file), join(out, 'sample-report', file));
    const snapshot = readJson(join(tmp, 'results', 'samples', 'snapshot.json'));
    // The scan report is the one not named after the repo.
    const file = files.find((f) => !f.endsWith('-samples.html'));
    const instances = Object.values(snapshot.instances).reduce((sum, bySource) => sum + (bySource.ds ?? 0), 0);
    let top;
    for (const [entry, uses] of Object.entries(snapshot.components)) {
      for (const [name, count] of Object.entries(uses)) if (!top || count > top.uses) top = { name, entry, uses: count };
    }
    const coverage = snapshot.tokenCoverage?.measured ? snapshot.tokenCoverage.repo.all.coverage : null;
    return { file, instances, platforms: Object.keys(snapshot.instances).length, top, coverage };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** What the home pages show without a sample scan. */
const NO_SAMPLE = { file: 'none.html', instances: 0, platforms: 0, top: undefined, coverage: null };

/** The home pages' numbers from the sample scan. */
function sampleMetrics(sample) {
  return `<ul class="metrics">
    <li><span class="metric">${sample.instances}</span> uses of design system components, each with its file and line</li>
    <li><span class="metric">${sample.platforms}</span> platforms in one repo</li>
    ${sample.top ? `<li><span class="metric">${escapeHtml(sample.top.name)}</span> is the most used component, with ${sample.top.uses} uses</li>` : ''}
    ${sample.coverage === null ? '' : `<li><span class="metric">${Math.round(sample.coverage * 100)}%</span> of the style values use design tokens</li>`}
  </ul>`;
}

/** The brand's files the pages use: the logos for each theme, the icon and the mascot. */
function brandFiles() {
  const { description: _description, ...files } = readJson(join(SITE, 'brand/site.json'));
  return files;
}


/**
 * The page around a guide, the docs' home page or a marketing page. `nav` is null on home pages.
 * `root` is where the page's own files are, from the page. `head` is added to the head, and `footer`
 * is the footer's content. `search` adds the docs' search form.
 */
function layout({ brand, files, title, description, body, nav, footer, wide = false, root = '', head = '', search = true }) {
  const pageTitle = title === brand.name ? brand.name : `${title} · ${brand.name}`;
  return `<!DOCTYPE html>
<html lang="en" class="no-js">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'">
<title>${escapeHtml(pageTitle)}</title>
<meta name="description" content="${escapeHtml(description)}">
${head}<link rel="icon" href="${root}${files.icon}" type="image/svg+xml">
<link rel="stylesheet" href="${root}assets/fonts.css">
<link rel="stylesheet" href="${root}assets/tokens.css">
<link rel="stylesheet" href="${root}assets/site.css">
<script src="${root}assets/theme.js"></script>
</head>
<body>
<a class="skip" href="#content">Skip to content</a>
<header class="site-header">
  <a class="brand" href="index.html">
    <img class="logo logo-light" src="${root}${files.wordmarkLight}" alt="${escapeHtml(brand.name)}" width="160" height="40">
    <img class="logo logo-dark" src="${root}${files.wordmarkDark}" alt="${escapeHtml(brand.name)}" width="160" height="40">
  </a>
${
  search
    ? `  <form class="search-form" role="search" action="search.html" method="get">
    <label class="visually-hidden" for="search-q">Search the docs</label>
    <input id="search-q" type="search" name="q" placeholder="Search the docs" autocomplete="off">
    <button type="submit">Search</button>
  </form>
`
    : ''
}  <div id="theme-slot"></div>
</header>
<div class="${nav ? 'with-nav' : 'no-nav'}${wide ? ' wide' : ''}">
${nav ?? ''}
<main id="content" tabindex="-1">
${body}
</main>
</div>
<footer class="site-footer">
  ${footer}
</footer>
</body>
</html>
`;
}

/** Search results pages are left out of search engines; every other page has its canonical address. */
const NOINDEX = '<meta name="robots" content="noindex">\n';
const canonicalLink = (url) => `<link rel="canonical" href="${escapeHtml(url)}">\n`;

/** A sitemap of the given pages, for search engines. */
function sitemap(base, pages) {
  const urls = pages.map((p) => `  <url><loc>${escapeHtml(base + (p === 'index.html' ? '' : p))}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** The docs' footer: the docs' own links, and the marketing site's privacy notice. */
const docsFooter = (brand) =>
  `<p>${escapeHtml(brand.name)} is free to use under the MIT license, and every feature in it at the launch stays free. <a href="install.html">Install ${escapeHtml(brand.name)}</a> · <a href="audit-guide.html">Run an audit</a> · <a href="${escapeHtml(brand.homeUrl)}privacy.html">Privacy notice</a></p>`;

/** The navigation: nav.json's groups, with any guide it doesn't list under the last group. */
function navigation(guides, navConfig, current) {
  const included = guides.filter((g) => !g.excluded);
  const listed = new Set(navConfig.groups.flatMap((g) => g.pages));
  const groups = navConfig.groups.map((g) => ({ title: g.title, pages: g.pages.map((p) => included.find((x) => x.file === p)).filter(Boolean) }));
  const unlisted = included.filter((g) => !listed.has(g.file));
  groups.at(-1).pages.push(...unlisted);
  const items = groups
    .map((group, i) => {
      const links = group.pages
        .map((g) => `<li><a href="${g.page}"${g.page === current ? ' aria-current="page"' : ''}>${escapeHtml(g.title)}</a></li>`)
        .join('\n');
      return `<p class="nav-group" id="nav-group-${i}">${escapeHtml(group.title)}</p>\n<ul aria-labelledby="nav-group-${i}">\n${links}\n</ul>`;
    })
    .join('\n');
  return { html: `<nav class="site-nav" aria-label="Guides">\n${items}\n</nav>`, groups };
}

/** The home page's content, from brand.json and the sample scan. */
function homeBody(brand, files, sample) {
  const cmd = brand.commands[0];
  return `<section class="hero">
  <div class="hero-text">
    <h1>Take a reading of your design system</h1>
    <p class="lead">${escapeHtml(brand.name)} scans your repos and reports how a design system is really used: every use of its components, the file and line it's on and the props it's given, and how much of the styling uses its tokens. React, React Native, Vue, Angular and web components.</p>
    <p class="cta"><a class="button" href="audit-guide.html">Run your first audit</a> <a class="button secondary" href="sample-report/${escapeHtml(sample.file)}">See a sample report</a></p>
  </div>
  <img class="hero-art" src="${files.mascotHero}" alt="" width="240" height="240">
</section>

<section aria-labelledby="install">
  <h2 id="install">Install</h2>
  <pre tabindex="0"><code>npm install -g ${escapeHtml(brand.npmPackage)}</code></pre>
  <p>Node 22 or later. Or run it without installing, with <code>npx ${escapeHtml(brand.npmPackage)}</code>. Every version is published with signed provenance; see <a href="install.html">Install ${escapeHtml(brand.name)}</a>. Then set up a repo and scan it:</p>
  <pre tabindex="0"><code>${escapeHtml(cmd)} init --dir path/to/repo
${escapeHtml(cmd)} scan path/to/repo
${escapeHtml(cmd)} report scan-results</code></pre>
</section>

<section aria-labelledby="sample">
  <h2 id="sample">A sample report</h2>
  <p>This is a scan of a small sample repo with an app on each platform, using a design system called <code>@failte</code>:</p>
  ${sampleMetrics(sample)}
  <p><a href="sample-report/${escapeHtml(sample.file)}">Open the sample report</a>. It's the same HTML file you'd send a client: one file that works offline.</p>
</section>

<section aria-labelledby="measures">
  <h2 id="measures">What it measures</h2>
  <ul>
    <li><strong>Every use:</strong> each use of a design system component, with its file, line and the props passed. See <a href="scan.html#instancesjsonl"><code>instances.jsonl</code></a>.</li>
    <li><strong>The most used components:</strong> the uses of each component, on each platform. See <a href="scan.html#snapshotjson"><code>snapshot.json</code></a>.</li>
    <li><strong>Token coverage:</strong> how much of the styling uses the design tokens, and the token to use for each hardcoded value. See <a href="tokens.html">Measure token coverage</a>.</li>
    <li><strong>Versions:</strong> the version of each design system package every app has installed. See <a href="scan.html#versions">Versions</a>.</li>
  </ul>
  <p>It reads the files on your machine. It never runs the code or sends it anywhere. See <a href="scan.html#working-offline">Working offline</a>.</p>
</section>
`;
}

function searchBody() {
  return `<article>
<h1>Search</h1>
<p class="needs-js">Search needs JavaScript. Every guide is listed in the navigation.</p>
<form class="search-page-form" action="search.html" method="get">
  <label for="search-page-q">Search the docs</label>
  <input id="search-page-q" type="search" name="q" autocomplete="off">
  <button type="submit">Search</button>
</form>
<p id="search-status" role="status"></p>
<ol id="search-results" class="search-results"></ol>
</article>
<script src="search-index.js"></script>
<script src="assets/search.js"></script>`;
}

/** A page that sends visitors on to the same page at `to`. */
export function redirectPage(to, page, brandName) {
  const url = to + (page === 'index.html' ? '' : page);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=${escapeHtml(url)}">
<link rel="canonical" href="${escapeHtml(url)}">
<title>Moved · ${escapeHtml(brandName)}</title>
</head>
<body>
<main>
<h1>This page has moved</h1>
<p>The ${escapeHtml(brandName)} docs are now at <a href="${escapeHtml(url)}">${escapeHtml(url)}</a>.</p>
</main>
</body>
</html>
`;
}

/** Both addresses must end with /, as every page's address is one of them followed by a file name. */
function checkUrls(brand) {
  for (const key of ['docsUrl', 'homeUrl']) if (!brand[key]?.endsWith('/')) throw new Error(`${key} in brand.json must end with /.`);
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(brand.repoUrl ?? '')) throw new Error('repoUrl in brand.json must be the repo\'s GitHub address, such as https://github.com/owner/repo, with no / at the end.');
}

function copyInto(out, from, asset) {
  mkdirSync(dirname(join(out, asset)), { recursive: true });
  copyFileSync(join(from, asset), join(out, asset));
}

/**
 * Writes the design system into `dir`: the brand's logos and mascot, the fonts, the tokens, the
 * stylesheet and the theme switch, plus `scripts` from site/assets. Returns the brand's files.
 */
function writeLook(dir, scripts = []) {
  mkdirSync(join(dir, 'assets'), { recursive: true });
  const files = brandFiles();
  // The brand's files are always the repo's own, whichever docs are built.
  for (const asset of Object.values(files)) copyInto(dir, join(REPO, 'docs'), asset);
  writeFileSync(join(dir, 'assets/fonts.css'), copyFonts(dir));
  writeFileSync(join(dir, 'assets/tokens.css'), tokensCss(readJson(join(SITE, 'brand/tokens.json'))));
  for (const file of ['site.css', 'theme.js', ...scripts]) copyFileSync(join(SITE, 'assets', file), join(dir, 'assets', file));
  return files;
}

/**
 * Builds the docs into `out`. Throws, naming every problem, when a link or an anchor between pages
 * leads nowhere. Returns the pages written.
 */
export function build({ out = join(SITE, 'dist/docs'), docsDir = join(REPO, 'docs'), brand = readJson(join(REPO, 'packages/cli/brand.json')), sample = true } = {}) {
  checkUrls(brand);
  const guides = readGuides(docsDir);
  const byFile = new Map(guides.map((g) => [g.file, g]));
  const assets = new Set();
  const problems = guides.filter((g) => !g.excluded).flatMap((g) => resolveLinks(g, byFile, docsDir, assets));
  if (problems.length > 0) throw new Error(`The site has ${problems.length} broken link${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  ${p}`).join('\n')}`);

  rmSync(out, { recursive: true, force: true });
  for (const asset of assets) copyInto(out, docsDir, asset);
  const files = writeLook(out, ['search.js']);

  const navConfig = readJson(join(SITE, 'nav.json'));
  const pages = [];
  for (const guide of guides.filter((g) => !g.excluded)) {
    const nav = navigation(guides, navConfig, guide.page);
    const body = `<article>\n${md.renderer.render(guide.tokens, md.options, {})}</article>`;
    writeFileSync(join(out, guide.page), layout({ brand, files, title: guide.title, description: guide.description, body, nav: nav.html, head: canonicalLink(brand.docsUrl + guide.page), footer: docsFooter(brand) }));
    pages.push(guide.page);
  }

  const sampleScan = sample ? sampleReport(out) : NO_SAMPLE;
  const description = `${brand.name} measures how a design system is used across React, React Native, Vue, Angular and web components.`;
  writeFileSync(join(out, 'index.html'), layout({ brand, files, title: brand.name, description, body: homeBody(brand, files, sampleScan), nav: null, wide: true, head: canonicalLink(brand.docsUrl), footer: docsFooter(brand) }));
  writeFileSync(join(out, 'search.html'), layout({ brand, files, title: 'Search', description: `Search the ${brand.name} docs.`, body: searchBody(), nav: navigation(guides, navConfig, 'search.html').html, head: NOINDEX, footer: docsFooter(brand) }));
  pages.unshift('index.html');
  // The search page is left out of the sitemap, as search engines are asked to leave it out.
  writeFileSync(join(out, 'sitemap.xml'), sitemap(brand.docsUrl, pages));
  pages.push('search.html');

  const index = guides.filter((g) => !g.excluded).flatMap(searchEntries);
  writeFileSync(join(out, 'search-index.js'), `// Generated by site/build.mjs: one entry per section of every page.\nwindow.SEARCH_INDEX = ${JSON.stringify(index)};\n`);
  const built = checkSite(out).filter((p) => sample || !p.includes('sample-report/'));
  if (built.length > 0) throw new Error(`The built site has ${built.length} broken link${built.length === 1 ? '' : 's'}:\n${built.map((p) => `  ${p}`).join('\n')}`);
  return { pages, excluded: guides.filter((g) => g.excluded).map((g) => g.file), sample: sampleScan };
}

/** The folder the marketing pages keep their own files in, so it can be replaced without touching what's beside them. */
export const HOME_ASSETS = 'site-assets';

/** Fills in {{key}} placeholders. */
const fill = (text, values) => text.replace(/\{\{(\w+)\}\}/g, (match, key) => (key in values ? values[key] : match));

/** The privacy notice's settings: who holds the details given before the launch, and when the notice changed. */
export function readPrivacy(path = join(SITE, 'home/privacy.json')) {
  return readJson(path);
}

/** The marketing page: what the product measures, who it's for, a sample report and how to start. */
function marketingBody(brand, files, sample) {
  const report = `${HOME_ASSETS}/sample-report/${escapeHtml(sample.file)}`;
  return `<section class="hero">
  <div class="hero-text">
    <h1>Take a reading of your design system</h1>
    <p class="lead">${escapeHtml(brand.name)} scans your repos and reports how a design system is really used: every use of its components, the file and line it's on and the props it's given, and how much of the styling uses its tokens. React, React Native, Vue, Angular and web components.</p>
    <p class="cta"><a class="button" href="${escapeHtml(brand.docsUrl)}install.html">Install</a> <a class="button secondary" href="${report}">See a sample report</a></p>
  </div>
  <img class="hero-art" src="${HOME_ASSETS}/${files.mascotHero}" alt="" width="240" height="240">
</section>

<section aria-labelledby="measures">
  <h2 id="measures">What it measures</h2>
  <ul>
    <li><strong>Every use:</strong> each use of a design system component, with its file, line and the props passed.</li>
    <li><strong>The most used components:</strong> the uses of each component, on each platform.</li>
    <li><strong>Token coverage:</strong> how much of the styling uses the design tokens, and the token to use for each hardcoded value.</li>
    <li><strong>Versions:</strong> the version of each design system package every app has installed.</li>
  </ul>
</section>

<section aria-labelledby="who">
  <h2 id="who">Who it's for</h2>
  <ul>
    <li><strong>Consultants</strong> running a design system audit: scan a client's repo in a working session and hand over an HTML report that works offline.</li>
    <li><strong>Design system leads</strong> who need to show adoption: where each component is used, and how much of the styling uses the tokens.</li>
    <li><strong>Engineering leads and product managers</strong> planning the work: the hardcoded values to move to tokens, with the token to use for each.</li>
  </ul>
</section>

<section aria-labelledby="sample">
  <h2 id="sample">A sample report</h2>
  <p>This is a scan of a small sample repo with an app on each platform, using a design system called <code>@failte</code>:</p>
  ${sampleMetrics(sample)}
  <p><a href="${report}">Open the sample report</a>. It's the same HTML file you'd send a client: one file that works offline.</p>
</section>

<section aria-labelledby="private">
  <h2 id="private">Your code stays yours</h2>
  <p>${escapeHtml(brand.name)} reads the files on your machine. It never runs your code or sends it anywhere.</p>
</section>

<section aria-labelledby="start">
  <h2 id="start">Get started</h2>
  <p>${escapeHtml(brand.name)} is free and open source, under the MIT license. It needs Node 22 or later:</p>
  <pre tabindex="0"><code>npx ${escapeHtml(brand.npmPackage)} init --dir path/to/repo
npx ${escapeHtml(brand.npmPackage)} scan path/to/repo
npx ${escapeHtml(brand.npmPackage)} report scan-results</code></pre>
  <p><a href="${escapeHtml(brand.docsUrl)}audit-guide.html">Run your first audit</a> with the guide, or <a href="${escapeHtml(brand.docsUrl)}">read the docs</a>. The code is on <a href="${escapeHtml(brand.repoUrl)}">GitHub</a>, with <a href="${escapeHtml(brand.repoUrl)}/discussions">Discussions</a> for questions and ideas.</p>
</section>
`;
}

/** The marketing pages' footer. */
const homeFooter = () => '<p><a href="privacy.html">Privacy notice</a> · This site sets no cookies and does no tracking.</p>';

/**
 * Builds the marketing site into `out`: the marketing page, the privacy notice,
 * and, in site-assets/, the design system's files and the sample report. Throws when a link leads
 * nowhere. Returns the pages written.
 */
export function buildHome({ out = join(SITE, 'dist/home'), brand = readJson(join(REPO, 'packages/cli/brand.json')), privacy = readPrivacy(), sample = true } = {}) {
  checkUrls(brand);
  rmSync(out, { recursive: true, force: true });
  const assets = join(out, HOME_ASSETS);
  const files = writeLook(assets);
  const sampleScan = sample ? sampleReport(assets) : NO_SAMPLE;
  const common = { brand, files, nav: null, root: `${HOME_ASSETS}/`, search: false, footer: homeFooter(), wide: true };
  const canonical = (page) => `<link rel="canonical" href="${escapeHtml(brand.homeUrl + (page === 'index.html' ? '' : page))}">\n`;

  const description = `${brand.name} measures how a design system is used across React, React Native, Vue, Angular and web components. Free and open source.`;
  writeFileSync(join(out, 'index.html'), layout({ ...common, title: brand.name, description, body: marketingBody(brand, files, sampleScan), head: canonical('index.html') }));

  const notice = fill(readFileSync(join(SITE, 'home/privacy.md'), 'utf8'), {
    name: brand.name,
    controller: privacy.controller.name,
    email: privacy.controller.email,
    changed: privacy.changed,
    deleted: privacy.deleted,
  });
  const { tokens } = parse(notice);
  writeFileSync(
    join(out, 'privacy.html'),
    layout({ ...common, title: 'Privacy notice', description: `What the ${brand.name} site does with personal details: it collects none.`, body: `<article>\n${md.renderer.render(tokens, md.options, {})}</article>`, head: canonical('privacy.html') }),
  );

  const pages = ['index.html', 'privacy.html'];
  const problems = checkSite(out).filter((p) => sample || !p.includes('sample-report/'));
  if (problems.length > 0) throw new Error(`The marketing site has ${problems.length} broken link${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  return { pages, sample: sampleScan };
}

/**
 * Checks the built pages: every link, image, script and stylesheet that points within the site must
 * lead to a file that exists, and an anchor to an id on that page. Returns the problems.
 */
export function checkSite(out) {
  const pages = readdirSync(out).filter((f) => f.endsWith('.html'));
  const ids = new Map();
  const idsOf = (file) => {
    if (!ids.has(file)) ids.set(file, new Set([...readFileSync(join(out, file), 'utf8').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])));
    return ids.get(file);
  };
  const problems = [];
  for (const page of pages) {
    const html = readFileSync(join(out, page), 'utf8');
    for (const [, attr, value] of html.matchAll(/\s(href|src)="([^"]*)"/g)) {
      if (/^[a-z]+:/i.test(value) || value === '') continue;
      const [path, anchor] = value.split('#');
      const target = path === '' ? page : path;
      if (!existsSync(join(out, target))) {
        problems.push(`${page}: ${attr}="${value}" leads to a file that doesn't exist.`);
      } else if (anchor && target.endsWith('.html') && !target.startsWith('sample-report/') && !idsOf(target).has(anchor)) {
        problems.push(`${page}: ${attr}="${value}" matches no id in ${target}.`);
      }
    }
  }
  return problems;
}

/** Writes a page at each of the site's addresses that sends visitors to the same page at `to`. */
export function buildRedirects({ out, to, docsDir = join(REPO, 'docs'), brand = readJson(join(REPO, 'packages/cli/brand.json')) }) {
  if (!to.endsWith('/')) throw new Error('--redirect-to must end with /.');
  const pages = ['index.html', 'search.html', ...readGuides(docsDir).filter((g) => !g.excluded).map((g) => g.page)];
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const page of pages) writeFileSync(join(out, page), redirectPage(to, page, brand.name));
  return pages;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  try {
    const to = option('--redirect-to');
    if (to) {
      const out = option('--out');
      if (!out) throw new Error('--redirect-to needs --out <dir>.');
      const pages = buildRedirects({ out: resolve(out), to });
      console.log(`Wrote ${pages.length} pages to ${out} that send visitors to ${to}.`);
    } else {
      const out = resolve(option('--out') ?? join(SITE, 'dist'));
      const home = buildHome({ out: join(out, 'home') });
      console.log(`Built the marketing site's ${home.pages.length} pages into ${relative(process.cwd(), join(out, 'home'))}.`);
      const { pages, excluded } = build({ out: join(out, 'docs') });
      console.log(`Built ${pages.length} docs pages into ${relative(process.cwd(), join(out, 'docs'))}, leaving out ${excluded.join(', ')}.`);
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

