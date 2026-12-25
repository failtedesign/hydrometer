import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseHtml, parseHtmlFile, parseLit, parseLitFile, type HtmlElement } from '../src/parse/html.js';
import { SAMPLES } from './helpers.js';

const APP = join(SAMPLES, 'apps/web-components');

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'html-parse-test-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function readable<T extends object>(result: T | { unreadable: string }): T {
  if ('unreadable' in result) throw new Error(`Unreadable: ${result.unreadable}`);
  return result;
}

/** Every element, depth first, in file order. */
function flatten(elements: HtmlElement[]): HtmlElement[] {
  return elements.flatMap((e) => [e, ...flatten(e.children)]);
}

const tags = async (text: string) => flatten((await parseHtml('t.html', text)).elements).map((e) => e.tag);
const litElements = async (text: string) => (await parseLit('t.ts', text)).templates.flatMap((t) => flatten(t.elements));
const errorsOf = async (text: string) => (await parseHtml('t.html', text)).errors.map((e) => `${e.line}:${e.column} ${e.message}`);

/** The 1-based line and column of the `nth` (from 0) occurrence of `needle` in `text`. */
function position(text: string, needle: string, nth = 0): { line: number; column: number } {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = text.indexOf(needle, at + 1);
  if (at < 0) throw new Error(`${needle} not in text`);
  const before = text.slice(0, at);
  return { line: before.split('\n').length, column: at - before.lastIndexOf('\n') };
}

/**
 * The tags each `expect:` marker names, by line. `expect: none` lines show what isn't counted; the
 * parser still reads them, and expected.test.ts checks the adapter leaves them out.
 */
async function markers(path: string): Promise<Map<number, string[]>> {
  const lines = (await readFile(path, 'utf8')).split('\n');
  const found = new Map<number, string[]>();
  lines.forEach((text, i) => {
    const names = [...text.matchAll(/<!-- expect: (?!none\b)\S+ (\S+)/g)].map((m) => m[1]!);
    if (names.length) found.set(i + 1, names);
  });
  return found;
}

/** Checks every marked element is found at its marker's line, in order, and returns how many were checked. */
function checkMarkers(elements: HtmlElement[], expected: Map<number, string[]>): number {
  const all = flatten(elements);
  let checked = 0;
  for (const [line, names] of expected) {
    expect(all.filter((e) => e.line === line && e.tag.includes('-')).map((e) => e.tag), `line ${line}`).toEqual(names);
    checked += names.length;
  }
  return checked;
}

describe('the web-components sample', () => {
  it('finds every tag in index.html, at its marker', async () => {
    const path = join(APP, 'index.html');
    const doc = readable(await parseHtmlFile(path));
    expect(doc.errors).toEqual([]);
    expect(checkMarkers(doc.elements, await markers(path))).toBe(7);
  });

  it('finds every tag in the Lit template of promo-banner.ts, at its line in the .ts file', async () => {
    const path = join(APP, 'src/promo-banner.ts');
    const file = readable(await parseLitFile(path));
    expect(file.errors).toEqual([]);
    expect(file.templates).toHaveLength(1);
    expect(file.templates[0]).toMatchObject({ line: 8, column: 12 });
    expect(checkMarkers(file.templates[0]!.elements, await markers(path))).toBe(3);
  });

  it('finds no templates in main.ts, which has none', async () => {
    const file = readable(await parseLitFile(join(APP, 'src/main.ts')));
    expect(file).toMatchObject({ templates: [], errors: [] });
  });
});

describe('HTML files', () => {
  it('finds tags inside <template>, and skips comments and the content of <script> and <style>', async () => {
    const text = [
      '<!doctype html>',
      '<html><head>',
      '<script>if (a < b) document.body.append("<x-fake></x-fake>")</script>',
      '<style>x-styled::before { content: "<x-css>" }</style>',
      '<title>A <x-title> page</title>',
      '</head><body>',
      '<!-- <x-commented></x-commented> -->',
      '<template id="row"><x-in-template></x-in-template></template>',
      '<x-real></x-real>',
      '</body></html>',
    ].join('\n');
    expect(await tags(text)).toEqual(['html', 'head', 'script', 'style', 'title', 'body', 'template', 'x-in-template', 'x-real']);
    expect(await errorsOf(text)).toEqual([]);
  });

  it('reads tag names without regard to case, and reports them in lowercase', async () => {
    const text = '<TABLE><TR><td><Failte-Card></failte-card></TD></tr></table>';
    expect(await tags(text)).toEqual(['table', 'tr', 'td', 'failte-card']);
    expect(await errorsOf(text)).toEqual([]);
  });

  it('keeps the case of attribute names and values', async () => {
    const [element] = (await parseHtml('t.html', '<Failte-Card Heading="<B>Sale</B>" data-ID=\'A>b\'></Failte-Card>')).elements;
    expect(element!.tag).toBe('failte-card');
    expect(element!.attributes.map((a) => [a.written, a.value])).toEqual([
      ['Heading', '<B>Sale</B>'],
      ['data-ID', 'A>b'],
    ]);
  });

  it('gives each attribute as written, with its value decoded, at its position', async () => {
    const text = '<failte-button\n  variant="primary" disabled @click="save()" title="Fish &amp; chips">Go</failte-button>';
    const [element] = (await parseHtml('t.html', text)).elements;
    expect(element!.attributes).toEqual([
      { kind: 'attribute', name: 'variant', written: 'variant', value: 'primary', bound: false, ...position(text, 'variant') },
      { kind: 'attribute', name: 'disabled', written: 'disabled', value: null, bound: false, ...position(text, 'disabled') },
      // Only Lit templates read `@` as an event: in HTML it's an attribute's name.
      { kind: 'attribute', name: '@click', written: '@click', value: 'save()', bound: false, ...position(text, '@click') },
      { kind: 'attribute', name: 'title', written: 'title', value: 'Fish & chips', bound: false, ...position(text, 'title') },
    ]);
  });

  it('reports each element at the line and column of its <', async () => {
    const text = '<main>\n  <failte-card>\n    <failte-button></failte-button>\n  </failte-card>\n</main>';
    const found = flatten((await parseHtml('t.html', text)).elements).map((e) => ({ tag: e.tag, line: e.line, column: e.column }));
    expect(found).toEqual([
      { tag: 'main', line: 1, column: 1 },
      { tag: 'failte-card', line: 2, column: 3 },
      { tag: 'failte-button', line: 3, column: 5 },
    ]);
  });

  it('keeps a self-closing custom element as written, closed, with the tags after it as its siblings', async () => {
    const { elements, errors } = await parseHtml('t.html', '<failte-icon name="star" /><failte-card></failte-card><div/>');
    expect(elements.map((e) => [e.tag, e.children.length])).toEqual([
      ['failte-icon', 0],
      ['failte-card', 0],
      ['div', 0],
    ]);
    expect(errors).toEqual([]);
  });

  it("doesn't treat an unknown entity, Angular syntax or { as errors", async () => {
    expect(await errorsOf('<p>&copyx; @if (a) { b } {{ c }} {d, plural, =1 {e}} @let f = 1;</p>')).toEqual([]);
  });

  it('allows the end tags HTML lets you leave out', async () => {
    const text = '<html><head><title>x</title><body><ul><li>one<li>two</ul><p>a<p>b<table><tr><td>c<td>d<tr><td>e</table>';
    expect(await errorsOf(text)).toEqual([]);
  });

  it('reports an element missing its end tag, at its <, before the closing tag that then has nothing to close', async () => {
    expect(await errorsOf('<main>\n  <failte-card>\n</main>')).toEqual([
      '2:3 Element "failte-card" is missing its end tag.',
      expect.stringMatching(/^3:1 Unexpected closing tag "main"/),
    ]);
  });

  it('reports a tag missing its > and still finds the tags after it', async () => {
    const text = '<main>\n  <div\n  <failte-card></failte-card>\n  <failte-button></failte-button>\n</main>';
    const { elements, errors } = await parseHtml('t.html', text);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]!.line).toBe(2);
    expect(flatten(elements).map((e) => e.tag)).toContain('failte-button');
  });

  it("reports an unexpected closing tag, at its position", async () => {
    expect(await errorsOf('<div>\n</span></div>')).toEqual([expect.stringMatching(/^2:1 Unexpected closing tag "span"/)]);
  });

  it("gives the reason for a file it can't read", async () => {
    expect(await parseHtmlFile(join(tmp, 'missing.html'))).toEqual({ unreadable: 'the file does not exist' });
    const latin1 = join(tmp, 'latin1.html');
    await writeFile(latin1, Uint8Array.from([0x3c, 0xe9, 0xff]));
    expect(await parseHtmlFile(latin1)).toEqual({ unreadable: 'not UTF-8 text' });
  });
});

describe('Lit templates', () => {
  it('reads html imported from lit, lit-html, lit-element or their subpaths, under any name', async () => {
    const files = [
      "import { html } from 'lit'; html`<x-a></x-a>`;",
      "import { html as h } from 'lit'; h`<x-a></x-a>`;",
      "import * as lit from 'lit'; lit.html`<x-a></x-a>`;",
      "import { html } from 'lit-html'; html`<x-a></x-a>`;",
      "import { html } from 'lit-element'; html`<x-a></x-a>`;",
      "import { html } from 'lit/static-html.js'; html`<x-a></x-a>`;",
    ];
    for (const text of files) expect((await litElements(text)).map((e) => e.tag), text).toEqual(['x-a']);
  });

  it("skips other tagged templates: svg, a local html, and html from another package", async () => {
    const files = [
      "import { svg } from 'lit'; svg`<x-a></x-a>`;",
      'const html = (s) => s; html`<x-a></x-a>`;',
      "import { html } from 'common-tags'; html`<x-a></x-a>`;",
      "import { html } from 'lit'; css`<x-a></x-a>`;",
      "import * as lit from 'lit'; lit.svg`<x-a></x-a>`;",
    ];
    for (const text of files) expect((await parseLit('t.ts', text)).templates, text).toEqual([]);
  });

  it('reads JavaScript files as well as TypeScript', async () => {
    const { templates } = await parseLit('t.js', "import { html } from 'lit';\nexport const t = html`<x-a></x-a>`;");
    expect(templates.map((t) => t.elements.map((e) => e.tag))).toEqual([['x-a']]);
  });

  it('reports tags at their line and column in the .ts file', async () => {
    const text = [
      "import { html } from 'lit';",
      'class X {',
      '  render() {',
      '    return html`<main>',
      '      <failte-card heading="Hi">',
      '        <failte-button></failte-button>',
      '      </failte-card></main>`;',
      '  }',
      '}',
    ].join('\n');
    const { templates, errors } = await parseLit('t.ts', text);
    expect(errors).toEqual([]);
    expect(templates[0]).toMatchObject(position(text, 'html`'));
    const found = flatten(templates[0]!.elements).map((e) => ({ tag: e.tag, line: e.line, column: e.column }));
    expect(found).toEqual([
      { tag: 'main', ...position(text, '<main') },
      { tag: 'failte-card', ...position(text, '<failte-card') },
      { tag: 'failte-button', ...position(text, '<failte-button') },
    ]);
    expect(templates[0]!.elements[0]!.children[0]!.attributes[0]).toMatchObject(position(text, 'heading'));
  });

  it("isn't thrown by expressions, and keeps positions after them, including multi-line ones", async () => {
    const text = [
      "import { html } from 'lit';",
      'html`<failte-card heading=${t("a > b </failte-card>")}>${',
      '  items.map((i) => `<${i}>`)',
      '}<failte-button></failte-button></failte-card>`;',
    ].join('\n');
    const { templates, errors } = await parseLit('t.ts', text);
    expect(errors).toEqual([]);
    const found = flatten(templates[0]!.elements).map((e) => ({ tag: e.tag, line: e.line, column: e.column }));
    expect(found).toEqual([
      { tag: 'failte-card', ...position(text, '<failte-card') },
      { tag: 'failte-button', ...position(text, '<failte-button') },
    ]);
  });

  it('gives attributes with their Lit binding kind, and the value when it is static', async () => {
    const text = "import { html } from 'lit';\nhtml`<failte-button .items=${list} ?disabled=${off} @click=${save} label=\"Save\" title=${t} aria-label=\"Hi ${name}\" ${ref(el)} hidden>`;";
    const [element] = await litElements(text);
    expect(element!.attributes.map(({ kind, name, written, value, bound }) => ({ kind, name, written, value, bound }))).toEqual([
      { kind: 'property', name: 'items', written: '.items', value: null, bound: true },
      { kind: 'boolean', name: 'disabled', written: '?disabled', value: null, bound: true },
      { kind: 'event', name: 'click', written: '@click', value: null, bound: true },
      { kind: 'attribute', name: 'label', written: 'label', value: 'Save', bound: false },
      { kind: 'attribute', name: 'title', written: 'title', value: null, bound: true },
      { kind: 'attribute', name: 'aria-label', written: 'aria-label', value: null, bound: true },
      // ${ref(el)} is a directive on the element, not an attribute.
      { kind: 'attribute', name: 'hidden', written: 'hidden', value: null, bound: false },
    ]);
    expect(element!.attributes[0]).toMatchObject(position(text, '.items'));
  });

  it('reports a tag built from an expression, as written', async () => {
    const text = "import { html, unsafeStatic } from 'lit/static-html.js';\nhtml`<${tag} heading=\"x\"><failte-button></failte-button></${tag}>`;";
    const { templates, errors } = await parseLit('t.ts', text);
    expect(errors).toEqual([]);
    const [built] = templates[0]!.elements;
    expect(built).toMatchObject({ tag: '${tag}', fromExpression: true, ...position(text, '<${tag}') });
    expect(built!.attributes.map((a) => a.name)).toEqual(['heading']);
    expect(built!.children.map((e) => e.tag)).toEqual(['failte-button']);
  });

  it('parses each nested template on its own, at its own position', async () => {
    const text = [
      "import { html } from 'lit';",
      'html`<ul>${items.map((i) => html`<li><failte-badge>${i}</failte-badge></li>`)}</ul>`;',
    ].join('\n');
    const { templates, errors } = await parseLit('t.ts', text);
    expect(errors).toEqual([]);
    expect(templates.map((t) => ({ line: t.line, column: t.column, tags: flatten(t.elements).map((e) => e.tag) }))).toEqual([
      { ...position(text, 'html`', 0), tags: ['ul'] },
      { ...position(text, 'html`', 1), tags: ['li', 'failte-badge'] },
    ]);
    expect(flatten(templates[1]!.elements)[1]).toMatchObject(position(text, '<failte-badge'));
  });

  it('reads escapes in the template as the string they make, without moving positions', async () => {
    const text = "import { html } from 'lit';\nhtml`<failte-card heading=\"a\\`b\\nc\">\\n</failte-card>\n<failte-button></failte-button>`;";
    const { templates, errors } = await parseLit('t.ts', text);
    expect(errors).toEqual([]);
    expect(templates[0]!.elements[0]!.attributes[0]!.value).toBe('a`b\nc');
    expect(templates[0]!.elements[1]).toMatchObject({ tag: 'failte-button', ...position(text, '<failte-button') });
  });

  it('reads tag names without regard to case', async () => {
    const elements = await litElements("import { html } from 'lit';\nhtml`<Failte-Card></failte-card>`;");
    expect(elements.map((e) => e.tag)).toEqual(['failte-card']);
  });

  it('reports syntax errors in the script and in templates, in file order, and keeps the templates', async () => {
    const text = [
      "import { html } from 'lit';",
      'html`<main>\n  <failte-card>\n</main>`;',
      'const x = ;',
    ].join('\n');
    const { templates, errors } = await parseLit('t.ts', text);
    expect(errors.map((e) => `${e.line}:${e.column}`)).toEqual(['3:3', '4:1', '5:11']);
    expect(errors[0]!.message).toBe('Element "failte-card" is missing its end tag.');
    expect(flatten(templates[0]!.elements).map((e) => e.tag)).toEqual(['main', 'failte-card']);
  });

  it("gives the reason for a file it can't read", async () => {
    expect(await parseLitFile(join(tmp, 'missing.ts'))).toEqual({ unreadable: 'the file does not exist' });
  });
});
