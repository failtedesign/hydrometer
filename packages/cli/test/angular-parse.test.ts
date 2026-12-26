import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  parseComponentFile,
  parseComponents,
  parseTemplate,
  parseTemplateFile,
  type NgElement,
  type NgTemplate,
} from '../src/parse/angular.js';
import { componentTemplateNotReadWarning } from '../src/parse/warnings.js';
import { SAMPLES } from './helpers.js';
import { componentName, elementNames, hasAttributeSelector, matchesSelector, parseSelector, tagLikeName } from '../src/catalog/selector.js';

const APP = join(SAMPLES, 'apps/web-angular/src/app');

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'angular-parse-test-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function readable<T extends object>(result: T | { unreadable: string }): T {
  if ('unreadable' in result) throw new Error(`Unreadable: ${result.unreadable}`);
  return result;
}

/** Every element, depth first, in file order. */
function flatten(elements: NgElement[]): NgElement[] {
  return elements.flatMap((e) => [e, ...flatten(e.children)]);
}

const where = (elements: NgElement[]) => flatten(elements).map((e) => `${e.tag}@${e.line}:${e.column}`);
const tags = async (text: string) => flatten((await parseTemplate('t.html', text)).elements).map((e) => e.tag);

/**
 * The tags each `expect:` marker names, by line. `expect: none` lines show what isn't counted; the
 * parser still reads them, and expected.test.ts checks the adapter leaves them out. An attribute
 * component's marker, such as `a[ftngLink]`, names the tag it's on, `a`; a directive's, such as
 * `[ftngTooltip]`, is a second instance of an element another marker names, so it's left out, as
 * is a class bound to an input (`syntax=input`), which is a use where it's bound, not an element.
 */
async function markers(path: string): Promise<Map<number, string[]>> {
  const lines = (await readFile(path, 'utf8')).split('\n');
  const found = new Map<number, string[]>();
  lines.forEach((text, i) => {
    const names = [...text.matchAll(/expect: (?!none\b)(?:ds|local|third-party|unresolved) (\S+)((?:(?!expect:|-->).)*)/g)]
      .filter((m) => !m[2]!.includes('syntax=input'))
      .map((m) => m[1]!.replace(/\[.*$/, ''))
      .filter(Boolean);
    if (names.length) found.set(i + 1, names);
  });
  return found;
}

/**
 * The samples catalog's second element names in a selector list, with the name each goes by, so
 * the marker of `<ftng-label>` names `ftng-badge`.
 */
async function catalogNames(): Promise<Map<string, string>> {
  const catalog = JSON.parse(await readFile(join(SAMPLES, 'ds-components.json'), 'utf8')) as { components: { platforms: Record<string, string> }[] };
  const names = new Map<string, string>();
  for (const { platforms } of catalog.components) {
    if (platforms.angular) for (const tag of elementNames(platforms.angular)) names.set(tag, componentName(platforms.angular));
  }
  return names;
}

/** Checks every marked element is found at its marker's line, in order. */
function checkMarkers(elements: NgElement[], expected: Map<number, string[]>, names = new Map<string, string>()): number {
  const all = flatten(elements);
  let checked = 0;
  for (const [line, markerNames] of expected) {
    // Angular's own <ng-container> and <ng-template> are read, but aren't components. Plain tags
    // count only when a marker names them, as attribute components do.
    const counted = (tag: string) => (tag.includes('-') && !tag.startsWith('ng-')) || markerNames.includes(tag);
    expect(all.filter((e) => e.line === line && counted(e.tag)).map((e) => names.get(e.tag) ?? e.tag), `line ${line}`).toEqual(markerNames);
    checked += markerNames.length;
  }
  return checked;
}

describe('the web-angular sample', () => {
  it('finds every marked element in app.component.html', async () => {
    const path = join(APP, 'app.component.html');
    const template = readable(await parseTemplateFile(path));
    expect(template.errors).toEqual([]);
    expect(checkMarkers(template.elements, await markers(path), await catalogNames())).toBe(19);
  });

  it('finds every marked element in the inline template of summary.component.ts, at the .ts positions', async () => {
    const path = join(APP, 'summary/summary.component.ts');
    const file = readable(await parseComponentFile(path));
    expect(file.errors).toEqual([]);
    expect(file.components).toHaveLength(1);
    const [summary] = file.components;
    expect(summary).toMatchObject({ className: 'SummaryComponent', selector: 'app-summary', line: 5, column: 1 });
    expect(checkMarkers(summary!.template!, await markers(path))).toBe(2);
    expect(where(summary!.template!)).toEqual(['section@10:5', 'ng-container@11:7', 'ftng-alert@11:21', 'ng-template@12:7', 'ftng-button@12:34']);
  });

  it('gives app.component.ts its templateUrl, beside the file', async () => {
    const path = join(APP, 'app.component.ts');
    const file = readable(await parseComponentFile(path));
    expect(file.components).toEqual([
      {
        className: 'AppComponent',
        selector: 'app-root',
        line: 13,
        column: 1,
        templateUrl: { written: './app.component.html', path: join(APP, 'app.component.html') },
        properties: { closeIcon: 'FtngCloseIconComponent', spinner: 'NgxSpinnerComponent' },
      },
    ]);
    expect(file.tree.statements.length).toBeGreaterThan(0);
  });
});

describe('inline templates', () => {
  it('keeps .ts positions after escapes, in single-quoted strings, and with Windows line ends', async () => {
    const ts = [
      "import { Component } from '@angular/core';",
      "@Component({ selector: 'a-b', template: '<p>it\\'s</p>\\n<x-a />' })",
      'export class A {}',
      '@Component({',
      '  selector: `c-d`,',
      '  template: `<div>\\n',
      '    <x-b title="a\\tb" />',
      '  </div>`,',
      '})',
      'export class C {}',
    ].join('\r\n');
    const file = await parseComponents('a.ts', ts);
    expect(file.errors).toEqual([]);
    expect(file.components.map((c) => [c.className, c.selector, where(c.template!)])).toEqual([
      ['A', 'a-b', ['p@2:42', 'x-a@2:56']],
      ['C', 'c-d', ['div@6:14', 'x-b@7:5']],
    ]);
  });

  it("doesn't read a template that isn't a plain string, and says so", async () => {
    const ts = [
      "import { Component } from '@angular/core';",
      'const header = `<x-header />`;',
      "@Component({ selector: 'app-page', template: header + `<x-card />` })",
      'export class Page {}',
      "@Component({ selector: 'app-other', templateUrl: base + '.html' })",
      'export class Other {}',
      "@Component({ selector: 'app-tpl', template: `<x-a>${'x'}</x-a>` })",
      'export class Tpl {}',
    ].join('\n');
    const file = await parseComponents('a.ts', ts);
    expect(file.components.map((c) => [c.selector, c.templateNotRead, c.template])).toEqual([
      ['app-page', true, undefined],
      ['app-other', true, undefined],
      ['app-tpl', true, undefined],
    ]);
    expect(componentTemplateNotReadWarning('src/a.ts', 3, 1, 'app-page')).toEqual({
      level: 'warning',
      message: "src/a.ts:3:1: the template of app-page isn't a plain string, so its tags aren't counted.",
      file: 'src/a.ts',
      line: 3,
      column: 1,
    });
  });

  it('only reads @Component from @angular/core', async () => {
    const ts = [
      "import { Component } from 'vue-property-decorator';",
      "import * as core from '@angular/core';",
      "@Component({ template: '<x-a />' })",
      'export class A {}',
      "@core.Component({ selector: 'b', template: '<x-b />' })",
      'export class B {}',
      "@core.Directive({ selector: '[c]' })",
      'export class C {}',
    ].join('\n');
    const file = await parseComponents('a.ts', ts);
    expect(file.components.map((c) => c.className)).toEqual(['B']);
  });

  it('puts template errors with TypeScript errors, in file order', async () => {
    const ts = ["import { Component } from '@angular/core';", "@Component({ template: '<div <x-a />' })", 'export class A {}', 'const a = ;'].join('\n');
    const file = await parseComponents('a.ts', ts);
    expect(file.errors.map((e) => e.line)).toEqual([2, 4]);
    expect(file.errors[0]).toMatchObject({ column: 25 });
  });
});

describe('attributes', () => {
  it('records each kind as written, at its position', async () => {
    const { elements } = await parseTemplate(
      't.html',
      '<x-card title="Hi" disabled [size]="s" bind-tone="t" [attr.aria-label]="l" [class.on]="o" (close)="c()" on-open="o()" [(value)]="v" bindon-open="b" *ngIf="a" #card ref-other @fade [@slide]="s" />',
    );
    expect(elements[0]!.attributes.map((a) => [a.kind, a.name, a.written, a.value, a.column])).toEqual([
      ['static', 'title', 'title', 'Hi', 9],
      ['static', 'disabled', 'disabled', null, 20],
      ['property', 'size', '[size]', 's', 29],
      ['property', 'tone', 'bind-tone', 't', 40],
      ['property', 'attr.aria-label', '[attr.aria-label]', 'l', 54],
      ['property', 'class.on', '[class.on]', 'o', 76],
      ['event', 'close', '(close)', 'c()', 91],
      ['event', 'open', 'on-open', 'o()', 105],
      ['two-way', 'value', '[(value)]', 'v', 119],
      ['two-way', 'open', 'bindon-open', 'b', 133],
      ['structural', 'ngIf', '*ngIf', 'a', 149],
      ['reference', 'card', '#card', null, 159],
      ['reference', 'other', 'ref-other', null, 165],
      ['animation', 'fade', '@fade', null, 175],
      ['animation', 'slide', '[@slide]', 's', 181],
    ]);
  });

  it('records let- variables on <ng-template>', async () => {
    const { elements } = await parseTemplate('t.html', '<ng-template let-item let-i="index"><x-a /></ng-template>');
    expect(elements[0]!.attributes.map((a) => [a.kind, a.name, a.value])).toEqual([
      ['variable', 'item', null],
      ['variable', 'i', 'index'],
    ]);
  });
});

describe('finding elements', () => {
  it('finds elements in every control flow block, once each, and not in comments', async () => {
    const text = `<section>
  @if (a) { <x-if /> } @else if (b) { <x-else-if /> } @else { <x-else /> }
  @for (item of items; track item.id) { <x-for /> } @empty { <x-empty /> }
  @switch (mode) { @case ('a') { <x-case /> } @default { <x-default /> } }
  @defer (on viewport) { <x-defer /> } @placeholder { <x-placeholder /> } @loading { <x-loading /> } @error { <x-error /> }
  @let total = 1 + 2;
  <x-card *ngIf="show" />
  <ng-template #tpl><x-in-template /></ng-template>
  <ng-container *ngFor="let a of b"><x-in-container /></ng-container>
  <!-- <x-hidden /> -->
  <span i18n>{count, plural, =0 {<x-icu />} other {many}}</span>
</section>`;
    const { errors } = await parseTemplate('t.html', text);
    expect(errors).toEqual([]);
    expect(await tags(text)).toEqual([
      'section',
      'x-if',
      'x-else-if',
      'x-else',
      'x-for',
      'x-empty',
      'x-case',
      'x-default',
      'x-defer',
      'x-placeholder',
      'x-loading',
      'x-error',
      'x-card',
      'ng-template',
      'x-in-template',
      'ng-container',
      'x-in-container',
      'span',
      'x-icu',
    ]);
  });

  it('reads a plain @ in text, as in an email address', async () => {
    expect(await tags('<p>Mail support@failte.com</p>\n<x-a />')).toEqual(['p', 'x-a']);
  });
});

describe('errors', () => {
  const errorsOf = async (text: string): Promise<NgTemplate> => parseTemplate('t.html', text);

  it('keeps finding elements after an unterminated tag, which swallows nothing', async () => {
    const { elements, errors } = await errorsOf('<section>\n  <div class="x"\n  <x-card />\n  <x-button />\n</section>');
    expect(errors[0]).toMatchObject({ line: 2, column: 3 });
    expect(errors[0]!.message).toContain('not terminated');
    expect(flatten(elements).map((e) => e.tag)).toContain('x-card');
    expect(flatten(elements).map((e) => e.tag)).toContain('x-button');
  });

  it('reports an element left without its end tag, once', async () => {
    const { elements, errors } = await errorsOf('<x-card title="a">\n  <x-button>Save</x-button>\n<x-badge />\n');
    expect(errors).toEqual([{ message: 'Element "x-card" is missing its end tag.', line: 1, column: 1, markup: true }]);
    expect(where(elements)).toEqual(['x-card@1:1', 'x-button@2:3', 'x-badge@3:1']);
  });

  it("doesn't report elements HTML closes by itself, or self-closed and void ones", async () => {
    const { errors } = await errorsOf('<ul><li>a<li>b</ul>\n<p>one\n<p>two\n<input disabled>\n<br>\n<x-a />\n<div></div>');
    expect(errors).toEqual([]);
  });

  it("doesn't check binding expressions", async () => {
    const { elements, errors } = await errorsOf('<x-card [title]="user.name +" (click)="(" />');
    expect(errors).toEqual([]);
    expect(elements[0]!.attributes.map((a) => a.value)).toEqual(['user.name +', '(']);
  });

  it('reports a broken block, and loses the elements after it', async () => {
    const { elements, errors } = await errorsOf('<x-before />\n@if (a { <x-in /> }\n<x-after />');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ line: 2, column: 1 });
    expect(where(elements)).toEqual(['x-before@1:1']);
  });

  it('reports a lone } in text, as an app older than Angular 17 may have, and still finds every element', async () => {
    const { elements, errors } = await errorsOf('<p>Press } to go on</p>\n<x-a />');
    expect(errors).toHaveLength(1);
    expect(where(elements)).toEqual(['p@1:1', 'x-a@2:1']);
  });

  it('gives the reason a file cannot be read', async () => {
    expect(await parseTemplateFile(join(tmp, 'missing.html'))).toEqual({ unreadable: 'the file does not exist' });
    const latin1 = join(tmp, 'latin1.component.ts');
    await writeFile(latin1, Uint8Array.from([0x3c, 0xe9, 0xff]));
    expect(await parseComponentFile(latin1)).toEqual({ unreadable: 'not UTF-8 text' });
  });

  it('never prints while parsing', async () => {
    const saved = [console.log, console.warn, console.error];
    const printed: unknown[] = [];
    console.log = console.warn = console.error = (...args: unknown[]) => printed.push(args);
    try {
      await parseTemplate('t.html', '<div <x-a>\n@if (a {\n<p>}</p>');
      await parseComponents('a.ts', "import { Component } from '@angular/core';\n@Component({ template: '<x' })\nexport class A {}");
    } finally {
      [console.log, console.warn, console.error] = saved;
    }
    expect(printed).toEqual([]);
  });
});

describe('external template files', () => {
  it('keeps positions with Windows line ends and a byte order mark', async () => {
    const path = join(tmp, 'a.component.html');
    await writeFile(path, '﻿<main>\r\n  <x-card />\r\n</main>\r\n');
    const template = readable(await parseTemplateFile(path));
    expect(where(template.elements)).toEqual(['main@1:1', 'x-card@2:3']);
  });
});


describe('Angular selectors', () => {
  const target = (tag: string, attributes: Record<string, string | undefined> = {}, classes: string[] = []) => ({ tag, attributes: new Map(Object.entries(attributes)), classes: new Set(classes) });

  it('parses an element, attributes with and without values, classes and :not()', () => {
    expect(parseSelector('button[ftngButton][type="submit"].big:not([disabled], .plain)')).toEqual({
      element: 'button',
      attributes: [{ name: 'ftngButton' }, { name: 'type', value: 'submit' }],
      classes: ['big'],
      not: [
        { attributes: [{ name: 'disabled' }], classes: [], not: [] },
        { attributes: [], classes: ['plain'], not: [] },
      ],
    });
    expect(parseSelector("[x='1']")).toEqual({ attributes: [{ name: 'x', value: '1' }], classes: [], not: [] });
    expect(parseSelector('[x=1]')).toEqual({ attributes: [{ name: 'x', value: '1' }], classes: [], not: [] });
  });

  it("doesn't read selectors Angular doesn't allow or that aren't written plainly", () => {
    for (const bad of ['', 'a > b', 'a b', ':host', '[x', 'a:not([y]']) expect(parseSelector(bad), bad).toBeUndefined();
  });

  it('matches as Angular does: every attribute, value and class, and none of :not()', () => {
    const link = parseSelector('a[ftngLink]:not([disabled])')!;
    expect(matchesSelector(link, target('a', { ftngLink: '' }))).toBe(true);
    expect(matchesSelector(link, target('A', { ftngLink: undefined }))).toBe(true);
    expect(matchesSelector(link, target('button', { ftngLink: '' }))).toBe(false);
    expect(matchesSelector(link, target('a', { ftngLink: '', disabled: '' }))).toBe(false);
    expect(matchesSelector(parseSelector('[type=text]')!, target('input', { type: 'text' }))).toBe(true);
    expect(matchesSelector(parseSelector('[type=text]')!, target('input', { type: undefined }))).toBe(false);
    expect(matchesSelector(parseSelector('.chip')!, target('span', {}, ['big', 'chip']))).toBe(true);
  });

  it('names a selector list by its first element name, or its first part, and a canonical name by its tag or first attribute', () => {
    expect(componentName('ftng-badge, ftng-label')).toBe('ftng-badge');
    expect(componentName('span[ftngBadge], ftng-badge')).toBe('ftng-badge');
    expect(componentName('a[ftngLink], button[ftngLink]')).toBe('a[ftngLink]');
    expect(tagLikeName('a[ftngLink], button[ftngLink]')).toBe('ftng-link');
    expect(tagLikeName('[ftngTooltip]')).toBe('ftng-tooltip');
    expect(tagLikeName('ftng-card[x]')).toBe('ftng-card');
    expect(tagLikeName('input[type=radio][bitRadio]')).toBe('bit-radio');
    expect(tagLikeName('input[type=text]')).toBe('type');
    expect(hasAttributeSelector('ftng-card')).toBe(false);
    expect(hasAttributeSelector('ftng-card, [ftngCard]')).toBe(true);
  });
});
