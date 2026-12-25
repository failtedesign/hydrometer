import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VUE_CONTRACT_VERSION } from '../src/adapters/vue.js';
import { runScan } from '../src/commands/scan.js';
import { CONTRACT, SAMPLES, checkResults, fakeIo, readLines, scanFiles, type Line } from './helpers.js';
import './every-source.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'vue-test-'));
});
afterEach(async () => {
  // Every instances.jsonl and diagnostics.jsonl written here is checked against the contract.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const DS = '@failte/ds-vue';
const CONFIG = { platforms: { vue: { packages: [DS] } } };

/** Scans `files`, keeping only the diagnostics about a file, not the repo's, such as "not in a git repo". */
async function scan(files: Record<string, unknown>, config: unknown = CONFIG) {
  const result = await scanFiles(tmp, files, config);
  return { ...result, diagnostics: result.diagnostics.filter((d) => d.file) };
}

/** A `.vue` file with a `<script setup>` block and a template. */
const sfc = (script: string, template: string) => `<script setup lang="ts">\n${script}\n</script>\n\n<template>\n${template}\n</template>\n`;

/** Each instance as `component source`, with the Vue fields when set. */
function summary(instances: Line[]): string[] {
  return instances.map((i) =>
    [
      i.component ?? '(unresolved)',
      i.source,
      i.alias ? `alias=${i.alias}` : '',
      i.parent ? `parent=${i.parent}` : '',
      i.via ? `via=${(i.via as string[]).join(',')}` : '',
      i.registered ? `registered=${i.registered}` : '',
      i.case ? `case=${i.case}` : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
}

describe('the Vue adapter', () => {
  it('was written for the contract version in contract.json', async () => {
    const contract = JSON.parse(await readFile(join(CONTRACT, 'contract.json'), 'utf8'));
    expect(VUE_CONTRACT_VERSION).toBe(contract.contractVersion);
  });
});

describe('files read', () => {
  it('reads .vue files and every JavaScript and TypeScript extension, but not declaration files', async () => {
    const h = `import { h } from 'vue';\nimport { Button } from '${DS}';\nexport const A = () => h(Button);\n`;
    const { instances } = await scan({
      'src/A.vue': sfc(`import { Button } from '${DS}';`, '  <Button />'),
      'src/b.js': h,
      'src/c.jsx': h,
      'src/d.mjs': h,
      'src/e.cjs': h,
      'src/f.ts': h,
      'src/g.tsx': h,
      'src/h.mts': h,
      'src/i.cts': h,
      'src/types.d.ts': h,
    });
    expect(instances.map((i) => i.file)).toEqual(['A.vue', 'b.js', 'c.jsx', 'd.mjs', 'e.cjs', 'f.ts', 'g.tsx', 'h.mts', 'i.cts'].map((f) => `src/${f}`));
  });

  it('writes each instance at the < of its tag or the start of its call, with its syntax', async () => {
    const { instances } = await scan({
      'src/App.vue': `<script setup lang="tsx">\nimport { h } from 'vue';\nimport { Card } from '${DS}';\nconst a = h(Card);\nconst b = <Card />;\n</script>\n\n<template>\n  <div>\n    <Card title="x" />\n  </div>\n</template>\n`,
    });
    expect(instances.map((i) => [i.line, i.column, i.syntax])).toEqual([
      [4, 11, 'h'],
      [5, 11, 'jsx'],
      [10, 5, 'template'],
    ]);
    expect(instances[2]).toMatchObject({ entry: 'vue', adapter: 'vue', platform: 'vue', component: 'Card', source: 'ds' });
  });
});

describe('the web-vue sample', () => {
  it('counts every instance by source, and warns about the file with a syntax error', async () => {
    const out = join(tmp, 'out');
    await runScan([SAMPLES, '--out', out], fakeIo());
    const repo = JSON.parse(await readFile(join(out, 'samples', 'snapshot.json'), 'utf8'));
    // The vue entry covers web-tailwind3 too, which adds two design system instances.
    expect(repo.instances.vue).toEqual({ ds: 13, unresolved: 1 });
    expect(repo.byCase).toEqual({ vue: { pascal: 12, kebab: 2 } });
    const diagnostics = await readLines(join(out, 'samples', 'diagnostics.jsonl'));
    expect(diagnostics.filter((d) => d.entry === 'vue')).toEqual([
      {
        level: 'warning',
        message:
          'apps/web-vue/src/components/PromoCard.vue:7:5: Element is missing end tag. (1 syntax error). Instances in this file are counted but may be incomplete.',
        file: 'apps/web-vue/src/components/PromoCard.vue',
        line: 7,
        column: 5,
        entry: 'vue',
        adapter: 'vue',
      },
    ]);
  });
});

describe('script bindings', () => {
  it('resolves <script setup> imports, aliases, namespaces and subcomponents', async () => {
    const { instances } = await scan({
      'src/App.vue': sfc(
        `import { Card, Button as Btn } from '${DS}';\nimport * as DS from '${DS}';\nimport { RouterLink } from 'vue-router';`,
        '  <Card />\n  <Btn />\n  <DS.Modal />\n  <DS.Modal.Header />\n  <RouterLink />',
      ),
    });
    expect(summary(instances)).toEqual([
      'Card ds case=pascal',
      'Button ds alias=Btn case=pascal',
      'Modal ds alias=DS.Modal case=pascal',
      'Modal.Header ds alias=DS.Modal.Header parent=Modal case=pascal',
      'RouterLink third-party case=pascal',
    ]);
  });

  it('resolves kebab-case tags to the same component, without an alias', async () => {
    const { instances } = await scan({
      'src/App.vue': sfc(`import { FailteModal, FailteButton as DsButton } from '${DS}';`, '  <FailteModal />\n  <failte-modal />\n  <ds-button />'),
    });
    expect(summary(instances)).toEqual(['FailteModal ds case=pascal', 'FailteModal ds case=kebab', 'FailteButton ds alias=DsButton case=kebab']);
  });

  it('names a .vue default import after its file, with or without the extension, and through a barrel', async () => {
    const { instances } = await scan({
      'src/App.vue': sfc(
        `import Badge from './components/UserBadge.vue';\nimport Panel from './components/Panel';\nimport { Avatar } from './components';`,
        '  <Badge />\n  <Panel />\n  <Avatar />',
      ),
      'src/components/UserBadge.vue': '<template><span /></template>\n',
      'src/components/Panel.vue': '<template><div /></template>\n',
      'src/components/Avatar.vue': '<template><img /></template>\n',
      'src/components/index.ts': `export { default as Avatar } from './Avatar.vue';\n`,
    });
    expect(summary(instances)).toEqual([
      'UserBadge local alias=Badge case=pascal',
      'Panel local case=pascal',
      'Avatar local via=src/components/index.ts case=pascal',
    ]);
  });

  it('counts a component declared in <script setup> as local', async () => {
    const { instances } = await scan({
      'src/App.vue': sfc(`import { defineComponent } from 'vue';\nconst Local = defineComponent({});`, '  <Local />'),
    });
    expect(summary(instances)).toEqual(['Local local case=pascal']);
  });

  it("doesn't let a template use a plain <script>'s imports without <script setup>", async () => {
    const { instances } = await scan({
      'src/App.vue': `<script>\nimport { Card } from '${DS}';\nexport default {};\n</script>\n<template><Card /></template>\n`,
    });
    expect(summary(instances)).toEqual(['(unresolved) unresolved case=pascal']);
  });

  it('lets a template use a plain <script> block\'s imports when the file also has <script setup>', async () => {
    const { instances } = await scan({
      'src/App.vue': `<script>\nimport { Card } from '${DS}';\n</script>\n<script setup>\nconst x = 1;\n</script>\n<template><Card /></template>\n`,
    });
    expect(summary(instances)).toEqual(['Card ds case=pascal']);
  });
});

describe('the components option', () => {
  it('resolves shorthand, renamed and kebab-case keys, with registered and alias', async () => {
    const { instances } = await scan({
      'src/Badge.vue': `<script lang="ts">
import { defineComponent } from 'vue';
import { FailteButton, FailteCard } from '${DS}';
import Avatar from './Avatar.vue';
export default defineComponent({
  components: { FailteButton, Box: FailteCard, 'user-avatar': Avatar },
});
</script>

<template>
  <failte-button />
  <Box />
  <user-avatar />
</template>
`,
      'src/Avatar.vue': '<template><img /></template>\n',
    });
    expect(summary(instances)).toEqual([
      'FailteButton ds registered=components-option case=kebab',
      'FailteCard ds alias=Box registered=components-option case=pascal',
      'Avatar local alias=UserAvatar registered=components-option case=kebab',
    ]);
  });

  it('reads the option from a plain export default object', async () => {
    const { instances } = await scan({
      'src/Badge.vue': `<script>\nimport { FailteButton } from '${DS}';\nexport default { components: { FailteButton } };\n</script>\n<template><FailteButton /></template>\n`,
    });
    expect(summary(instances)).toEqual(['FailteButton ds registered=components-option case=pascal']);
  });
  it('reads the option from Vue.extend', async () => {
    const { instances } = await scan({
      'src/Badge.vue': `<script lang="ts">\nimport Vue from 'vue';\nimport { FailteButton } from '${DS}';\nexport default Vue.extend({ components: { FailteButton } });\n</script>\n<template><failte-button /></template>\n`,
    });
    expect(summary(instances)).toEqual(['FailteButton ds registered=components-option case=kebab']);
  });

  it('reads the option from a class component decorator, @Component or @Options', async () => {
    const { instances } = await scan({
      'src/Badge.vue': `<script lang="ts">
import { Component, Vue } from 'vue-property-decorator';
import { FailteButton, FailteCard } from '${DS}';

@Component({ components: { FailteButton, Box: FailteCard } })
export default class Badge extends Vue {}
</script>

<template>
  <div><failte-button /><Box /></div>
</template>
`,
      'src/Card.vue': `<script lang="ts">
import { Options, Vue } from 'vue-class-component';
import { FailteCard } from '${DS}';

@Options({ components: { FailteCard } })
export default class Card extends Vue {}
</script>

<template><FailteCard /></template>
`,
    });
    expect(summary(instances)).toEqual([
      'FailteButton ds registered=components-option case=kebab',
      'FailteCard ds alias=Box registered=components-option case=pascal',
      'FailteCard ds registered=components-option case=pascal',
    ]);
  });
});

describe('global registration', () => {
  it('finds app.component and Vue.component calls in any file of the entry', async () => {
    const { instances } = await scan({
      'src/main.ts': `import { createApp } from 'vue';\nimport { FailteButton } from '${DS}';\nimport App from './App.vue';\ncreateApp(App).component('FailteButton', FailteButton).mount('#app');\n`,
      'src/legacy.js': `import Vue from 'vue';\nimport Badge from './Badge.vue';\nimport * as DS from '${DS}';\nVue.component('user-badge', Badge);\nVue.component('DsCard', DS.Card);\n`,
      'src/App.vue': '<template>\n  <FailteButton />\n  <failte-button />\n  <UserBadge />\n  <ds-card />\n</template>\n',
      'src/Badge.vue': '<template><span /></template>\n',
    });
    expect(summary(instances.filter((i) => i.file === 'src/App.vue'))).toEqual([
      'FailteButton ds registered=global case=pascal',
      'FailteButton ds registered=global case=kebab',
      'Badge local alias=UserBadge registered=global case=pascal',
      'Card ds alias=DsCard registered=global case=kebab',
    ]);
  });

  it("takes design system components a plugin registers from the entry's globalComponents", async () => {
    const { instances } = await scan(
      { 'src/App.vue': '<template>\n  <FailteTooltip />\n  <failte-tooltip />\n  <FailteBadge />\n</template>\n' },
      { platforms: { vue: { packages: [DS], globalComponents: ['FailteTooltip', 'failte-badge'] } } },
    );
    expect(summary(instances)).toEqual([
      'FailteTooltip ds registered=global case=pascal',
      'FailteTooltip ds registered=global case=kebab',
      'FailteBadge ds registered=global case=pascal',
    ]);
  });

  it('prefers an import, then the components option, to a global registration', async () => {
    const { instances } = await scan(
      {
        'src/Setup.vue': sfc(`import Card from './Card.vue';`, '  <Card />'),
        'src/Options.vue': `<script>\nimport Card from './Card.vue';\nexport default { components: { Card } };\n</script>\n<template><Card /></template>\n`,
        'src/Card.vue': '<template><div /></template>\n',
      },
      { platforms: { vue: { packages: [DS], globalComponents: ['Card'] } } },
    );
    expect(summary(instances)).toEqual(['Card local registered=components-option case=pascal', 'Card local case=pascal']);
  });
});

describe('tags that resolve to nothing', () => {
  it('counts them as unresolved, with one warning per tag at its first use, and a terminal line', async () => {
    const { instances, diagnostics, out } = await scan({
      'src/A.vue': '<template>\n  <RouterLink />\n  <router-link />\n  <RouterView />\n</template>\n',
      'src/B.vue': '<template>\n  <div><RouterLink /></div>\n</template>\n',
    });
    expect(summary(instances)).toEqual([
      '(unresolved) unresolved case=pascal',
      '(unresolved) unresolved case=kebab',
      '(unresolved) unresolved case=pascal',
      '(unresolved) unresolved case=pascal',
    ]);
    expect(diagnostics).toEqual([
      {
        level: 'warning',
        message:
          "src/A.vue:2:3: <RouterLink> isn't imported or registered, so its 3 uses are counted as unresolved. If it's a design system component registered by a plugin, add it to globalComponents.",
        file: 'src/A.vue',
        line: 2,
        column: 3,
        entry: 'vue',
        adapter: 'vue',
      },
      {
        level: 'warning',
        message:
          "src/A.vue:4:3: <RouterView> isn't imported or registered, so its 1 use is counted as unresolved. If it's a design system component registered by a plugin, add it to globalComponents.",
        file: 'src/A.vue',
        line: 4,
        column: 3,
        entry: 'vue',
        adapter: 'vue',
      },
    ]);
    expect(out).toContain("  2 Vue component tags aren't imported or registered (RouterLink, RouterView); see diagnostics.jsonl.\n");
  });

  it('gives one warning per entry', async () => {
    const { diagnostics } = await scan(
      { 'a/A.vue': '<template><Missing /></template>\n', 'b/B.vue': '<template><Missing /></template>\n' },
      { platforms: { one: { adapter: 'vue', packages: [DS], paths: ['a/**'] }, two: { adapter: 'vue', packages: [DS], paths: ['b/**'] } } },
    );
    expect(diagnostics.map((d) => [d.entry, d.file])).toEqual([
      ['one', 'a/A.vue'],
      ['two', 'b/B.vue'],
    ]);
  });
});

describe('what is not counted', () => {
  it("leaves out HTML and SVG elements, Vue's own components, slots, templates and <component> with no is", async () => {
    const { instances, diagnostics } = await scan({
      'src/App.vue': `<template>
  <div><svg><circle /></svg></div>
  <Transition><span /></Transition>
  <transition-group />
  <KeepAlive />
  <Teleport to="body" />
  <Suspense />
  <slot name="footer" />
  <template v-if="a"><p /></template>
  <component />
</template>
`,
    });
    expect(instances).toEqual([]);
    expect(diagnostics).toEqual([]);
  });

  it("leaves out Vue's own components in JSX and h()", async () => {
    const { instances } = await scan({
      'src/a.tsx': `import { Transition, KeepAlive, h } from 'vue';\nexport const A = () => <Transition />;\nexport const B = () => h(KeepAlive);\n`,
    });
    expect(instances).toEqual([]);
  });
});

describe('<component :is>', () => {
  it('resolves a static name, a string or an import, and leaves anything else unresolved without a warning', async () => {
    const { instances, diagnostics } = await scan({
      'src/App.vue': sfc(
        `import { shallowRef } from 'vue';\nimport { FailteCard } from '${DS}';\nimport * as DS from '${DS}';\nconst current = shallowRef(FailteCard);`,
        `  <component is="FailteCard" title="a" />\n  <component :is="'failte-card'" />\n  <component :is="FailteCard" />\n  <component :is="DS.Modal" />\n  <component :is="current" />\n  <component :is="flag ? A : B" />`,
      ),
    });
    expect(summary(instances)).toEqual([
      'FailteCard ds',
      'FailteCard ds',
      'FailteCard ds',
      'Modal ds alias=DS.Modal',
      '(unresolved) unresolved',
      '(unresolved) unresolved',
    ]);
    expect(instances[0]!.props).toEqual({ title: 'a' });
    expect(instances[4]!.props).toEqual({});
    expect(diagnostics).toEqual([]);
  });
});

describe('render functions and JSX', () => {
  it('counts h() imported from vue, and not h() from elsewhere or with a string', async () => {
    const { instances } = await scan({
      'src/a.ts': `import { h } from 'vue';\nimport * as Vue from 'vue';\nimport { Card } from '${DS}';\nexport const A = () => [h(Card, { title: 'x', size: 2 }), h('div'), Vue.h(Card)];\n`,
      'src/b.ts': `import { h } from 'snabbdom';\nimport { Card } from '${DS}';\nexport const B = () => h(Card);\n`,
    });
    expect(instances.map((i) => [i.file, i.component, i.syntax, i.props])).toEqual([
      ['src/a.ts', 'Card', 'h', { title: 'x', size: 2 }],
      ['src/a.ts', 'Card', 'h', {}],
    ]);
    expect(instances[0]!.case).toBeUndefined();
  });

  it("reads h()'s second argument as children when it isn't an object", async () => {
    const { instances } = await scan({
      'src/a.ts': `import { h } from 'vue';\nimport { Card } from '${DS}';\nexport const A = () => [h(Card, () => 'x'), h(Card, 'text'), h(Card, [h(Card)]), h(Card, props)];\n`,
    });
    expect(instances.map((i) => i.props)).toEqual([{}, {}, {}, {}, { '...': true }]);
  });

  it('counts JSX in .tsx files and <script lang="tsx"> blocks, without case', async () => {
    const { instances } = await scan({
      'src/Hero.tsx': `import { FailteButton } from '${DS}';\nexport const Hero = () => <FailteButton variant="primary" onClick={go} />;\n`,
      'src/Card.vue': `<script setup lang="tsx">\nimport { FailteCard } from '${DS}';\nconst Inner = () => <FailteCard />;\n</script>\n`,
    });
    expect(instances.map((i) => [i.file, i.component, i.syntax, i.case, i.props])).toEqual([
      ['src/Card.vue', 'FailteCard', 'jsx', undefined, {}],
      ['src/Hero.tsx', 'FailteButton', 'jsx', undefined, { variant: 'primary', onClick: { expression: true } }],
    ]);
  });
});

describe('template props', () => {
  it("follows Vue's rules for every kind of attribute", async () => {
    const { instances } = await scan({
      'src/App.vue': sfc(
        `import { Card } from '${DS}';`,
        `  <Card title="Hi" disabled max-length="3" :count="3" :neg="-1" :label="'x'" :on="true" :off="false" :none="null" :user="user" :aria-label.camel="t" v-bind="rest" @click="go" @update:model-value="set" @close.once v-model="name" v-model:heading="t" v-if="a" v-show="b" v-slot="{ x }" ref="card" class="c" />`,
      ),
    });
    expect(instances[0]!.props).toEqual({
      title: 'Hi',
      disabled: true,
      maxLength: '3',
      count: 3,
      neg: -1,
      label: 'x',
      on: true,
      off: false,
      none: null,
      user: { expression: true },
      ariaLabel: { expression: true },
      '...': true,
      onClick: { expression: true },
      'onUpdate:modelValue': { expression: true },
      onClose: true,
      modelValue: { expression: true },
      heading: { expression: true },
      ref: 'card',
      class: 'c',
    });
  });

  it('treats a dynamic name, :[key] or v-on="handlers", as a spread', async () => {
    const { instances } = await scan({
      'src/App.vue': sfc(`import { Card } from '${DS}';`, `  <Card :[key]="v" />\n  <Card v-on="handlers" />`),
    });
    expect(instances.map((i) => i.props)).toEqual([{ '...': true }, { '...': true }]);
  });

  it('keeps a Vue 2 filter as an expression', async () => {
    const { instances } = await scan({
      'src/App.vue': sfc(`import { Price } from '${DS}';`, `  <Price :amount="total | currency" :visible.sync="shown" />`),
    });
    expect(instances[0]!.props).toEqual({ amount: { expression: true }, visible: { expression: true } });
  });
});

describe('case', () => {
  it("prints a line when an entry's tags are written both ways, and none when they aren't", async () => {
    const both = await scan({ 'src/App.vue': sfc(`import { Card } from '${DS}';`, '  <Card />\n  <card />\n  <Card />') });
    expect(both.repo.byCase).toEqual({ vue: { pascal: 2, kebab: 0 } });
    expect(both.out).not.toContain('written both ways');

    await rm(join(tmp, 'repo'), { recursive: true });
    const mixed = await scan({ 'src/App.vue': sfc(`import { FailteCard } from '${DS}';`, '  <FailteCard />\n  <failte-card />\n  <FailteCard />') });
    expect(mixed.repo.byCase).toEqual({ vue: { pascal: 2, kebab: 1 } });
    expect(mixed.out).toContain('  vue: tags are written both ways (2 PascalCase, 1 kebab-case).\n');
  });
});

describe('files with problems', () => {
  it('marks instances in a file with syntax errors recovered, with one warning', async () => {
    const { instances, diagnostics, code } = await scan({
      'src/App.vue': sfc(`import { Card } from '${DS}';`, '  <div>\n    <Card />'),
    });
    expect(code).toBe(0);
    expect(instances.map((i) => [i.component, i.recovered])).toEqual([['Card', true]]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.message).toMatch(/^src\/App\.vue:6:3: Element is missing end tag\. \(1 syntax error\)\./);
  });

  it('reports a tag missing its ">" as markup Vue accepts, not a syntax error', async () => {
    const { instances, diagnostics } = await scan({
      'src/App.vue': sfc(`import { Card, Button } from '${DS}';`, '  <Card :x="a" <Button />\n  <Button />'),
    });
    expect(instances.every((i) => i.recovered)).toBe(true);
    expect(diagnostics.map((d) => d.message)).toEqual([
      'src/App.vue:6:16: Unexpected "<" in an attribute name: a tag before it may be missing its ">". (1 markup problem). This isn\'t a syntax error, but instances in this file may be misread.',
    ]);
  });

  it('warns about a pug template and a script in another language', async () => {
    const { instances, diagnostics } = await scan({
      'src/Pug.vue': '<template lang="pug">\nCard\n</template>\n',
      'src/Coffee.vue': '<script lang="coffee">\nimport { Card } from "x"\n</script>\n<template><div /></template>\n',
    });
    expect(instances).toEqual([]);
    expect(diagnostics.map((d) => d.message)).toEqual([
      "src/Coffee.vue: the script is written in coffee, so its imports aren't read.",
      "src/Pug.vue: the template is written in pug, so its tags aren't counted.",
    ]);
  });

  it("skips a file that can't be read, with its reason", async () => {
    const { instances, diagnostics } = await scan({ 'src/App.vue': Uint8Array.from([0x3c, 0xff, 0xfe]) });
    expect(instances).toEqual([]);
    expect(diagnostics.map((d) => d.message)).toEqual(['src/App.vue: not UTF-8 text, so it was skipped.']);
  });
});
