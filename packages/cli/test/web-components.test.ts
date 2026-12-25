import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WEB_COMPONENTS_CONTRACT_VERSION } from '../src/adapters/web-components.js';
import { runScan } from '../src/commands/scan.js';
import { CONTRACT, SAMPLES, checkResults, fakeIo, readLines, scanFiles, writeFiles, type Line } from './helpers.js';
import './every-source.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'web-components-test-'));
});
afterEach(async () => {
  // Every instances.jsonl and diagnostics.jsonl written here is checked against the contract.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

/** A Custom Elements Manifest defining `tags`. */
const manifest = (...tags: string[]) => ({
  schemaVersion: '1.0.0',
  modules: tags.map((tag) => ({ kind: 'javascript-module', path: `src/${tag}.ts`, declarations: [{ kind: 'class', name: 'X', tagName: tag, customElement: true }] })),
});

const MANIFEST = { 'ds/custom-elements.json': manifest('failte-card', 'failte-button') };
const WC = { manifest: 'ds/custom-elements.json', tagPrefix: 'failte-' };
const CONFIG = { platforms: { 'web-components': WC } };

/** Scans `files` with the manifest, keeping only the diagnostics about a file, not the repo's, such as "not in a git repo". */
async function scan(files: Record<string, unknown>, config: unknown = CONFIG) {
  const result = await scanFiles(tmp, { ...MANIFEST, ...files }, config);
  return { ...result, diagnostics: result.diagnostics.filter((d) => d.file) };
}

/** Each instance as `component source platform syntax`. */
const summary = (instances: Line[]) => instances.map((i) => `${i.component ?? '(unresolved)'} ${i.source} ${i.platform} ${i.syntax}`);

const LIT = "import { LitElement, html } from 'lit';\n";

describe('the Web Components adapter', () => {
  it('was written for the contract version in contract.json', async () => {
    const contract = JSON.parse(await readFile(join(CONTRACT, 'contract.json'), 'utf8'));
    expect(WEB_COMPONENTS_CONTRACT_VERSION).toBe(contract.contractVersion);
  });
});

describe('the samples', () => {
  it('counts every web component under its platform, in every app, and leaves Vue and Angular no unresolved warnings for them', async () => {
    const out = join(tmp, 'out');
    await runScan([SAMPLES, '--out', out], fakeIo());
    const repo = JSON.parse(await readFile(join(out, 'samples', 'snapshot.json'), 'utf8'));
    expect(repo.instances['web-components']).toEqual({ ds: 12 });
    const instances = (await readLines(join(out, 'samples', 'instances.jsonl'))) as Line[];
    const badges = instances.filter((i) => i.component === 'failte-badge').map((i) => `${i.file} ${i.syntax} ${i.entry}`);
    expect(badges).toEqual([
      'apps/web-angular/src/app/app.component.html template web-components',
      'apps/web-components/src/promo-banner.ts html web-components',
      'apps/web-react/src/App.tsx jsx web-components',
      'apps/web-react/src/components/NewBadge.tsx jsx web-components',
      'apps/web-vue/src/App.vue template web-components',
    ]);
    // <failte-button> in UserBadge.vue is the Vue design system's FailteButton, not a web component.
    const userBadge = instances.filter((i) => i.file === 'apps/web-vue/src/components/UserBadge.vue' && i.line === 16);
    expect(userBadge.map((i) => `${i.component} ${i.platform}`)).toEqual(['FailteButton vue']);
    const diagnostics = await readLines(join(out, 'samples', 'diagnostics.jsonl'));
    expect(diagnostics.filter((d) => String(d.message).includes('failte-badge'))).toEqual([]);
    expect(diagnostics.filter((d) => d.entry === 'web-components')).toEqual([]);
  });
});

describe('HTML files and Lit templates', () => {
  it('counts every custom element tag, by source', async () => {
    const { instances, diagnostics } = await scan({
      'site/index.html': [
        '<failte-card></failte-card>',
        '<x-local></x-local>',
        '<sl-button></sl-button>',
        '<lit-local></lit-local>',
        '<div><p>plain</p></div>',
        '<font-face></font-face><missing-glyph></missing-glyph>',
      ].join('\n'),
      'site/x-local.js': 'class XLocal extends HTMLElement {}\ncustomElements.define("x-local", XLocal);\nwindow.customElements.define("x-other", class extends HTMLElement {});\n',
      'site/lit-local.ts': `import { customElement } from 'lit/decorators.js';\n${LIT}@customElement('lit-local')\nexport class LitLocal extends LitElement {\n  render() { return html\`<failte-button></failte-button><x-other></x-other>\`; }\n}\n`,
    });
    expect(summary(instances)).toEqual([
      'failte-card ds web-components html',
      'x-local local web-components html',
      'sl-button third-party web-components html',
      'lit-local local web-components html',
      'failte-button ds web-components html',
      'x-other local web-components html',
    ]);
    expect(instances[0]).toMatchObject({ entry: 'web-components', adapter: 'web-components', file: 'site/index.html', line: 1, column: 1 });
    expect(diagnostics).toEqual([]);
  });

  it("doesn't count a tag defined by another library's customElement decorator as local", async () => {
    const { instances } = await scan({
      'src/a.ts': "import { customElement } from '@microsoft/fast-element';\n@customElement('x-fast')\nclass A {}\n",
      'index.html': '<x-fast></x-fast>\n',
    });
    expect(summary(instances)).toEqual(['x-fast third-party web-components html']);
  });

  it("counts a tag that starts with the prefix but isn't in the manifest as unresolved, with one warning per file and a terminal line", async () => {
    const { instances, diagnostics, out } = await scan({
      'index.html': '<failte-buton></failte-buton>\n<failte-buton></failte-buton>\n',
      'other.html': '<failte-buton></failte-buton>\n',
    });
    expect(summary(instances)).toEqual(Array(3).fill('(unresolved) unresolved web-components html'));
    expect(diagnostics).toEqual([
      {
        level: 'warning',
        message:
          "index.html:1:1: <failte-buton> starts with the design system's tag prefix but isn't in its manifest, so its 3 uses are counted as unresolved. If it's a design system component, add it to the manifest or to ds-components.json for this entry.",
        file: 'index.html',
        line: 1,
        column: 1,
        entry: 'web-components',
        adapter: 'web-components',
      },
    ]);
    expect(out).toContain("1 web component tag starts with the design system's prefix but isn't in its manifest (failte-buton); see diagnostics.jsonl.");
  });

  it('counts a tag built from an expression as unresolved, without a warning', async () => {
    const { instances, diagnostics } = await scan({
      'src/a.ts': `import { html, unsafeStatic } from 'lit/static-html.js';\nconst tag = unsafeStatic('failte-card');\nhtml\`<\${tag}><failte-button></failte-button></\${tag}>\`;\n`,
    });
    expect(summary(instances)).toEqual(['(unresolved) unresolved web-components html', 'failte-button ds web-components html']);
    expect(instances[0]).toMatchObject({ component: null, line: 3, column: 6 });
    expect(diagnostics).toEqual([]);
  });

  it('counts design system tags from the catalog as well as the manifest', async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [{ canonical: 'Badge', platforms: { 'web-components': 'failte-badge' } }] },
      'index.html': '<failte-badge></failte-badge>\n',
    });
    expect(summary(instances)).toEqual(['failte-badge ds web-components html']);
  });

  it('records props by name, keeping Lit binding prefixes', async () => {
    const { instances } = await scan({
      'index.html': '<failte-button variant="primary" disabled @click="go()"></failte-button>\n',
      'src/a.ts': `${LIT}html\`<failte-button label="Save" title=\${t} .items=\${list} ?disabled=\${off} @click=\${go} \${ref(el)}></failte-button>\`;\n`,
    });
    expect(instances.map((i) => i.props)).toEqual([
      { variant: 'primary', disabled: true, '@click': 'go()' },
      {
        label: 'Save',
        title: { expression: true },
        '.items': { expression: true },
        '?disabled': { expression: true },
        '@click': { expression: true },
      },
    ]);
  });
});

describe('tags in other frameworks', () => {
  const REACT = '@failte/ds-react';

  it('counts only design system tags in JSX, under the Web Components platform', async () => {
    const { instances, repo } = await scan(
      {
        'src/App.tsx': `import { Card } from '${REACT}';\nexport const App = () => (\n  <Card>\n    <failte-button variant="primary" disabled />\n    <sl-button />\n    <x-local />\n  </Card>\n);\n`,
        'src/x-local.ts': "customElements.define('x-local', class extends HTMLElement {});\n",
      },
      { platforms: { react: { packages: [REACT] }, 'web-components': WC } },
    );
    expect(summary(instances)).toEqual(['Card ds react jsx', 'failte-button ds web-components jsx']);
    expect(instances[1]).toMatchObject({ entry: 'web-components', line: 4, column: 5, props: { variant: 'primary', disabled: true } });
    expect(repo.instances).toEqual({ react: { ds: 1 }, 'web-components': { ds: 1 } });
  });

  it("counts a design system tag in a Vue template as a web component, without Vue's unresolved warning", async () => {
    const { instances, diagnostics } = await scan(
      {
        'src/App.vue': '<template>\n  <failte-card heading="Hi" :open="true" @close="done">\n    <router-link to="/" />\n  </failte-card>\n</template>\n',
      },
      { platforms: { vue: { packages: ['@failte/ds-vue'] }, 'web-components': WC } },
    );
    expect(summary(instances)).toEqual(['failte-card ds web-components template', '(unresolved) unresolved vue template']);
    expect(instances.find((i) => i.component === 'failte-card')).toMatchObject({ line: 2, column: 3, props: { heading: 'Hi', open: true, onClose: { expression: true } } });
    // Only router-link, which isn't a web component, gets Vue's warning.
    expect(diagnostics.map((d) => d.message)).toEqual([expect.stringContaining('<router-link> isn\'t imported or registered, so its 1 use')]);
  });

  it('leaves a tag to Vue when it is a Vue component, even when the web component design system has the same tag', async () => {
    const { instances } = await scan(
      {
        'src/App.vue': "<script setup>\nimport { FailteCard } from '@failte/ds-vue';\n</script>\n<template>\n  <failte-card />\n</template>\n",
      },
      { platforms: { vue: { packages: ['@failte/ds-vue'] }, 'web-components': WC } },
    );
    expect(summary(instances)).toEqual(['FailteCard ds vue template']);
  });

  it("counts a design system tag in Angular templates as a web component, without Angular's unresolved warning", async () => {
    const { instances, diagnostics } = await scan(
      {
        'src/app/app.component.ts':
          "import { Component } from '@angular/core';\n@Component({ selector: 'app-root', templateUrl: './app.component.html' })\nexport class AppComponent {}\n",
        'src/app/app.component.html': '@if (ready) {\n  <failte-card heading="Hi" [open]="true" (close)="done()" />\n}\n<x-unknown />\n',
        'src/app/inline.component.ts':
          "import { Component } from '@angular/core';\n@Component({ selector: 'app-inline', template: '<failte-button />' })\nexport class InlineComponent {}\n",
      },
      { platforms: { angular: { packages: ['@failte/ds-angular'] }, 'web-components': WC } },
    );
    expect(summary(instances)).toEqual([
      'failte-card ds web-components template',
      '(unresolved) unresolved angular template',
      'failte-button ds web-components template',
    ]);
    expect(instances[0]).toMatchObject({ line: 2, column: 3, props: { heading: 'Hi', open: true, '(close)': { expression: true } } });
    expect(instances[2]).toMatchObject({ file: 'src/app/inline.component.ts', line: 2, column: 49 });
    expect(diagnostics.map((d) => d.message)).toEqual([expect.stringContaining("<x-unknown> doesn't match a component")]);
  });

  it('leaves a tag to Angular when a repo component declares it', async () => {
    const { instances } = await scan(
      {
        'src/card.component.ts': "import { Component } from '@angular/core';\n@Component({ selector: 'failte-card', template: '<failte-button />' })\nexport class CardComponent {}\n",
        'src/app.component.ts': "import { Component } from '@angular/core';\n@Component({ selector: 'app-root', template: '<failte-card />' })\nexport class AppComponent {}\n",
      },
      { platforms: { angular: { packages: ['@failte/ds-angular'] }, 'web-components': WC } },
    );
    expect(summary(instances)).toEqual(['failte-card local angular template', 'failte-button ds web-components template']);
  });
});

describe('the manifest', () => {
  it('is read relative to the repo, including with --config from another folder, and can be a list', async () => {
    const repo = join(tmp, 'repo');
    await writeFiles(repo, {
      'ds/a.json': manifest('failte-card'),
      'ds/b.json': manifest('failte-button'),
      'index.html': '<failte-card></failte-card><failte-button></failte-button>\n',
    });
    const configDir = join(tmp, 'configs');
    await mkdir(configDir, { recursive: true });
    await writeFiles(configDir, { 'shared.json': { platforms: { 'web-components': { manifest: ['ds/a.json', './ds/b.json'] } } } });
    const out = join(tmp, 'out');
    expect(await runScan([repo, '--config', join(configDir, 'shared.json'), '--out', out], fakeIo())).toBe(0);
    const instances = (await readLines(join(out, 'repo', 'instances.jsonl'))) as Line[];
    expect(summary(instances)).toEqual(['failte-card ds web-components html', 'failte-button ds web-components html']);
  });

  it('gives a warning for a manifest that is missing, invalid or defines no tags, and goes on with the others', async () => {
    const { instances, diagnostics } = await scan(
      {
        'ds/bad.json': '{ nope',
        'ds/empty.json': { modules: [] },
        'index.html': '<failte-card></failte-card>\n',
      },
      { platforms: { 'web-components': { manifest: ['ds/missing.json', 'ds/bad.json', 'ds/empty.json', 'ds/custom-elements.json'] } } },
    );
    expect(summary(instances)).toEqual(['failte-card ds web-components html']);
    expect(diagnostics.map((d) => [d.file, d.message])).toEqual([
      ['ds/bad.json', expect.stringMatching(/^ds\/bad\.json isn't valid JSON \(.+\), so the Custom Elements Manifest isn't used\.$/)],
      ['ds/empty.json', 'ds/empty.json defines no custom element tags.'],
      ['ds/missing.json', "ds/missing.json: the file does not exist, so the Custom Elements Manifest isn't used."],
    ]);
  });

  it('gives a warning for an entry with no manifest and no catalog names', async () => {
    const result = await scanFiles(tmp, { 'index.html': '<x-a></x-a>\n' }, { platforms: { 'web-components': { packages: ['@failte/wc'] } } });
    expect(result.diagnostics.map((d) => d.message)).toContain(
      'platforms.web-components has no Custom Elements Manifest and no catalog names, so no tag is counted as the design system\'s. Add "manifest" to the entry.',
    );
  });
});

describe('files with problems', () => {
  it('reports broken HTML as markup a browser accepts, not a syntax error, and marks its instances recovered', async () => {
    const { instances, diagnostics } = await scan({ 'index.html': '<main>\n  <div\n  <failte-card></failte-card>\n</main>\n' });
    expect(instances).toEqual([expect.objectContaining({ component: 'failte-card', recovered: true })]);
    expect(diagnostics).toEqual([expect.objectContaining({ file: 'index.html', line: 2, column: 3, entry: 'web-components' })]);
    expect(diagnostics[0]!.message).toBe(
      'index.html:2:3: Opening tag "div" not terminated. (1 markup problem). This isn\'t a syntax error, but instances in this file may be misread.',
    );
  });

  it('gives a Lit file one warning for its script syntax errors and one for its template markup', async () => {
    const { instances, diagnostics } = await scan({
      'src/promo.ts': "import { html } from 'lit';\nconst x = 1 +;\nexport const t = html`<failte-card>`;\n",
    });
    expect(instances).toEqual([expect.objectContaining({ component: 'failte-card', recovered: true })]);
    expect(diagnostics.map((d) => d.message)).toEqual([
      'src/promo.ts:2:14: Expression expected. (1 syntax error). Instances in this file are counted but may be incomplete.',
      'src/promo.ts:3:23: Element "failte-card" is missing its end tag. (1 markup problem). This isn\'t a syntax error, but instances in this file may be misread.',
    ]);
  });

  it('gives one syntax-error warning for a file another adapter also reads', async () => {
    const { instances, diagnostics } = await scan(
      { 'src/App.tsx': 'export const App = () => <failte-card>;\n' },
      { platforms: { react: { packages: ['@failte/ds-react'] }, 'web-components': WC } },
    );
    expect(instances).toEqual([expect.objectContaining({ component: 'failte-card', recovered: true })]);
    expect(diagnostics).toHaveLength(1);
  });

  it("gives a warning for a file it can't read", async () => {
    const { instances, diagnostics } = await scan({ 'index.html': Uint8Array.from([0x3c, 0xe9, 0xff]) });
    expect(instances).toEqual([]);
    expect(diagnostics.map((d) => d.message)).toEqual(['index.html: not UTF-8 text, so it was skipped.']);
  });
});
