import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { brand } from '../src/brand.js';
import { HOME_ASSETS, build, buildHome, buildRedirects, checkSite, prepare, readPrivacy, slugBase, tokensCss } from '../../../site/build.mjs';
import { sitePages, violations } from '../../../site/a11y.mjs';

// The website: the docs, built from docs/, and the marketing page with the privacy notice.
// Built by site/build.mjs, published by publish-site.yml.

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(path, 'utf8');
const readJson = (path: string) => JSON.parse(read(path));

describe('prepare', () => {
  it('leaves out a file marked to be left out', () => {
    expect(prepare('# Title\n\n<!-- site: exclude -->\n\nText')).toBeNull();
  });

  it('leaves out a marked section up to the next heading of its level, and gives its anchors', () => {
    const md = ['# Page', '## Keep', 'a', '<!-- site: exclude-section -->', '## Maintainers', 'b', '### Setup', 'c', '## After', 'd'].join('\n');
    const { text, left } = prepare(md)!;
    expect(text).toBe(['# Page', '## Keep', 'a', '## After', 'd'].join('\n'));
    expect([...left]).toEqual(['maintainers', 'setup']);
  });

  it('leaves out the line after an exclude-line marker, drops the markers, and leaves code blocks alone', () => {
    const md = ['# Page', '<!-- site: exclude-line -->', '- [Maintainers](#maintainers)', '- [Use](#use)', '<!-- audit-guide: run -->', '```console', '<!-- site: exclude -->', '```'].join('\n');
    expect(prepare(md)!.text).toBe(['# Page', '- [Use](#use)', '```console', '<!-- site: exclude -->', '```'].join('\n'));
  });

  it('gives headings the anchors GitHub gives them', () => {
    expect(slugBase('Set up a repo with `tool init`')).toBe('set-up-a-repo-with-tool-init');
    expect(slugBase('`summary.json`')).toBe('summaryjson');
  });
});

describe('links between pages', () => {
  let tmp: string;
  beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'site-links-'));
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  // The header and home page link to these, so every site has them.
  const BASE = {
    'audit-guide.md': '# Audit',
    'install.md': '# Install',
    'scan.md': '# Scan\n\n## `instances.jsonl`\n\n## `snapshot.json`\n\n## Versions\n\n## Working offline',
    'tokens.md': '# Tokens',
  };
  const site = (docs: Record<string, string>) => {
    const dir = mkdtempSync(join(tmp, 'docs-'));
    for (const [file, text] of Object.entries({ ...BASE, ...docs })) writeFileSync(join(dir, file), text);
    const out = join(dir, 'out');
    build({ docsDir: dir, out, sample: false });
    return (page: string) => read(join(out, page));
  };

  it('fails, naming each, on a link to a missing guide, heading or image', () => {
    expect(() => site({ 'a.md': '# A\n\n[x](b.md) [y](c.md#nope) [z](#none) ![i](images/none.png)', 'c.md': '# C\n\n## Yes' })).toThrow(
      'The site has 4 broken links:\n  docs/a.md: b.md links to b.md, which doesn\'t exist.\n  docs/a.md: c.md#nope matches no heading in c.md.\n  docs/a.md: #none matches no heading on the page.\n  docs/a.md: the image images/none.png doesn\'t exist.',
    );
  });

  it('points links at pages, and shows links into the private repo, or to what is left off, as plain text', () => {
    const page = site({
      'a.md': '# A\n\n[B](b.md#yes) [samples](../samples/README.md) [stories](stories.md) [secret](b.md#secret) [npm](https://docs.npmjs.com/)',
      'b.md': '# B\n\n## Yes\n\n<!-- site: exclude-section -->\n## Secret\n',
      'stories.md': '# Stories\n\n<!-- site: exclude -->\n',
    });
    const html = page('a.html');
    expect(html).toContain('<a href="b.html#yes">B</a>');
    expect(html).toContain(' samples stories secret <a href="https://docs.npmjs.com/">npm</a>');
    expect(page('b.html')).not.toContain('Secret');
  });

  it('lists a guide that nav.json doesn\'t name under the last group', () => {
    const page = site({ 'brand-new.md': '# Brand new guide' });
    const nav = page('install.html').split('<nav')[1]!.split('</nav>')[0]!;
    const groups = nav.split('<p class="nav-group"');
    expect(groups.at(-1)).toContain('<a href="brand-new.html">Brand new guide</a>');
  });
});

describe('the site', () => {
  let out: string;
  let built: ReturnType<typeof build>;
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'site-'));
    built = build({ out });
  }, 120_000);
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  const guides = readdirSync(join(REPO, 'docs')).filter((f) => f.endsWith('.md'));
  const page = (name: string) => read(join(out, name));

  it('has a page for every guide but those left out, a home page and a search page', () => {
    expect(built.excluded.sort()).toEqual(['expected-results.md', 'releasing.md', 'rename.md', 'website.md']);
    const expected = guides.filter((g) => !built.excluded.includes(g)).map((g) => g.replace(/\.md$/, '.html'));
    expect(built.pages.sort()).toEqual([...expected, 'index.html', 'search.html'].sort());
    expect(page('audit-guide.html')).toContain('<h1 id="run-a-design-system-audit">Run a design system audit</h1>');
  });

  it('leaves out config.md\'s "Publishing the schema", and every line that points to it', () => {
    expect(page('config.html')).not.toMatch(/Publishing the schema|publishing-the-schema/);
    expect(read(join(REPO, 'docs/config.md'))).toContain('## Publishing the schema');
  });

  it('lists every page in the navigation', () => {
    const nav = page('scan.html').split('<nav')[1]!.split('</nav>')[0]!;
    for (const p of built.pages.filter((x) => x !== 'index.html' && x !== 'search.html')) expect(nav).toContain(`href="${p}"`);
    expect(nav).toContain('<a href="scan.html" aria-current="page">');
  });

  it('gives the home page what it measures, the install command, the audit guide and a sample report', () => {
    const home = page('index.html');
    expect(home).toContain(`npm install -g ${brand.npmPackage}`);
    expect(home).toContain(`npx ${brand.npmPackage}`);
    expect(home).not.toMatch(/package is private|#register/);
    expect(home).toContain('href="audit-guide.html"');
    expect(home).toContain('What it measures');
    expect(home).toContain(`href="sample-report/${built.sample.file}"`);
    expect(existsSync(join(out, 'sample-report', built.sample.file))).toBe(true);
    expect(home).toContain(`<span class="metric">${built.sample.instances}</span> uses of design system components`);
    expect(home).toContain('<span class="metric">5</span> platforms in one repo');
    expect(home).not.toMatch(/component share|reach|drift/i);
  });

  it('writes the key findings that docs/report.md shows for the sample repo', () => {
    const report = read(join(out, 'sample-report', built.sample.file));
    const findings = [.../<section class="findings" id="findings">([\s\S]*?)<\/section>/.exec(report)![1]!.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) =>
      m[1]!.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(),
    );
    const guide = read(join(REPO, 'docs/report.md'));
    const block = /### Key findings[\s\S]*?```text\n([\s\S]*?)\n```/.exec(guide)![1]!;
    expect(findings).toEqual(block.split('\n'));
  });

  it('takes the name, commands, package and address from brand.json, so a rename is a rebuild', () => {
    const renamed = { ...brand, name: 'Gauge', commands: ['gauge', 'gg'], npmPackage: '@gauge/gauge', docsUrl: 'https://docs.example.com/gauge/', homeUrl: 'https://example.com/gauge/' };
    const other = mkdtempSync(join(tmpdir(), 'site-renamed-'));
    try {
      build({ out: other, brand: renamed, sample: false });
      const home = read(join(other, 'index.html'));
      expect(home).toContain('<title>Gauge</title>');
      expect(home).toContain('npm install -g @gauge/gauge');
      expect(home).toContain('gauge scan path/to/repo');
      expect(home).toContain('<a href="https://example.com/gauge/privacy.html">Privacy notice</a>');
      expect(read(join(other, 'scan.html'))).toContain(' · Gauge</title>');
      // Only the guides' own text names the product: the rename script keeps that in step.
      const layoutOnly = home.replace(/<main[\s\S]*<\/main>/, '');
      expect(layoutOnly).not.toContain(brand.name);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  }, 60_000);

  it('has no link, image, script or stylesheet that leads nowhere', () => {
    expect(checkSite(out)).toEqual([]);
  });

  it('loads nothing from anywhere else: fonts, scripts and styles are the site\'s own', () => {
    for (const p of built.pages) {
      const html = page(p);
      expect(html, p).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none';`);
      expect(html.match(/<(script|link|img)\b[^>]*\s(src|href)="[a-z]+:/gi)?.filter((tag) => !tag.includes('rel="canonical"')) ?? [], p).toEqual([]);
    }
    const fonts = read(join(out, 'assets/fonts.css'));
    for (const family of ['Inter', 'Bricolage Grotesque', 'JetBrains Mono']) expect(fonts).toContain(`font-family: "${family}"`);
    for (const [, file] of fonts.matchAll(/url\("\.\.\/fonts\/([^"]+)"\)/g)) expect(existsSync(join(out, 'fonts', file!))).toBe(true);
    expect(readdirSync(join(out, 'fonts')).filter((f) => f.endsWith('-LICENSE.txt'))).toHaveLength(3);
    expect(read(join(out, 'assets/search.js'))).not.toMatch(/https?:\/\//);
  });

  it('uses the design system\'s tokens, with Light by default and Dark by setting or by the system', () => {
    const css = page('assets/tokens.css');
    expect(css).toContain('--bg-canvas: #F6F1FF;');
    expect(css).toMatch(/:root\[data-theme="dark"\] \{[^}]*--bg-canvas: #130B22;/);
    expect(css).toContain('@media (prefers-color-scheme: dark)');
    expect(css).toContain('--font-display: "Bricolage Grotesque"');
    expect(tokensCss(readJson(join(REPO, 'site/brand/tokens.json')))).toBe(css);
    for (const p of built.pages) expect(page(p), p).toMatch(/<img class="logo logo-light"[^>]*>\s*<img class="logo logo-dark"/);
  });

  it('indexes every section of every guide for search', () => {
    const source = page('search-index.js');
    const index = JSON.parse(source.slice(source.indexOf('=') + 1).trim().replace(/;$/, '')) as { page: string; anchor: string; heading: string }[];
    for (const p of built.pages.filter((x) => x !== 'index.html' && x !== 'search.html')) expect(index.some((e) => e.page === p), p).toBe(true);
    expect(index).toContainEqual(expect.objectContaining({ page: 'scan.html', anchor: 'versions', heading: 'Versions' }));
  });

  it('reads in full without JavaScript, which only search needs', () => {
    for (const p of built.pages.filter((x) => x !== 'search.html')) {
      const html = page(p);
      // The content is in the page as sent; the scripts only switch the theme and show search.
      expect(html.split('<main')[1]!.length, p).toBeGreaterThan(500);
      expect([...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]), p).toEqual(['assets/theme.js']);
    }
    expect(page('assets/site.css')).toContain('.no-js .search-form, .no-js .search-page-form { display: none; }');
  });

  it('passes the accessibility check on every page, and on the sample report', async () => {
    const problems: string[] = [];
    for (const p of sitePages(out)) problems.push(...(await violations(out, p)).map((v: string) => `${p}: ${v}`));
    expect(problems).toEqual([]);
  }, 120_000);
});

describe('the docs, listed for search engines', () => {
  let out: string;
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'site-listed-'));
    build({ out, sample: false });
  }, 60_000);
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('gives every page its canonical address, and lists them in a sitemap, apart from search results', () => {
    const pages = readdirSync(out).filter((f) => f.endsWith('.html'));
    const map = read(join(out, 'sitemap.xml'));
    for (const p of pages) {
      const html = read(join(out, p));
      const url = `${brand.docsUrl}${p === 'index.html' ? '' : p}`;
      if (p === 'search.html') {
        expect(html, p).toContain('<meta name="robots" content="noindex">');
        expect(map).not.toContain(url);
        continue;
      }
      expect(html, p).not.toContain('noindex');
      expect(html, p).toContain(`<link rel="canonical" href="${url}">`);
      expect(map, p).toContain(`<loc>${url}</loc>`);
    }
  });

  it('says nothing about the package being private, or registering interest', () => {
    for (const p of readdirSync(out).filter((f) => f.endsWith('.html'))) {
      expect(read(join(out, p)), p).not.toMatch(/package is private|register your interest|#register/i);
    }
  });

  it('links every page to the privacy notice', () => {
    for (const p of readdirSync(out).filter((f) => f.endsWith('.html'))) {
      expect(read(join(out, p)).split('<footer')[1], p).toContain(`<a href="${brand.homeUrl}privacy.html">Privacy notice</a>`);
    }
  });
});

describe('the marketing site', () => {
  let out: string;
  let built: ReturnType<typeof buildHome>;
  const privacy = readPrivacy();
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'site-home-'));
    built = buildHome({ out });
  }, 120_000);
  afterAll(() => rmSync(out, { recursive: true, force: true }));
  const page = (name: string) => read(join(out, name));
  const main = (name: string) => page(name).split('<main')[1]!.split('</main>')[0]!;

  it('has the marketing page and the privacy notice, with every other file in one folder', () => {
    expect(built.pages).toEqual(['index.html', 'privacy.html']);
    expect(readdirSync(out).sort()).toEqual(['index.html', 'privacy.html', HOME_ASSETS]);
  });

  it('says what the product measures and who it\'s for, and shows a sample report', () => {
    const home = main('index.html');
    for (const heading of ['What it measures', 'Who it\'s for', 'A sample report', 'Get started']) expect(home).toContain(heading);
    expect(home).toContain(`href="${HOME_ASSETS}/sample-report/${built.sample.file}"`);
    expect(existsSync(join(out, HOME_ASSETS, 'sample-report', built.sample.file))).toBe(true);
    expect(home).toContain('<span class="metric">5</span> platforms in one repo');
    expect(home).not.toMatch(/component share|reach|drift/i);
  });

  it('leads with Install, and links to the docs and the repo', () => {
    const home = main('index.html');
    expect(home).toContain(`<p class="cta"><a class="button" href="${brand.docsUrl}install.html">Install</a>`);
    expect(home).toContain(`npx ${brand.npmPackage} init --dir path/to/repo`);
    expect(home).toContain(`href="${brand.docsUrl}audit-guide.html"`);
    expect(home).toContain(`href="${brand.repoUrl}/discussions"`);
    for (const p of built.pages) expect(page(p), p).not.toMatch(/href="(?!https?:|mailto:|#)(?!index\.html|privacy\.html|site-assets\/)/);
  });

  it('has no form, says nothing about being private, and names no paid tier', () => {
    for (const p of built.pages) {
      const html = main(p);
      expect(html, p).not.toContain('<form');
      expect(html, p).not.toMatch(/isn't open to everyone|package is private|register your interest/i);
      expect(html, p).not.toMatch(/\bPro\b|Enterprise|pricing|\$\d/);
    }
  });

  it('loads nothing from anywhere else, and posts nowhere else', () => {
    for (const p of built.pages) {
      const html = page(p);
      expect(html, p).toContain(`form-action 'self'">`);
      expect(html.match(/<(script|link|img)\b[^>]*\s(src|href)="[a-z]+:/gi)?.filter((tag) => !tag.includes('rel="canonical"')) ?? [], p).toEqual([]);
      expect([...html.matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]), p).toEqual([`${HOME_ASSETS}/assets/theme.js`]);
      expect(html, p).toContain(`<link rel="canonical" href="${brand.homeUrl}${p === 'index.html' ? '' : p}">`);
    }
  });

  it('uses the design system: its tokens, fonts, logos and mascot, in Light and Dark', () => {
    expect(page(`${HOME_ASSETS}/assets/tokens.css`)).toBe(tokensCss(readJson(join(REPO, 'site/brand/tokens.json'))));
    const fonts = page(`${HOME_ASSETS}/assets/fonts.css`);
    for (const [, file] of fonts.matchAll(/url\("\.\.\/fonts\/([^"]+)"\)/g)) expect(existsSync(join(out, HOME_ASSETS, 'fonts', file!))).toBe(true);
    for (const p of built.pages) expect(page(p), p).toMatch(/<img class="logo logo-light" src="site-assets\/[^"]+"[^>]*>\s*<img class="logo logo-dark"/);
    expect(page('index.html')).toContain(`<img class="hero-art" src="${HOME_ASSETS}/images/brand/mascot/`);
  });

  // The United States only for now; GDPR and other countries' laws are planned.
  it('keeps the privacy notice for the details given before the launch: who holds them, why, for how long, and how to have them deleted', () => {
    const notice = main('privacy.html');
    expect(notice).not.toContain('{{');
    // It claims no terms that don't apply: the form is on a personal Google account.
    expect(notice).not.toMatch(/GDPR|Data Processing|Standard Contractual/);
    for (const text of [
      privacy.controller.name,
      `<a href="mailto:${privacy.controller.email}">${privacy.controller.email}</a>`,
      'Registering interest closed when',
      'open to people in the United States only',
      'https://policies.google.com/privacy',
      'Until 12 months after',
      'have them deleted, and stop being contacted',
      'within 30 days',
      'sets no cookies',
      'never sold',
      privacy.changed,
    ]) expect(notice, text).toContain(text);
    // Why each field is asked for.
    for (const detail of ['Email address', 'Name', 'Role', 'Company']) expect(notice).toMatch(new RegExp(`<td>${detail}</td>\\s*<td>[^<]+</td>`));
    for (const p of built.pages) expect(page(p).split('<footer')[1], p).toContain('<a href="privacy.html">Privacy notice</a>');
  });

  it('takes the name and address from brand.json, so a rename is a rebuild', () => {
    const renamed = { ...brand, name: 'Gauge', homeUrl: 'https://example.com/gauge/' };
    const other = mkdtempSync(join(tmpdir(), 'site-home-renamed-'));
    try {
      buildHome({ out: other, brand: renamed, sample: false });
      const home = read(join(other, 'index.html'));
      expect(home).toContain('<title>Gauge</title>');
      expect(home).toContain('<link rel="canonical" href="https://example.com/gauge/">');
      expect(read(join(other, 'privacy.html'))).toContain("contact you about Gauge's availability");
      expect(read(join(other, 'privacy.html'))).toContain('<title>Privacy notice · Gauge</title>');
      expect(home.replace(/<main[\s\S]*<\/main>/, '')).not.toContain(brand.name);
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  }, 60_000);

  it('has no link that leads nowhere, and passes the accessibility check on every page', async () => {
    expect(checkSite(out)).toEqual([]);
    const problems: string[] = [];
    for (const p of sitePages(out)) problems.push(...(await violations(out, p)).map((v: string) => `${p}: ${v}`));
    expect(problems).toEqual([]);
  }, 120_000);
});

describe('contrast', () => {
  // jsdom can't lay pages out, so axe can't measure contrast: these are the pairs site.css uses.
  const tokens = readJson(join(REPO, 'site/brand/tokens.json'));
  const all = new Map<string, string | Record<string, string>>(tokens.color.tokens.map((t: { name: string; value: string }) => [t.name, t.value]));
  const value = (name: string, theme: string): string => {
    let v = all.get(name);
    let s = typeof v === 'object' ? v[theme]! : v!;
    for (let i = 0; i < 5 && s.startsWith('{'); i++) {
      v = all.get(s.slice(1, -1));
      s = typeof v === 'object' ? v[theme]! : v!;
    }
    return s;
  };
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  const TEXT = [
    ['text-primary', 'bg-canvas'], ['text-primary', 'bg-surface'], ['text-primary', 'bg-sunken'], ['text-primary', 'bg-subtle'],
    ['text-primary', 'bg-brand-subtle'], ['text-primary', 'bg-raised'], ['text-secondary', 'bg-canvas'], ['text-secondary', 'bg-surface'],
    ['text-brand', 'bg-canvas'], ['text-brand', 'bg-surface'], ['text-brand', 'bg-brand-subtle'],
    ['text-on-action', 'action-primary'], ['text-on-action', 'action-primary-hover'],
  ];
  // Form fields, such as the search box, sit on the card's surface, so their border must stand out from both.
  const UI = [['border-control', 'bg-sunken'], ['border-control', 'bg-surface'], ['focus-ring', 'bg-canvas'], ['focus-ring', 'bg-surface']];

  it.each(['light', 'dark'])('passes WCAG AA in the %s theme: 4.5:1 for text, 3:1 for controls and focus', (theme) => {
    const low = [
      ...TEXT.filter(([fg, bg]) => ratio(value(fg!, theme), value(bg!, theme)) < 4.5),
      ...UI.filter(([fg, bg]) => ratio(value(fg!, theme), value(bg!, theme)) < 3),
    ];
    expect(low).toEqual([]);
  });

  it('checks every color token site.css uses', () => {
    const used = new Set([...read(join(REPO, 'site/assets/site.css')).matchAll(/var\(--((?:text|bg|action|border-control|focus)[\w-]*)\)/g)].map((m) => m[1]));
    const checked = new Set([...TEXT, ...UI].flat());
    expect([...used].filter((t) => !checked.has(t!))).toEqual([]);
  });
});

describe('moving the site', () => {
  it('writes a page at each address that sends visitors to the same page at the new one', () => {
    const out = mkdtempSync(join(tmpdir(), 'site-redirects-'));
    try {
      const pages = buildRedirects({ out, to: 'https://docs.example.com/' });
      expect(pages).toContain('scan.html');
      const html = read(join(out, 'scan.html'));
      expect(html).toContain('<meta http-equiv="refresh" content="0; url=https://docs.example.com/scan.html">');
      expect(html).toContain('<link rel="canonical" href="https://docs.example.com/scan.html">');
      expect(read(join(out, 'index.html'))).toContain('url=https://docs.example.com/"');
      expect(() => buildRedirects({ out, to: 'https://docs.example.com' })).toThrow('--redirect-to must end with /.');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

describe('publishing', () => {
  const workflow = parseYaml(read(join(REPO, '.github/workflows/publish-site.yml')));
  const steps = workflow.jobs.publish.steps as { name?: string; run?: string; uses?: string; with?: Record<string, string> }[];

  it('runs on main when docs/, brand.json or the site change', () => {
    expect(workflow.on.push.branches).toEqual(['main']);
    expect(workflow.on.push.paths).toEqual(expect.arrayContaining(['docs/**', 'packages/cli/brand.json', 'site/**']));
  });

  it('builds and checks the site, then pushes it to its folder in the site repo with its deploy key', () => {
    const runs = steps.map((s) => s.run ?? '').join('\n');
    expect(runs).toContain('npm run build');
    expect(runs).toContain('npm run site');
    expect(runs).toContain('npm run site:check');
    const target = steps.find((s) => s.with?.repository);
    expect(target?.with?.['ssh-key']).toBe('${{ secrets.SCHEMA_DEPLOY_KEY }}');
    // Only the site's own files are replaced, so the schema files beside them stay.
    expect(runs).toContain('rsync -a --delete source/site/dist/docs/ "target/$FOLDER/"');
    expect(runs).toContain(`rsync -a --delete source/site/dist/home/${HOME_ASSETS}/ "target/$HOME_FOLDER/${HOME_ASSETS}/"`);
    expect(runs).toContain('cp source/site/dist/home/*.html "target/$HOME_FOLDER/"');
    const deletes = [...runs.matchAll(/rsync -a --delete \S+ "([^"]+)"/g)].map((m) => m[1]);
    expect(deletes).toEqual(['target/$FOLDER/', `target/$HOME_FOLDER/${HOME_ASSETS}/`]);
  });

  it('publishes the docs to the folder docsUrl names, and the marketing site to homeUrl, on the site repo\'s Pages', () => {
    // The repo's Pages is served at its custom domain.
    const root = workflow.env.SITE_URL as string;
    expect(root).toBe('https://hydrometer-ds.com/');
    expect(workflow.env.SITE_REPO).toBe('failtedesign/hydrometer-site');
    expect(brand.docsUrl.startsWith(root)).toBe(true);
    expect(brand.docsUrl.slice(root.length)).toBe('docs/');
    expect(brand.homeUrl).toBe(root);
  });

  it('never pushes to the site repo at the same time as the schema workflow', () => {
    const schema = parseYaml(read(join(REPO, '.github/workflows/publish-schema.yml')));
    expect(workflow.concurrency.group).toBe('schema-repo');
    expect(schema.concurrency.group).toBe('schema-repo');
  });

  it('keeps the site\'s tools out of the CLI package', () => {
    const root = readJson(join(REPO, 'package.json'));
    for (const tool of ['markdown-it', 'jsdom', 'axe-core', '@fontsource-variable/inter']) expect(root.devDependencies[tool], tool).toBeDefined();
    expect(readJson(join(REPO, 'packages/cli/package.json')).dependencies).toBeUndefined();
  });
});

