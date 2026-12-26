import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isPascalCase } from '../src/catalog/classify.js';
import { exportsTypes, subpathTypes } from '../src/catalog/entry.js';
import type { PackageInfo } from '../src/init/packages.js';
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
    expect(io.out()).toContain('Drafted ds-components.json with 15 components, 1 of them a directive.');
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
      Button: { canonical: 'Button', platforms: { react: 'Button', vue: 'FtButton', angular: 'ft-button, [ftButton]' }, classes: { angular: 'FtButtonComponent' } },
      Card: { canonical: 'Card', platforms: { react: 'Card', vue: 'FtCard', angular: 'ft-card' }, classes: { angular: 'FtCardComponent' } },
      // An attribute component is a component, named like the tag ft-link.
      Link: { canonical: 'Link', platforms: { angular: 'a[ftLink]' }, classes: { angular: 'FtLinkComponent' } },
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

/**
 * A built React package whose declarations name React's types as import types, as tsc writes them
 * when the source never imports the type: import("react").ForwardRefExoticComponent<…>.
 */
export const IMPORT_TYPES_REPO = {
  'package.json': { name: 'shop', dependencies: { react: '^19', '@failte/kit': '^1' } },
  'node_modules/@failte/kit/package.json': {
    name: '@failte/kit',
    version: '1.0.0',
    peerDependencies: { react: '^19' },
    types: 'dist/index.d.ts',
    main: 'dist/index.js',
  },
  'node_modules/@failte/kit/dist/index.d.ts': [
    'export { DsButton } from "./Button";',
    'export { DsLink } from "./Link";',
    'export { DsBadge } from "./Badge";',
    'export { DsCard } from "./Card";',
    'export { DsProvider } from "./Provider";',
    'export { ThemeContext, ThemeProvider, ThemeConsumer, Tokens } from "./theme";',
  ].join('\n'),
  'node_modules/@failte/kit/dist/Button.d.ts': [
    'export interface ButtonProps {',
    '    /** What the button says. */',
    '    label: string;',
    '    hierarchy?: "primary" | "secondary";',
    '}',
    'export declare const DsButton: import("react").ForwardRefExoticComponent<ButtonProps & import("react").RefAttributes<HTMLButtonElement>>;',
  ].join('\n'),
  // A props type from a file the source never imported is an import type too.
  'node_modules/@failte/kit/dist/Link.d.ts':
    'export declare const DsLink: import("react").ForwardRefExoticComponent<import("./types").LinkProps & import("react").RefAttributes<HTMLAnchorElement>>;',
  'node_modules/@failte/kit/dist/types.d.ts': 'export interface LinkProps {\n    href: string;\n    external?: boolean;\n}',
  'node_modules/@failte/kit/dist/Badge.d.ts': 'export declare const DsBadge: import("react").FC<{\n    tone?: string;\n}>;',
  // The type of another file's value.
  'node_modules/@failte/kit/dist/Card.d.ts': 'export declare const DsCard: typeof import("./CardRoot").DsCardRoot;',
  'node_modules/@failte/kit/dist/CardRoot.d.ts':
    'export declare function DsCardRoot(props: {\n    title?: string;\n}): import("react").JSX.Element;',
  'node_modules/@failte/kit/dist/Provider.d.ts':
    'export declare function DsProvider(props: {\n    children?: import("react").ReactNode;\n}): import("react").JSX.Element;',
  'node_modules/@failte/kit/dist/theme.d.ts': [
    'export declare const ThemeContext: import("react").Context<{ mode: string }>;',
    'export declare const ThemeProvider: import("react").Provider<{ mode: string }>;',
    'export declare const ThemeConsumer: import("react").Consumer<{ mode: string }>;',
    'export declare const Tokens: import("./types").LinkProps;',
  ].join('\n'),
};

describe('drafting from import types', () => {
  it('reads React types written as import("react") types', async () => {
    await writeFiles(tmp, IMPORT_TYPES_REPO);
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/kit'], io)).toBe(0);

    // The components share Ds, so their canonical names drop it.
    expect(byCanonical((await readCatalog(tmp)).components)).toEqual({
      Badge: { canonical: 'Badge', platforms: { react: 'DsBadge' } },
      Button: { canonical: 'Button', platforms: { react: 'DsButton' } },
      Card: { canonical: 'Card', platforms: { react: 'DsCard' } },
      Link: { canonical: 'Link', platforms: { react: 'DsLink' } },
      Provider: { canonical: 'Provider', platforms: { react: 'DsProvider' } },
    });

    const out = io.out();
    // A type that isn't a component's is listed for the user to check, as when written React.LinkProps.
    expect(out).toContain('Tokens (its type is import("./types").LinkProps)');
    // Contexts, providers and consumers are left out without a note.
    for (const name of ['ThemeContext', 'ThemeProvider', 'ThemeConsumer']) expect(out).not.toContain(name);
  });
});

/** Built packages that keep their icons in subpaths, as many design systems do. */
const SUBPATH_REPO = {
  'package.json': { name: 'shop', dependencies: { react: '^18', '@failte/ui': '^1', '@failte/ng': '^1' } },
  'node_modules/@failte/ui/package.json': {
    name: '@failte/ui',
    peerDependencies: { react: '^18' },
    exports: {
      '.': { types: './dist/index.d.ts', default: './dist/index.js' },
      './icons': { types: './dist/icons/index.d.ts', default: './dist/icons/index.js' },
      // One file for each icon; a null subpath hides one of them.
      './brand/*': { types: './dist/brand/*.d.ts', default: './dist/brand/*.js' },
      './brand/Internal': null,
      // Not built yet.
      './charts': { types: './dist/charts/index.d.ts', default: './dist/charts/index.js' },
      './styles.css': './dist/styles.css',
      './package.json': './package.json',
    },
  },
  'node_modules/@failte/ui/dist/index.d.ts': [
    'export declare function DsButton(props: { label: string }): JSX.Element;',
    'export declare function DsCard(props: { title?: string }): JSX.Element;',
    'export declare function DsLink(props: { href: string }): JSX.Element;',
  ].join('\n'),
  // As a bundler writes an icon made by a factory: a callable type literal.
  'node_modules/@failte/ui/dist/icons/index.d.ts': [
    'export type { IconProps } from "./create-icon";',
    'export declare const CloseIcon: {',
    '    ({ label }: import("./create-icon").IconProps): JSX.Element;',
    '    displayName: string;',
    '};',
    'export declare const AddIcon: {',
    '    ({ label }: import("./create-icon").IconProps): JSX.Element;',
    '    displayName: string;',
    '};',
    // Also exported from ./icons: listed once.
    'export { DsCard } from "../index";',
  ].join('\n'),
  'node_modules/@failte/ui/dist/icons/create-icon.d.ts': 'export interface IconProps { label?: string }',
  'node_modules/@failte/ui/dist/brand/LogoIcon.d.ts': 'export declare function LogoIcon(): JSX.Element;',
  'node_modules/@failte/ui/dist/brand/Internal.d.ts': 'export declare function SecretIcon(): JSX.Element;',
  'node_modules/@failte/ng/package.json': {
    name: '@failte/ng',
    peerDependencies: { '@angular/core': '^18' },
    exports: {
      '.': { types: './types/failte-ng.d.ts', default: './fesm2022/failte-ng.mjs' },
      './icons': { types: './types/failte-ng-icons.d.ts', default: './fesm2022/failte-ng-icons.mjs' },
    },
  },
  'node_modules/@failte/ng/types/failte-ng.d.ts': [
    "import * as i0 from '@angular/core';",
    'declare class DsButton {',
    '  static ɵcmp: i0.ɵɵComponentDeclaration<DsButton, "ds-button", never, {}, {}, never, never, true, never>;',
    '}',
    'declare class DsLink {',
    '  static ɵcmp: i0.ɵɵComponentDeclaration<DsLink, "ds-link", never, {}, {}, never, never, true, never>;',
    '}',
    'export { DsButton, DsLink };',
  ].join('\n'),
  // One icon alone: too few to tell its prefix, but the main entry has it.
  'node_modules/@failte/ng/types/failte-ng-icons.d.ts': [
    "import * as i0 from '@angular/core';",
    'declare class CloseIcon {',
    '  static ɵcmp: i0.ɵɵComponentDeclaration<CloseIcon, "ds-close-icon", never, {}, {}, never, never, true, never>;',
    '}',
    'export { CloseIcon };',
  ].join('\n'),
};

describe('subpath exports', () => {
  it('drafts the components of every subpath with types, each with its own prefix', async () => {
    await writeFiles(tmp, SUBPATH_REPO);
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/ui', '@failte/ng'], io)).toBe(0);

    expect(byCanonical((await readCatalog(tmp)).components)).toEqual({
      // Each Angular component's class, for matching one bound to an input.
      Button: { canonical: 'Button', platforms: { react: 'DsButton', angular: 'ds-button' }, classes: { angular: 'DsButton' } },
      Card: { canonical: 'Card', platforms: { react: 'DsCard' } },
      Link: { canonical: 'Link', platforms: { react: 'DsLink', angular: 'ds-link' }, classes: { angular: 'DsLink' } },
      CloseIcon: { canonical: 'CloseIcon', platforms: { react: 'CloseIcon', angular: 'ds-close-icon' }, classes: { angular: 'CloseIcon' } },
      AddIcon: { canonical: 'AddIcon', platforms: { react: 'AddIcon' } },
      LogoIcon: { canonical: 'LogoIcon', platforms: { react: 'LogoIcon' } },
    });

    const out = io.out();
    expect(out).toContain(
      "@failte/ui/charts: its types file, ./dist/charts/index.d.ts, doesn't exist, so its components are not in ds-components.json. " +
        "If the package isn't built, build it and run init again with --force.",
    );
    expect(out).not.toContain('SecretIcon');
    expect(out).not.toContain('styles.css');
    expect(out).not.toContain('IconProps');
  });

  it('lists each subpath with types, expanding wildcards and leaving out null ones', async () => {
    await writeFiles(tmp, SUBPATH_REPO);
    const info = { dir: 'node_modules/@failte/ui', ...SUBPATH_REPO['node_modules/@failte/ui/package.json'] } as unknown as PackageInfo;
    const found = subpathTypes(tmp, info).map((s) => ('path' in s ? [s.subpath, relative(tmp, s.path)] : [s.subpath, `missing ${s.missing}`]));
    expect(found).toEqual([
      ['.', join('node_modules/@failte/ui/dist/index.d.ts')],
      ['./icons', join('node_modules/@failte/ui/dist/icons/index.d.ts')],
      ['./brand/LogoIcon', join('node_modules/@failte/ui/dist/brand/LogoIcon.d.ts')],
      ['./charts', 'missing ./dist/charts/index.d.ts'],
    ]);
  });
});

describe('components made by a factory', () => {
  it('follows the factory to what it returns', async () => {
    await writeFiles(tmp, {
      'package.json': { name: 'shop', dependencies: { react: '^18', '@failte/kit': '^1' } },
      'node_modules/@failte/kit/package.json': { name: '@failte/kit', peerDependencies: { react: '^18' }, types: 'src/index.ts' },
      'node_modules/@failte/kit/src/index.ts': [
        "import { createIcon, makeIcon, typedIcon, createTheme } from './factories';",
        "export const CloseIcon = createIcon('close');",
        "export const AddIcon = makeIcon('add');",
        "export const StarIcon = typedIcon('star');",
        "export const DarkTheme = createTheme('dark');",
      ].join('\n'),
      'node_modules/@failte/kit/src/factories.tsx': [
        "import type { FC } from 'react';",
        // A function declaration returning a component it declares.
        'export function createIcon(name: string) {',
        '  const Icon = ({ label }: { label?: string }) => <svg aria-label={label} />;',
        '  Icon.displayName = name;',
        '  return Icon;',
        '}',
        // An arrow function returning one.
        'export const makeIcon = (name: string) => ({ label }: { label?: string }) => <svg data-name={name} aria-label={label} />;',
        // A declared return type.
        'export function typedIcon(name: string): FC<{ label?: string }> { return lookup(name); }',
        // Not a component.
        'export function createTheme(mode: string) { return { mode }; }',
      ].join('\n'),
    });
    const io = fakeIo();
    expect(await main(['init', '--dir', tmp, '--ds', '@failte/kit'], io)).toBe(0);
    expect((await readCatalog(tmp)).components.map((c) => c.canonical)).toEqual(['CloseIcon', 'AddIcon', 'StarIcon']);
    expect(io.out()).not.toContain('DarkTheme');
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
    expect((await readCatalog(tmp)).components).toEqual([{ canonical: 'Panel', platforms: { angular: 'ft-panel' }, classes: { angular: 'FtPanelComponent' } }]);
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
    expect(bareTagNames('@failte/wc', ['failte-badge'])).toEqual({ bare: new Map([['failte-badge', 'Badge']]), prefix: 'failte-' });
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

  it("takes another entry point's prefix for names that all start with it", () => {
    // ./icons of a package whose main entry has the prefix Ds: one icon is too few to tell alone.
    expect(barePascalNames('@x/react/icons', ['DsCloseIcon'], 'Ds').bare.get('DsCloseIcon')).toBe('CloseIcon');
    expect(bareTagNames('@x/angular/icons', ['ds-close-icon'], 'ds-')).toEqual({ bare: new Map([['ds-close-icon', 'CloseIcon']]), prefix: 'ds-' });
    // Icons without the prefix keep their names, and the prefix found is reported.
    const icons = barePascalNames('@x/react/icons', ['CloseIcon', 'AddIcon', 'CheckIcon'], 'Ds');
    expect([...icons.bare.values()]).toEqual(['CloseIcon', 'AddIcon', 'CheckIcon']);
    expect(icons.prefix).toBeUndefined();
    expect(barePascalNames('@x/react', ['DsButton', 'DsLink', 'DsProvider']).prefix).toBe('Ds');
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
