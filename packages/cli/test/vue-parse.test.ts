import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseVue, parseVueFile, type ParsedVue, type ParsedVueFile, type VueElement } from '../src/parse/vue.js';
import { typescript } from '../src/parse/typescript.js';
import { scriptNotReadWarning, templateNotReadWarning } from '../src/parse/warnings.js';

const SAMPLE = join(import.meta.dirname, '../../../samples/apps/web-vue/src');

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'vue-parse-test-'));
});
afterEach(async () => {
  await chmod(tmp, 0o755);
  await rm(tmp, { recursive: true, force: true });
});

function parsed(result: ParsedVueFile): ParsedVue {
  if ('unreadable' in result) throw new Error(`Unreadable: ${result.unreadable}`);
  return result;
}

/** Every tag in a template, depth first, in file order. */
function flatten(elements: VueElement[]): VueElement[] {
  return elements.flatMap((e) => [e, ...flatten(e.children)]);
}

function tags(text: string): string[] {
  return flatten(parseVue('Test.vue', text).template).map((e) => e.tag);
}

/** `failte-modal` → `FailteModal`. */
const pascal = (tag: string) => tag.replace(/(^|-)([a-z])/g, (_, __, c: string) => c.toUpperCase());

describe('the web-vue sample', () => {
  it('finds every marked tag at its marker line', async () => {
    let checked = 0;
    for (const name of await readdir(SAMPLE, { recursive: true })) {
      if (!name.endsWith('.vue')) continue;
      const path = join(SAMPLE, name);
      const found = flatten(parsed(parseVueFile(path)).template).filter((e) => e.kind === 'component');
      const lines = (await readFile(path, 'utf8')).split('\n');
      lines.forEach((text, i) => {
        // Every marker names a component, except `unresolved`, which is a <component :is>. An
        // `expect: none` line shows what isn't counted, such as <Transition>; the parser still reads
        // it, and expected.test.ts checks the adapter leaves it out.
        if (/<!-- expect: none\b/.test(text)) return;
        const markers = [...text.matchAll(/<!-- expect: (\w+)(?: ([\w-]+))?/g)].map((m) => (m[1] === 'unresolved' ? 'Component' : pascal(m[2]!)));
        const onLine = found.filter((e) => e.line === i + 1).map((e) => pascal(e.tag));
        expect(onLine, `${name}:${i + 1}`).toEqual(markers);
        checked += markers.length;
      });
    }
    expect(checked).toBe(14);
  });

  it('reads a kebab-case tag and a <component :is>', async () => {
    const app = flatten(parsed(parseVueFile(join(SAMPLE, 'App.vue'))).template);
    expect(app.find((e) => e.tag === 'failte-modal')).toMatchObject({ kind: 'component', line: 17, column: 5 });
    const panel = flatten(parsed(parseVueFile(join(SAMPLE, 'components/DynamicPanel.vue'))).template);
    expect(panel[0]).toMatchObject({ tag: 'component', kind: 'component', line: 10, column: 3 });
    expect(panel[0]!.attributes).toEqual([{ kind: 'bound', name: 'is', expression: 'current', modifiers: [], line: 10, column: 14 }]);
  });

  it('parses the script blocks with the file positions', () => {
    const app = parsed(parseVueFile(join(SAMPLE, 'App.vue')));
    expect(app.errors).toEqual([]);
    expect(app.scripts.map((s) => [s.setup, s.lang])).toEqual([[true, 'ts']]);
    const tree = app.scripts[0]!.tree;
    const imports = tree.statements.filter(typescript().isImportDeclaration);
    const at = tree.getLineAndCharacterOfPosition(imports[1]!.getStart(tree));
    expect([at.line + 1, at.character + 1]).toEqual([3, 1]);
  });
});

describe('script blocks', () => {
  it('reads each block by its lang', () => {
    const text = '<script lang="tsx">const a = <b />;</script>\n<script setup>const c = <d />;</script>\n';
    const result = parseVue('Test.vue', text);
    expect(result.scripts.map((s) => [s.setup, s.lang])).toEqual([[false, 'tsx'], [true, 'js']]);
    expect(result.errors).toEqual([]);
  });

  it('reads lang="jsx" and skips a script loaded with src', () => {
    const result = parseVue('Test.vue', '<script lang="jsx">const a = <b />;</script>\n<script src="./x.js"></script>\n');
    expect(result.scripts.map((s) => s.lang)).toEqual(['jsx']);
    expect(result.scriptsNotRead).toBeUndefined();
  });

  it('skips a script in another language and says which', () => {
    const text = '<script lang="coffee">\nimport { FailteCard } from "@failte/ds-vue"\n</script>\n<script setup>const a = 1;</script>\n<template><FailteCard /></template>';
    const result = parseVue('Test.vue', text);
    expect(result.scriptsNotRead).toEqual(['coffee']);
    expect(result.scripts.map((s) => [s.setup, s.lang])).toEqual([[true, 'js']]);
    expect(result.errors).toEqual([]);
    expect(result.template.map((e) => e.tag)).toEqual(['FailteCard']);
  });

  it('gives one warning for scripts that are not read', () => {
    expect(scriptNotReadWarning('src/Card.vue', ['coffee'])).toEqual({
      level: 'warning',
      message: "src/Card.vue: the script is written in coffee, so its imports aren't read.",
      file: 'src/Card.vue',
    });
    expect(scriptNotReadWarning('src/Card.vue', ['coffee', 'coffee']).message).toBe(
      "src/Card.vue: 2 scripts are written in coffee, so their imports aren't read.",
    );
  });

  it('keeps positions with Windows line ends and a byte order mark', async () => {
    const path = join(tmp, 'Crlf.vue');
    await writeFile(path, '﻿<template>\r\n  <div>\r\n    <Card />\r\n  </div>\r\n</template>\r\n<script>\r\nconst x = (;\r\n</script>\r\n');
    const result = parsed(parseVueFile(path));
    expect(flatten(result.template).map((e) => [e.tag, e.line, e.column])).toEqual([['div', 2, 3], ['Card', 3, 5]]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ line: 7, column: 12 });
  });
});

describe('attributes', () => {
  it('records each kind as written, at its position', () => {
    const text = [
      '<template>',
      '  <Card title="Hi" disabled :open="isOpen" v-bind:size.camel="s" :[key]="v" v-bind="rest" @click.stop="go" v-on="handlers" v-model="name" v-slot:item="{ row }" />',
      '</template>',
    ].join('\n');
    const [card] = parseVue('Test.vue', text).template;
    expect(card!.attributes).toEqual([
      { kind: 'static', name: 'title', value: 'Hi', line: 2, column: 9 },
      { kind: 'static', name: 'disabled', value: null, line: 2, column: 20 },
      { kind: 'bound', name: 'open', expression: 'isOpen', modifiers: [], line: 2, column: 29 },
      { kind: 'bound', name: 'size', expression: 's', modifiers: ['camel'], line: 2, column: 44 },
      { kind: 'bound', name: null, expression: 'v', modifiers: [], line: 2, column: 66 },
      { kind: 'spread', expression: 'rest', line: 2, column: 77 },
      { kind: 'event', name: 'click', expression: 'go', modifiers: ['stop'], line: 2, column: 91 },
      { kind: 'event', name: null, expression: 'handlers', modifiers: [], line: 2, column: 108 },
      { kind: 'directive', name: 'model', expression: 'name', modifiers: [], line: 2, column: 124 },
      { kind: 'directive', name: 'slot', argument: 'item', expression: '{ row }', modifiers: [], line: 2, column: 139 },
    ]);
  });

  it('keeps entities as written', () => {
    const [el] = parseVue('Test.vue', '<template><Card title="a &amp; b" /></template>').template;
    expect(el!.attributes[0]).toMatchObject({ value: 'a &amp; b' });
  });
});

describe('templates', () => {
  it('finds tags inside v-if, v-for, slots and nested templates, but not in comments', () => {
    const text = `<template>
  <Card v-if="a"><Button /></Card>
  <Card v-else-if="b" />
  <Item v-for="x in xs" :key="x" />
  <List>
    <template #row="{ item }"><Row :item="item" /></template>
    <template v-if="c"><template v-for="y in ys"><Cell /></template></template>
  </List>
  <!-- <Hidden /> -->
  <slot name="footer"><Fallback /></slot>
</template>`;
    expect(tags(text)).toEqual(['Card', 'Button', 'Card', 'Item', 'List', 'template', 'Row', 'template', 'template', 'Cell', 'slot', 'Fallback']);
    const kinds = flatten(parseVue('Test.vue', text).template).map((e) => e.kind);
    expect(kinds).toEqual(['component', 'component', 'component', 'component', 'component', 'template', 'component', 'template', 'template', 'component', 'slot', 'component']);
  });

  it('reads only the first template block, and none when there is none', () => {
    expect(tags('<template><A /></template>\n<template><B /></template>')).toEqual(['A']);
    expect(parseVue('Test.vue', '<script>export default {}</script>').template).toEqual([]);
  });

  it('reads Vue 2 filters, slot-scope and .sync', () => {
    const text = `<template>
  <div>
    <Price :amount="total | currency" />
    <Table><template slot="row" slot-scope="{ item }"><Row :item="item" /></template></Table>
    <Dialog :visible.sync="shown" />
  </div>
</template>`;
    const result = parseVue('Test.vue', text);
    expect(result.errors).toEqual([]);
    expect(flatten(result.template).map((e) => e.tag)).toEqual(['div', 'Price', 'Table', 'template', 'Row', 'Dialog']);
  });
});

describe('templates that are not read', () => {
  it('skips a pug template', () => {
    const result = parseVue('Test.vue', '<template lang="pug">\nCard(title="x")\n  Button\n</template>');
    expect(result.template).toEqual([]);
    expect(result.templateNotRead).toEqual({ lang: 'pug' });
    expect(result.errors).toEqual([]);
  });

  it('skips a template loaded with src', () => {
    const result = parseVue('Test.vue', '<template src="./card.html"></template>');
    expect(result.templateNotRead).toEqual({ src: './card.html' });
  });

  it('reads lang="html" as a normal template', () => {
    const result = parseVue('Test.vue', '<template lang="html"><Card /></template>');
    expect(result.templateNotRead).toBeUndefined();
    expect(result.template.map((e) => e.tag)).toEqual(['Card']);
  });

  it('gives one warning for the file', () => {
    expect(templateNotReadWarning('src/Card.vue', { lang: 'pug' })).toEqual({
      level: 'warning',
      message: "src/Card.vue: the template is written in pug, so its tags aren't counted.",
      file: 'src/Card.vue',
    });
    expect(templateNotReadWarning('src/Card.vue', { src: './card.html' }).message).toBe(
      "src/Card.vue: the template is loaded from ./card.html, so its tags aren't counted.",
    );
  });
});

describe('errors', () => {
  it('reports a missing end tag and still finds the tags', () => {
    const text = '<template>\n  <div>\n    <Card>\n      <Button />\n  </div>\n</template>';
    const result = parseVue('Test.vue', text);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errors[0]).toMatchObject({ line: 3, column: 5 });
    expect(flatten(result.template).map((e) => e.tag)).toEqual(['div', 'Card', 'Button']);
  });

  it('reports a tag left without its ">"', () => {
    const text = '<template>\n  <div>\n    <Card :x="a" <Button />\n    <Badge />\n  </div>\n</template>';
    const result = parseVue('Test.vue', text);
    expect(result.errors[0]).toMatchObject({ line: 3, column: 18 });
    expect(result.errors[0]!.message).toContain('missing its ">"');
    expect(flatten(result.template).map((e) => e.tag)).toEqual(['div', 'Card', 'Badge']);
  });

  it('puts script errors at their file position, in file order with template errors', () => {
    const text = '<template>\n  <div>\n</template>\n<script setup lang="ts">\nconst a = ;\n</script>';
    const result = parseVue('Test.vue', text);
    const lines = result.errors.map((e) => e.line);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    expect(result.errors.at(-1)).toMatchObject({ line: 5, column: 11 });
  });

  it('never prints while parsing', () => {
    const warn = console.warn;
    const error = console.error;
    const printed: unknown[] = [];
    console.warn = (...args: unknown[]) => printed.push(args);
    console.error = (...args: unknown[]) => printed.push(args);
    try {
      parseVue('Test.vue', '<template><div><Card :x.sync="a" <B></template><script>const = ;</script>');
    } finally {
      console.warn = warn;
      console.error = error;
    }
    expect(printed).toEqual([]);
  });

  it('gives the reason a file cannot be read', async () => {
    expect(parseVueFile(join(tmp, 'Missing.vue'))).toEqual({ unreadable: 'the file does not exist' });
    const latin1 = join(tmp, 'Latin1.vue');
    await writeFile(latin1, Uint8Array.from([0x3c, 0x74, 0xe9, 0xff]));
    expect(parseVueFile(latin1)).toEqual({ unreadable: 'not UTF-8 text' });
  });
});
