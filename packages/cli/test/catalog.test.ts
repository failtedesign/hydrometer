import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isPascalCase } from '../src/catalog/classify.js';
import { exportsTypes } from '../src/catalog/entry.js';
import { barePascalNames, bareTagNames, pascalWords } from '../src/catalog/names.js';
import { CATALOG_FILE, CONFIG_FILE } from '../src/constants.js';
import { main } from '../src/main.js';
import { ALL_DS, SAMPLES, fakeIo, writeFiles } from './helpers.js';

interface Entry {
  canonical: string;
  subcomponents?: string[];
  platforms: Record<string, string>;
}

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'catalog-test-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function readCatalog(dir: string): Promise<{ description: string; components: Entry[] }> {
  return JSON.parse(await readFile(join(dir, CATALOG_FILE), 'utf8'));
}

function byCanonical(entries: Entry[]): Record<string, Entry> {
  return Object.fromEntries(entries.map((e) => [e.canonical, e]));
}

/** A copy of samples/ without its hand-written config and catalog. */
async function copySamples(): Promise<string> {
  const dir = join(tmp, 'samples');
  await cp(SAMPLES, dir, { recursive: true });
  await rm(join(dir, CONFIG_FILE));
  await rm(join(dir, CATALOG_FILE));
  return dir;
}

describe('drafting the catalog for samples/', () => {
  it('matches the hand-written samples/ds-components.json', async () => {
    const dir = await copySamples();
    // The one question left is which directives to count: the tooltip, by number, and not the tracker.
    const io = fakeIo(['1']);
    expect(await main(['init', '--dir', dir, '--ds', ...ALL_DS], io)).toBe(0);

    const expected = JSON.parse(await readFile(join(SAMPLES, CATALOG_FILE), 'utf8')) as { components: Entry[]; ignored: unknown };
    const draft = await readCatalog(dir);
    expect(byCanonical(draft.components)).toEqual(byCanonical(expected.components));
    expect(draft.components).toHaveLength(expected.components.length);
    expect((draft as unknown as { ignored: unknown }).ignored).toEqual(expected.ignored);
    expect(io.out()).toContain(
      'Directives in @failte/ds-angular:\n  1. [ftngTooltip]  1 use  (FtngTooltipDirective)\n  2. [ftngTrack]    1 use  (FtngTrackDirective)\n',
    );
    expect(io.out()).toContain('Drafted ds-components.json with 14 components, 1 of them a directive.');
    expect(io.out()).toContain('Wrote ds-scanner.config.json and ds-components.json. Review both');
    // Everything in the catalog is clear-cut, so there's nothing to check.
    expect(io.out()).not.toContain('\nCheck:\n');
  });

  it('leaves out hooks and type-only exports', async () => {
    const dir = await copySamples();
    await main(['init', '--dir', dir, '--ds', '@failte/ds-react'], fakeIo());
    const text = await readFile(join(dir, CATALOG_FILE), 'utf8');
    expect(text).not.toContain('useTheme');
    expect(text).not.toContain('ButtonProps');
  });

  it('contains no product name', async () => {
    const dir = await copySamples();
    await main(['init', '--dir', dir, '--ds', ...ALL_DS], fakeIo());
    const brand = JSON.parse(await readFile(join(SAMPLES, '../packages/cli/brand.json'), 'utf8')) as { name: string };
    expect((await readFile(join(dir, CATALOG_FILE), 'utf8')).toLowerCase()).not.toContain(brand.name.toLowerCase());
  });
});

describe('an existing catalog', () => {
  it('is never overwritten, even with --force', async () => {
    const dir = await copySamples();
    await writeFile(join(dir, CATALOG_FILE), '{"edited": true}');
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--force', '--ds', ...ALL_DS], io)).toBe(0);
    expect(await readFile(join(dir, CATALOG_FILE), 'utf8')).toBe('{"edited": true}');
    expect(io.out()).toContain('Kept the existing ds-components.json');
    expect(io.out()).toContain('Wrote ds-scanner.config.json. Review it');
  });

  it('is not drafted with --no-catalog', async () => {
    const dir = await copySamples();
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--no-catalog', '--ds', ...ALL_DS], io)).toBe(0);
    expect(existsSync(join(dir, CATALOG_FILE))).toBe(false);
    expect(existsSync(join(dir, CONFIG_FILE))).toBe(true);
    expect(io.out()).not.toContain(CATALOG_FILE);
  });
});

/** An app using built design system packages from node_modules, as a client repo would. */
const BUILT_REPO = {
  'package.json': {
    name: 'shop',
    dependencies: { react: '^18', '@failte/react': '^2', '@failte/vue': '^2', '@failte/angular': '^2', vue: '^3' },
  },
  // React, with types behind an exports condition and ESM-style .js specifiers.
  'node_modules/@failte/react/package.json': {
    name: '@failte/react',
    version: '2.0.0',
    peerDependencies: { react: '^18' },
    exports: { '.': { import: { types: './dist/index.d.mts', default: './dist/index.mjs' } }, './package.json': './package.json' },
  },
  'node_modules/@failte/react/dist/index.d.mts': [
    "export { Button, type ButtonProps } from './Button.js';",
    "export * from './Card.js';",
    "export { Modal } from './Modal.js';",
    "export { useTheme, ThemeContext, Icons, CreateTheme } from './theme.js';",
    "export { Chart } from '@failte/charts';",
  ].join('\n'),
  'node_modules/@failte/react/dist/Button.d.ts': [
    "import * as React from 'react';",
    'export interface ButtonProps { variant?: string }',
    'export declare const Button: React.ForwardRefExoticComponent<ButtonProps & React.RefAttributes<HTMLButtonElement>>;',
  ].join('\n'),
  'node_modules/@failte/react/dist/Card.d.ts': [
    "import * as react_jsx_runtime from 'react/jsx-runtime';",
    'export declare function Card(props: { title?: string }): react_jsx_runtime.JSX.Element;',
    'export type CardProps = { title?: string };',
  ].join('\n'),
  'node_modules/@failte/react/dist/Modal.d.ts': [
    'declare function ModalRoot(props: { open: boolean }): JSX.Element | null;',
    'declare function ModalHeader(): JSX.Element;',
    'declare function ModalBody(): JSX.Element;',
    'export declare const Modal: typeof ModalRoot & { Header: typeof ModalHeader; Body: typeof ModalBody; displayName: string };',
  ].join('\n'),
  'node_modules/@failte/react/dist/theme.d.ts': [
    "import * as React from 'react';",
    'export declare function useTheme(): { mode: string };',
    'export declare const ThemeContext: React.Context<{ mode: string }>;',
    'export declare const Icons: Record<string, string>;',
    'export declare function CreateTheme(): { mode: string };',
  ].join('\n'),
  // Vue, built by vue-tsc into .vue.d.ts files, in both of its output styles.
  'node_modules/@failte/vue/package.json': { name: '@failte/vue', peerDependencies: { vue: '^3' }, types: 'dist/index.d.ts' },
  'node_modules/@failte/vue/dist/index.d.ts': [
    "export { default as FtButton } from './FtButton.vue';",
    "export { default as FtCard } from './FtCard.vue';",
    "export { default as FtModal } from './FtModal.vue';",
    "export { useToast } from './toast';",
  ].join('\n'),
  'node_modules/@failte/vue/dist/FtButton.vue.d.ts':
    "declare const _default: import('vue').DefineComponent<{ variant?: string }>;\nexport default _default;",
  'node_modules/@failte/vue/dist/FtCard.vue.d.ts':
    "declare const __VLS_export: import('vue').DefineComponent<{}>;\ndeclare const _default: typeof __VLS_export;\nexport default _default;",
  'node_modules/@failte/vue/dist/FtModal.vue.d.ts':
    "declare const _default: __VLS_WithSlots<import('vue').DefineComponent<{}>, {}>;\nexport default _default;",
  'node_modules/@failte/vue/dist/toast.d.ts': 'export declare function useToast(): void;',
  // Angular, built by ng-packagr: selectors live in the ɵcmp type.
  'node_modules/@failte/angular/package.json': {
    name: '@failte/angular',
    peerDependencies: { '@angular/core': '^18' },
    typings: 'index.d.ts',
  },
  'node_modules/@failte/angular/index.d.ts': "export * from './lib/button';\nexport * from './lib/tooltip';",
  'node_modules/@failte/angular/lib/button.d.ts': [
    "import * as i0 from '@angular/core';",
    'export declare class FtButtonComponent {',
    '  static ɵfac: i0.ɵɵFactoryDeclaration<FtButtonComponent, never>;',
    '  static ɵcmp: i0.ɵɵComponentDeclaration<FtButtonComponent, "ft-button, [ftButton]", never, {}, {}, never, ["*"], true, never>;',
    '}',
    'export declare class FtLinkComponent {',
    '  static ɵcmp: i0.ɵɵComponentDeclaration<FtLinkComponent, "a[ftLink]", never, {}, {}, never, ["*"], true, never>;',
    '}',
    'export declare class ButtonService {}',
  ].join('\n'),
  'node_modules/@failte/angular/lib/tooltip.d.ts': [
    "import * as i0 from '@angular/core';",
    'export declare class FtTooltipDirective {',
    '  static ɵdir: i0.ɵɵDirectiveDeclaration<FtTooltipDirective, "[ftTooltip]", never, {}, {}, never, never, true, never>;',
    '}',
    'export declare class FtCardComponent {',
    '  static ɵcmp: i0.ɵɵComponentDeclaration<FtCardComponent, "ft-card", never, {}, {}, never, never, true, never>;',
    '}',
  ].join('\n'),
};

describe('drafting from built packages', () => {
  it('reads .d.ts files from node_modules on every platform', async () => {
    await writeFiles(tmp, BUILT_REPO);
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/react', '@failte/vue', '@failte/angular'], io)).toBe(0);

    expect(byCanonical((await readCatalog(tmp)).components)).toEqual({
      Button: { canonical: 'Button', platforms: { react: 'Button', vue: 'FtButton', angular: 'ft-button, [ftButton]' } },
      Card: { canonical: 'Card', platforms: { react: 'Card', vue: 'FtCard', angular: 'ft-card' } },
      // An attribute component is a component, named like the tag ft-link.
      Link: { canonical: 'Link', platforms: { angular: 'a[ftLink]' } },
      Modal: {
        canonical: 'Modal',
        subcomponents: ['Modal.Header', 'Modal.Body'],
        platforms: { react: 'Modal', vue: 'FtModal' },
      },
    });

    const out = io.out();
    // Exports that might be components are listed for the user to check, with the reason.
    expect(out).toContain('Icons (its type is Record<string, string>)');
    expect(out).toContain('CreateTheme (it returns { mode: string })');
    expect(out).toContain('Chart (could not follow it: it comes from @failte/charts)');
    expect(out).not.toContain('FtLinkComponent');
    // Without a terminal to ask in, a directive is listed for the user to choose later.
    expect(out).toContain('This directive is not counted: [ftTooltip] (0 uses).');
    // Hooks, contexts and services are left out without a note.
    for (const name of ['useTheme', 'ThemeContext', 'useToast', 'FtTooltipDirective', 'ButtonService']) {
      expect(out).not.toContain(name);
    }
  });
});

describe('Angular NgModules', () => {
  it("reads the components an NgModule exports in built declarations, through modules it exports, and leaves out another package's", async () => {
    await writeFiles(tmp, {
      'package.json': { dependencies: { '@angular/core': '^18', '@failte/angular': '^1' } },
      'node_modules/@failte/angular/package.json': { name: '@failte/angular', peerDependencies: { '@angular/core': '^18' }, typings: 'index.d.ts' },
      'node_modules/@failte/angular/index.d.ts': "export * from './lib/layout.module';",
      'node_modules/@failte/angular/lib/layout.module.d.ts': [
        "import * as i0 from '@angular/core';",
        "import * as i1 from './panel.module';",
        "import * as i2 from '@angular/common';",
        'export declare class FtLayoutModule {',
        '  static ɵmod: i0.ɵɵNgModuleDeclaration<FtLayoutModule, never, [typeof i1.FtPanelModule], [typeof i1.FtPanelModule, typeof i2.CommonModule]>;',
        '}',
      ].join('\n'),
      'node_modules/@failte/angular/lib/panel.module.d.ts': [
        "import * as i0 from '@angular/core';",
        "import * as i1 from './panel.component';",
        'export declare class FtPanelModule {',
        '  static ɵmod: i0.ɵɵNgModuleDeclaration<FtPanelModule, never, [typeof i1.FtPanelComponent, typeof i1.FtCollapseDirective], [typeof i1.FtPanelComponent, typeof i1.FtCollapseDirective]>;',
        '}',
      ].join('\n'),
      'node_modules/@failte/angular/lib/panel.component.d.ts': [
        "import * as i0 from '@angular/core';",
        'export declare class FtPanelComponent {',
        '  static ɵcmp: i0.ɵɵComponentDeclaration<FtPanelComponent, "ft-panel", never, {}, {}, never, ["*"], true, never>;',
        '}',
        'export declare class FtCollapseDirective {',
        '  static ɵdir: i0.ɵɵDirectiveDeclaration<FtCollapseDirective, "[ftCollapse]", never, {}, {}, never, never, true, never>;',
        '}',
      ].join('\n'),
    });
    // No directives.
    const io = fakeIo(['', '']);
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/angular'], io)).toBe(0);
    expect((await readCatalog(tmp)).components).toEqual([{ canonical: 'Panel', platforms: { angular: 'ft-panel' } }]);
    // The module's directive is offered like any other, and CommonModule, from another package, isn't listed.
    expect(io.out()).toContain('1. [ftCollapse]  0 uses  (FtCollapseDirective)');
    expect(io.out()).not.toContain('CommonModule');
  });
});

describe('packages from other build tools and monorepos', () => {
  it('reads a Vue package whose declarations import .ts paths, wrap components with slots, and export directives', async () => {
    await writeFiles(tmp, {
      'package.json': { dependencies: { vue: '^3', '@failte/vue-kit': '^2' } },
      'node_modules/@failte/vue-kit/package.json': { name: '@failte/vue-kit', peerDependencies: { vue: '^3' }, types: 'dist/index.d.ts' },
      // vue-tsc with allowImportingTsExtensions keeps the .ts in the path; the file is index.d.ts.
      'node_modules/@failte/vue-kit/dist/index.d.ts': "export * from './components/index.ts';",
      'node_modules/@failte/vue-kit/dist/components/index.d.ts': [
        "export { default as FtTabs } from './FtTabs.vue';",
        "export { default as FtBadge } from './FtBadge.vue';",
        "export { default as Tooltip } from './tooltip.ts';",
      ].join('\n'),
      'node_modules/@failte/vue-kit/dist/components/FtTabs.vue.d.ts': [
        "declare const __VLS_component: import('vue').DefineComponent<{ active?: string }>;",
        "declare const _default: __VLS_WithTemplateSlots<typeof __VLS_component, { default?(_: {}): any }>;",
        'export default _default;',
      ].join('\n'),
      'node_modules/@failte/vue-kit/dist/components/FtBadge.vue.d.ts':
        "declare const _default: import('vue').DefineComponent<{ tone?: string }>;\nexport default _default;",
      'node_modules/@failte/vue-kit/dist/components/tooltip.d.ts':
        "declare const _default: import('vue').ObjectDirective<HTMLElement, string>;\nexport default _default;",
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/vue-kit'], io)).toBe(0);
    expect(byCanonical((await readCatalog(tmp)).components)).toEqual({
      FtBadge: { canonical: 'FtBadge', platforms: { vue: 'FtBadge' } },
      FtTabs: { canonical: 'FtTabs', platforms: { vue: 'FtTabs' } },
    });
    // A directive is left out without a note.
    expect(io.out()).not.toContain('Tooltip');
  });

  it('follows a pnpm workspace alias to an unbuilt React Native package, through its source field', async () => {
    await writeFiles(tmp, {
      'package.json': { name: 'failte-mobile', private: true },
      'pnpm-workspace.yaml': 'packages:\n  - apps/*\n  - libs/*\n',
      // The app imports the design system as @failte/native; the package in the repo is @failte/native-kit.
      'apps/mobile/package.json': {
        name: 'mobile',
        dependencies: { react: '^18', 'react-native': '^0.76', '@failte/native': 'workspace:@failte/native-kit@*' },
      },
      'apps/mobile/src/Home.tsx': [
        "import { Banner, H1 } from '@failte/native';",
        'export function Home() { return <><H1>Hello</H1><Banner title="Hi" /></>; }',
      ].join('\n'),
      // Its types are a build output that doesn't exist yet; source says where the code starts.
      'libs/native-kit/package.json': {
        name: '@failte/native-kit',
        source: 'src/index',
        types: 'lib/typescript/src/index.d.ts',
        peerDependencies: { react: '*', 'react-native': '*' },
      },
      'libs/native-kit/src/index.tsx': [
        "import { Text, View } from 'react-native';",
        'export function H1(props: { children: string }) { return <Text>{props.children}</Text>; }',
        'export function Banner(props: { title: string }) { return <View><Text>{props.title}</Text></View>; }',
        'export const IO_SPACING = 8;',
      ].join('\n'),
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/native'], io)).toBe(0);
    expect(byCanonical((await readCatalog(tmp)).components)).toEqual({
      Banner: { canonical: 'Banner', platforms: { 'react-native': 'Banner' } },
      H1: { canonical: 'H1', platforms: { 'react-native': 'H1' } },
    });
  });
});

describe('packages that cannot be read', () => {
  it('still writes the config when a package is not installed', async () => {
    await writeFiles(tmp, { 'package.json': { dependencies: { react: '^18', '@failte/ui': '^1' } } });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/ui'], io)).toBe(0);
    expect(existsSync(join(tmp, CONFIG_FILE))).toBe(true);
    expect(existsSync(join(tmp, CATALOG_FILE))).toBe(false);
    expect(io.out()).toContain(
      '@failte/ui is not installed, so its components are not in ds-components.json. Install dependencies and run init again with --force.',
    );
    expect(io.out()).toContain('Found no components in the design system packages, so ds-components.json was not written.');
  });

  it('says to delete the draft before trying again when one was written', async () => {
    const dir = await copySamples();
    // The React app also uses a package nobody installed.
    await writeFiles(dir, {
      'apps/web-react/package.json': {
        name: 'web-react',
        dependencies: { react: '^18', '@failte/ds-react': '^4', '@failte/charts': '^1' },
      },
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', dir, '--ds', '@failte/ds-react', '@failte/charts'], io)).toBe(0);
    expect(io.out()).toContain(
      '@failte/charts is not installed, so its components are not in ds-components.json. Install dependencies, delete ds-components.json and run init again with --force.',
    );
    expect(existsSync(join(dir, CATALOG_FILE))).toBe(true);
  });

  it('notes a package without type declarations or a manifest', async () => {
    await writeFiles(tmp, {
      'package.json': { dependencies: { react: '^18', lit: '^3', '@failte/ui': '^1', '@failte/wc': '^1' } },
      'node_modules/@failte/ui/package.json': { name: '@failte/ui', peerDependencies: { react: '^18' }, main: 'index.js' },
      'node_modules/@failte/wc/package.json': { name: '@failte/wc', dependencies: { lit: '^3' } },
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/ui', '@failte/wc'], io)).toBe(0);
    expect(io.out()).toContain('@failte/ui has no type declarations');
    expect(io.out()).toContain('@failte/wc has no Custom Elements Manifest');
  });
});

describe('source packages', () => {
  it('finds static subcomponents and keeps same-named components apart', async () => {
    await writeFiles(tmp, {
      'package.json': { dependencies: { react: '^18', '@failte/old': '^1', '@failte/new': '^1' } },
      'node_modules/@failte/old/package.json': { name: '@failte/old', peerDependencies: { react: '^18' }, types: 'src/index.ts' },
      'node_modules/@failte/old/src/index.ts': "export { Card } from './Card';",
      'node_modules/@failte/old/src/Card.tsx': [
        'export function Card() { return <div />; }',
        'function CardHeader() { return <header />; }',
        'Card.Header = CardHeader;',
      ].join('\n'),
      'node_modules/@failte/new/package.json': { name: '@failte/new', peerDependencies: { react: '^18' }, types: 'index.ts' },
      'node_modules/@failte/new/index.ts': [
        "import { forwardRef } from 'react';",
        'export const Card = forwardRef(function Card() { return null; });',
        'export class Table extends React.Component { static Row = () => null; }',
        "export const tokens = { color: 'red' };",
      ].join('\n'),
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/old', '@failte/new'], io)).toBe(0);
    expect(byCanonical((await readCatalog(tmp)).components)).toEqual({
      Card: { canonical: 'Card', subcomponents: ['Card.Header'], platforms: { react: 'Card' } },
      Card2: { canonical: 'Card2', platforms: { react: 'Card' } },
      Table: { canonical: 'Table', subcomponents: ['Table.Row'], platforms: { react: 'Table' } },
    });
    expect(io.out()).toContain('Card and Card both have the canonical name Card on react');
  });
});

describe('canonical names', () => {
  it('removes a prefix shared by two or more tags', () => {
    expect(bareTagNames('@x/ng', ['ftng-button', 'ftng-text-field']).bare).toEqual(
      new Map([['ftng-button', 'Button'], ['ftng-text-field', 'TextField']]),
    );
  });

  it('removes the scope as a prefix, even from one name', () => {
    expect(bareTagNames('@failte/wc', ['failte-badge'])).toEqual({ bare: new Map([['failte-badge', 'Badge']]) });
    expect(barePascalNames('@failte/vue', ['FailteButton']).bare.get('FailteButton')).toBe('Button');
  });

  it('keeps names whole when the prefix is unclear, with a note', () => {
    const one = bareTagNames('@x/ng', ['ftng-button']);
    expect(one.bare.get('ftng-button')).toBe('FtngButton');
    expect(one.note).toContain("its prefix can't be told");

    const mixed = bareTagNames('@x/wc', ['ab-button', 'cd-card']);
    expect(mixed.bare.get('cd-card')).toBe('CdCard');
    expect(mixed.note).toContain("don't share a prefix");

    const two = barePascalNames('@x/vue', ['CardHeader', 'CardBody']);
    expect(two.bare.get('CardHeader')).toBe('CardHeader');
    expect(two.note).toContain('may share the prefix "Card"');
  });

  it('removes a first word shared by three or more names', () => {
    const { bare, note } = barePascalNames('carbon-vue', ['CvButton', 'CvCard', 'CvTextField']);
    expect([...bare.values()]).toEqual(['Button', 'Card', 'TextField']);
    expect(note).toBeUndefined();
  });

  it('never strips a name down to nothing', () => {
    const { bare } = barePascalNames('@x/react', ['Button', 'ButtonGroup', 'ButtonIcon']);
    expect([...bare.values()]).toEqual(['Button', 'ButtonGroup', 'ButtonIcon']);
  });

  it('splits PascalCase into words, keeping acronyms together', () => {
    expect(pascalWords('FailteTextField')).toEqual(['Failte', 'Text', 'Field']);
    expect(pascalWords('UIButton')).toEqual(['UI', 'Button']);
  });
});

describe('finding the types entry', () => {
  it('reads the types condition of exports', () => {
    expect(exportsTypes({ '.': { types: './a.d.ts', default: './a.js' } })).toBe('./a.d.ts');
    expect(exportsTypes({ '.': { import: { types: './a.d.mts' }, require: { types: './a.d.cts' } } })).toBe('./a.d.mts');
    expect(exportsTypes({ types: './a.d.ts', default: './a.js' })).toBe('./a.d.ts');
    expect(exportsTypes({ '.': ['./a.d.ts'] })).toBe('./a.d.ts');
    expect(exportsTypes('./index.js')).toBeUndefined();
    expect(exportsTypes({ './sub': { types: './sub.d.ts' } })).toBeUndefined();
  });
});

describe('component names', () => {
  it('takes PascalCase names and H1 to H6, but not constants', () => {
    for (const name of ['Button', 'TextField', 'H1', 'H6', 'Heading2']) expect(isPascalCase(name), name).toBe(true);
    for (const name of ['API', 'MAX_SIZE', 'useTheme', 'button', 'H']) expect(isPascalCase(name), name).toBe(false);
  });
});
