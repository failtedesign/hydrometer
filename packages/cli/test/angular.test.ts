import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ANGULAR_CONTRACT_VERSION, boundNames, conventionTag } from '../src/adapters/angular.js';
import { runScan } from '../src/commands/scan.js';
import { CONTRACT, SAMPLES, checkResults, fakeIo, readLines, scanFiles, writeFiles, type Line } from './helpers.js';
import './every-source.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'angular-test-'));
});
afterEach(async () => {
  // Every instances.jsonl and diagnostics.jsonl written here is checked against the contract.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const DS = '@failte/ds-angular';
const CONFIG = { platforms: { angular: { packages: [DS] } } };

/** Scans `files`, keeping only the diagnostics about a file, not the repo's, such as "not in a git repo". */
async function scan(files: Record<string, unknown>, config: unknown = CONFIG) {
  const result = await scanFiles(tmp, files, config);
  return { ...result, diagnostics: result.diagnostics.filter((d) => d.file) };
}

/** A component file with an inline template. */
const inline = (imports: string, template: string, selector = 'app-page') =>
  `import { Component } from '@angular/core';\n${imports}\n@Component({\n  selector: '${selector}',\n  template: \`\n${template}\n  \`,\n})\nexport class PageComponent {}\n`;

/** Each instance as `component source`, with via when set. */
const summary = (instances: Line[]) =>
  instances.map((i) => [i.component ?? '(unresolved)', i.source, i.via ? `via=${(i.via as string[]).join(',')}` : ''].filter(Boolean).join(' '));

describe('the Angular adapter', () => {
  it('was written for the contract version in contract.json', async () => {
    const contract = JSON.parse(await readFile(join(CONTRACT, 'contract.json'), 'utf8'));
    expect(ANGULAR_CONTRACT_VERSION).toBe(contract.contractVersion);
  });
});

describe('files read', () => {
  it('reads .ts files and the templates their templateUrl leads to, but not other HTML or declaration files', async () => {
    const { instances } = await scan({
      'src/app/app.component.ts': `import { Component } from '@angular/core';\nimport { FtngCardComponent } from '${DS}';\n@Component({ selector: 'app-root', templateUrl: './app.component.html' })\nexport class AppComponent {}\n`,
      'src/app/app.component.html': '<ftng-card />\n',
      'src/app/inline.component.ts': inline(`import { FtngButtonComponent } from '${DS}';`, '    <ftng-button />', 'app-inline'),
      'src/index.html': '<app-root></app-root>\n',
      'src/app/types.d.ts': inline('', '<ftng-card />'),
    });
    expect(instances.map((i) => [i.file, i.line, i.column, i.component, i.syntax])).toEqual([
      ['src/app/app.component.html', 1, 1, 'ftng-card', 'template'],
      ['src/app/inline.component.ts', 6, 5, 'ftng-button', 'template'],
    ]);
    expect(instances[0]).toMatchObject({ entry: 'angular', adapter: 'angular', platform: 'angular', source: 'ds' });
  });
});

describe('the web-angular sample', () => {
  it('counts every instance by source, and warns about the template with a syntax error', async () => {
    const out = join(tmp, 'out');
    await runScan([SAMPLES, '--out', out], fakeIo());
    const repo = JSON.parse(await readFile(join(out, 'samples', 'snapshot.json'), 'utf8'));
    expect(repo.instances.angular).toEqual({ ds: 20 });
    const diagnostics = await readLines(join(out, 'samples', 'diagnostics.jsonl'));
    expect(diagnostics.filter((d) => d.entry === 'angular')).toEqual([
      {
        level: 'warning',
        message:
          'apps/web-angular/src/app/promo/promo.component.html:2:3: Opening tag "div" not terminated. (1 syntax error). Instances in this file are counted but may be incomplete.',
        file: 'apps/web-angular/src/app/promo/promo.component.html',
        line: 2,
        column: 3,
        entry: 'angular',
        adapter: 'angular',
      },
    ]);
  });
});

describe('matching tags', () => {
  it("makes a tag local when a component in the entry declares it, named by its selector list's first element name, but not by an attribute selector", async () => {
    const { instances } = await scan({
      'src/a.component.ts': inline('', '    <app-b /><app-c /><app-d /><button /><widget />', 'app-a'),
      'src/b.component.ts': `import { Component } from '@angular/core';\n@Component({ selector: 'app-b, app-c', template: '' })\nexport class B {}\n@Component({ selector: 'widget', template: '' })\nexport class W {}\n@Component({ selector: 'button[app-button], app-d[x]', template: '' })\nexport class D {}\n`,
    });
    expect(summary(instances)).toEqual(['app-b local', 'app-b local', '(unresolved) unresolved', 'widget local']);
  });

  it("matches every element name in a catalog selector, under the component's one name", async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [{ canonical: 'Badge', platforms: { angular: 'span[ftngBadge], ftng-badge,  ftng-label' } }] },
      'src/a.component.ts': inline('', '    <ftng-badge /><ftng-label /><span ftngBadge></span>'),
    });
    // The attribute form, <span ftngBadge>, is counted too.
    expect(summary(instances)).toEqual(['ftng-badge ds', 'ftng-badge ds', 'ftng-badge ds']);
  });

  it('checks the catalog before the repo, so a design system in the same repo is ds', async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [{ canonical: 'Card', platforms: { angular: 'ftng-card' } }] },
      'libs/ds/src/card.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'ftng-card', template: '<section></section>' })
export class FtngCardComponent {}
`,
      'apps/web/src/a.component.ts': inline('', '    <ftng-card /><app-panel />'),
      'apps/web/src/panel.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'app-panel', template: '<ftng-card />' })
export class PanelComponent {}
`,
    });
    expect(instances.map((i) => [i.file, i.component, i.source, i.wraps ?? ''])).toEqual([
      ['apps/web/src/a.component.ts', 'ftng-card', 'ds', ''],
      ['apps/web/src/a.component.ts', 'app-panel', 'local', 'ftng-card'],
      ['apps/web/src/panel.component.ts', 'ftng-card', 'ds', ''],
    ]);
  });

  it("marks a match by the naming convention guessed, before recovered, but not a match by a selector or Material's list", async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [{ canonical: 'Card', platforms: { angular: 'ftng-card' } }] },
      'src/a.component.ts': inline(
        `import { FtngCardComponent, FtngTooltipComponent } from '${DS}';
import { MatIconModule } from '@angular/material/icon';
import { NgxSpinnerComponent } from 'ngx-spinner';`,
        '    <ftng-card /><ftng-tooltip /><mat-icon /><ngx-spinner /><app-page /><div',
      ),
    });
    expect(instances.map((i) => [i.component, i.source, Object.keys(i).filter((k) => ['props', 'guessed', 'recovered'].includes(k)).join(',')])).toEqual([
      ['ftng-card', 'ds', 'props,recovered'],
      ['ftng-tooltip', 'ds', 'props,guessed,recovered'],
      ['mat-icon', 'third-party', 'props,recovered'],
      ['ngx-spinner', 'third-party', 'props,guessed,recovered'],
      ['app-page', 'local', 'props,recovered'],
    ]);
  });

  it('warns once when an entry with design system packages has no Angular names in the catalog', async () => {
    const files = { 'src/a.component.ts': inline(`import { FtngCardComponent } from '${DS}';`, '    <ftng-card />') };
    const warning = `ds-components.json has no Angular names for platforms.angular, so its design system tags are matched by Angular's naming convention and marked guessed. Draft the catalog with init --catalog-only, or add each component's selector under "angular".`;
    const noCatalog = `There's no ds-components.json, so the design system tags in platforms.angular are matched by Angular's naming convention and marked guessed. Install the design system packages and draft it with init --catalog-only, or write one with each component's selector under "angular".`;
    const without = await scanFiles(tmp, files, CONFIG);
    expect(without.diagnostics.filter((d) => d.message === noCatalog)).toHaveLength(1);
    expect(without.diagnostics.map((d) => d.message)).not.toContain(warning);
    expect(without.repo.notCounted.angular.guessedInstances).toBe(1);
    expect(without.out).toContain('angular: 1 instance (1 ds, 1 guessed)\n');

    const reactOnly = { components: [{ canonical: 'Card', platforms: { react: 'Card' } }] };
    await rm(join(tmp, 'repo'), { recursive: true, force: true });
    const reactNames = await scanFiles(tmp, { ...files, 'ds-components.json': reactOnly }, CONFIG);
    expect(reactNames.diagnostics.filter((d) => d.message === warning)).toHaveLength(1);
    expect(reactNames.diagnostics.map((d) => d.message)).not.toContain(noCatalog);

    for (const [catalog, config] of [
      [{ components: [{ canonical: 'Card', platforms: { angular: 'ftng-card' } }] }, CONFIG],
      [reactOnly, { platforms: { angular: {} } }],
    ] as const) {
      await rm(join(tmp, 'repo'), { recursive: true, force: true });
      const quiet = await scanFiles(tmp, { ...files, 'ds-components.json': catalog }, config);
      expect(quiet.diagnostics.map((d) => d.message)).not.toContain(warning);
      expect(quiet.diagnostics.map((d) => d.message)).not.toContain(noCatalog);
    }
  });

  it('makes a tag ds when the catalog lists it for the entry', async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [{ canonical: 'Chart', platforms: { angular: 'ftng-chart', react: 'Chart' } }] },
      'src/a.component.ts': inline('', '    <ftng-chart /><react-chart />'),
    });
    expect(summary(instances)).toEqual(['ftng-chart ds', '(unresolved) unresolved']);
  });

  it('matches a tag to an imported class by the naming convention, the longest match first, then by its first part', async () => {
    const { instances } = await scan({
      'src/a.component.ts': inline(
        `import { FtngModule, FtngCardComponent } from '${DS}';\nimport { MatIconModule } from '@angular/material/icon';\nimport { MatTableModule } from '@angular/material/table';\nimport { RouterOutlet } from '@angular/router';`,
        '    <ftng-card /><ftng-tooltip /><mat-icon /><mat-table /><mat-header-row /><router-outlet />',
      ),
    });
    expect(summary(instances)).toEqual([
      'ftng-card ds',
      'ftng-tooltip ds',
      'mat-icon third-party',
      'mat-table third-party',
      'mat-header-row third-party',
      'router-outlet third-party',
    ]);
  });

  it('uses imports from any file of the entry, as for an NgModule', async () => {
    const { instances } = await scan({
      'src/app.module.ts': `import { NgModule } from '@angular/core';\nimport { FtngModule } from '${DS}';\n@NgModule({ imports: [FtngModule] })\nexport class AppModule {}\n`,
      'src/page.component.ts': inline('', '    <ftng-card />'),
    });
    expect(summary(instances)).toEqual(['ftng-card ds']);
  });

  it('follows imports through repo files, with via, and counts a workspace package as local', async () => {
    const { instances } = await scan({
      'src/ui/index.ts': `export { FtngCardComponent } from '${DS}';\n`,
      'src/a.component.ts': inline(`import { FtngCardComponent } from './ui';\nimport { SharedPanelComponent } from '@failte/shared';`, '    <ftng-card /><shared-panel />'),
      'libs/shared/package.json': { name: '@failte/shared', main: 'index.ts' },
      'libs/shared/index.ts': `export class SharedPanelComponent {}\n`,
    });
    expect(summary(instances)).toEqual(['ftng-card ds via=src/ui/index.ts', 'shared-panel local']);
  });

  it("gives a catalog tag the via of its import", async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [{ canonical: 'Card', platforms: { angular: 'ftng-card' } }] },
      'src/ui/index.ts': `export { FtngCardComponent } from '${DS}';\n`,
      'src/a.component.ts': inline(`import { FtngCardComponent } from './ui';`, '    <ftng-card />'),
    });
    expect(summary(instances)).toEqual(['ftng-card ds via=src/ui/index.ts']);
  });

  it('gives the naming convention for class names', () => {
    expect(['FtngCardComponent', 'MatIconModule', 'FtngModule', 'MatIcon', 'HTTPStatusComponent', 'Card2Component', 'Component', 'helper'].map(conventionTag)).toEqual([
      'ftng-card',
      'mat-icon',
      'ftng',
      'mat-icon',
      'http-status',
      'card2',
      undefined,
      undefined,
    ]);
  });
});

/** A component with an inline template whose class sets `properties`, such as `icon = CloseIcon`. */
const withProperties = (imports: string, template: string, properties: string) =>
  `import { Component, signal } from '@angular/core';\n${imports}\n@Component({\n  selector: 'app-page',\n  template: \`\n${template}\n  \`,\n})\nexport class PageComponent {\n${properties}\n}\n`;

/** Each input instance as `component passedTo.component.input`, with guessed when set. */
const inputs = (instances: Line[]) =>
  instances
    .filter((i) => i.syntax === 'input')
    .map((i) => {
      const to = i.passedTo as { component: string; input: string };
      return [i.component, `${to.component}.${to.input}`, i.guessed ? 'guessed' : ''].filter(Boolean).join(' ');
    });

const ICON_CATALOG = {
  components: [
    { canonical: 'Button', platforms: { angular: 'ftng-button' }, classes: { angular: 'FtngButtonComponent' } },
    { canonical: 'CloseIcon', platforms: { angular: 'ftng-close-icon' }, classes: { angular: 'CloseIcon' } },
  ],
};

describe('classes bound to inputs', () => {
  it('counts a design system class where an inline template binds it, through the catalog\'s classes, with passedTo', async () => {
    const { instances } = await scan({
      'ds-components.json': ICON_CATALOG,
      'src/a.component.ts': withProperties(
        `import { CloseIcon } from '${DS}/icons';\nimport { FtngButtonComponent } from '${DS}';`,
        '    <ftng-button [leadingIcon]="icon" [trailingIcon]="open ? icon : icon" />',
        '  open = false;\n  protected readonly icon = CloseIcon;',
      ),
    });
    expect(inputs(instances)).toEqual(['ftng-close-icon ftng-button.leadingIcon', 'ftng-close-icon ftng-button.trailingIcon', 'ftng-close-icon ftng-button.trailingIcon']);
    const [first] = instances.filter((i) => i.syntax === 'input');
    expect(first).toMatchObject({ source: 'ds', file: 'src/a.component.ts', line: 7, column: 18, props: {}, passedTo: { component: 'ftng-button', input: 'leadingIcon' } });
  });

  it("doesn't count a class the catalog's classes don't list, one from another package, or what it doesn't follow yet", async () => {
    const { instances } = await scan({
      'ds-components.json': ICON_CATALOG,
      'src/a.component.ts': withProperties(
        `import { CloseIcon, MenuIcon } from '${DS}/icons';\nimport { SpinnerComponent } from 'ngx-spinner';`,
        '    <ftng-button [a]="menu" [b]="spinner" [c]="viaSignal()" [d]="icons.close" [e]="missing" [attr.x]="close" />',
        '  menu = MenuIcon;\n  spinner = SpinnerComponent;\n  viaSignal = signal(CloseIcon);\n  icons = { close: CloseIcon };\n  close = CloseIcon;',
      ),
    });
    expect(inputs(instances)).toEqual([]);
  });

  it('matches by naming, as a guess, when the catalog has no classes: the convention tag, or the canonical name', async () => {
    const { instances } = await scan({
      'ds-components.json': {
        components: [
          { canonical: 'CloseIcon', platforms: { angular: 'ds-close-icon' } },
          { canonical: 'Star', platforms: { angular: 'ftng-star' } },
        ],
      },
      'src/a.component.ts': withProperties(
        `import { CloseIcon, FtngStarComponent, OtherIcon } from '${DS}';`,
        '    <app-toolbar [icon]="close" /><ng-container *ngComponentOutlet="star; inputs: { size }" /><b [icon]="other"></b>',
        '  close = CloseIcon;\n  star = FtngStarComponent;\n  other = OtherIcon;',
      ),
    });
    expect(inputs(instances)).toEqual(['ds-close-icon app-toolbar.icon guessed', 'ftng-star ng-container.ngComponentOutlet guessed']);
  });

  it('reads the names a binding can be', () => {
    expect(boundNames('icon')).toEqual(['icon']);
    expect(boundNames('open ? (up) : down')).toEqual(['up', 'down']);
    expect(boundNames('icon; inputs: { label }', true)).toEqual(['icon']);
    expect(boundNames('icons.close')).toEqual([]);
    expect(boundNames('icon()')).toEqual([]);
    expect(boundNames(null)).toEqual([]);
  });
});

describe('tags that match nothing', () => {
  it('counts them as unresolved, with one warning per tag at its first use, and a terminal line', async () => {
    const { instances, diagnostics, out } = await scan({
      'src/a.component.ts': inline('', '    <x-chart /><x-chart />\n    <failte-badge />', 'app-a'),
      'src/b.component.ts': inline('', '    <x-chart />', 'app-b'),
    });
    expect(summary(instances)).toEqual(['(unresolved) unresolved', '(unresolved) unresolved', '(unresolved) unresolved', '(unresolved) unresolved']);
    expect(diagnostics.map((d) => d.message)).toEqual([
      "src/a.component.ts:6:5: <x-chart> doesn't match a component, so its 3 uses are counted as unresolved. If it's a design system component, add it to ds-components.json for this entry.",
      "src/a.component.ts:7:5: <failte-badge> doesn't match a component, so its 1 use is counted as unresolved. If it's a design system component, add it to ds-components.json for this entry.",
    ]);
    expect(out).toContain("  2 Angular tags don't match a component (x-chart, failte-badge); see diagnostics.jsonl.\n");
  });

  it("doesn't count HTML elements, Angular's own elements, or names from @angular/core", async () => {
    const { instances, diagnostics } = await scan({
      'src/a.component.ts': inline(
        `import { Input } from '@angular/core';`,
        '    <div><input><ng-container *ngIf="a"><span></span></ng-container><ng-template><p></p></ng-template><ng-content /></div>',
      ),
    });
    expect(instances).toEqual([]);
    expect(diagnostics).toEqual([]);
  });

  it('finds tags inside control flow blocks', async () => {
    const { instances } = await scan({
      'src/a.component.ts': inline(`import { FtngModule } from '${DS}';`, '    @if (a) { <ftng-card /> } @else { <ftng-button /> }\n    @for (x of xs; track x) { <ftng-badge /> }'),
    });
    expect(summary(instances)).toEqual(['ftng-card ds', 'ftng-button ds', 'ftng-badge ds']);
  });
});

describe('props', () => {
  it('names inputs without brackets and keeps brackets on outputs', async () => {
    const { instances } = await scan({
      'src/a.component.ts': inline(
        `import { FtngModule } from '${DS}';`,
        `    <ftng-card title="Plan" disabled [size]="3" [tone]="'calm'" [on]="true" bind-count="-1" [user]="user" [(open)]="isOpen" bindon-value="v" (close)="done()" on-save="s()" *ngIf="show" #card [attr.aria-label]="l" [class.active]="a" [style.width]="w" @fade />`,
      ),
    });
    expect(instances[0]!.props).toEqual({
      title: 'Plan',
      disabled: true,
      size: 3,
      tone: 'calm',
      on: true,
      count: -1,
      user: { expression: true },
      open: { expression: true },
      value: { expression: true },
      '(close)': { expression: true },
      '(save)': { expression: true },
    });
  });
});

describe('files with problems', () => {
  it('marks instances in a file with syntax errors recovered, with one warning, in inline templates too', async () => {
    const { instances, diagnostics, code } = await scan({
      'src/a.component.ts': inline(`import { FtngModule } from '${DS}';`, '    <div class="x"\n    <ftng-card />'),
      'src/b.component.ts': inline(`import { FtngModule } from '${DS}';`, '    <ftng-button />', 'app-b'),
    });
    expect(code).toBe(0);
    expect(instances.map((i) => [i.component, i.recovered])).toEqual([
      ['ftng-card', true],
      ['ftng-button', undefined],
    ]);
    expect(diagnostics.map((d) => d.message)).toEqual([
      'src/a.component.ts:6:5: Opening tag "div" not terminated. (1 syntax error). Instances in this file are counted but may be incomplete.',
    ]);
  });

  it("reports an element without its end tag as markup Angular accepts, not a syntax error", async () => {
    const { instances, diagnostics } = await scan({
      'src/a.component.ts': inline(`import { FtngModule } from '${DS}';`, '    <ftng-card>\n    <ftng-button />'),
    });
    expect(instances.map((i) => [i.component, i.recovered])).toEqual([
      ['ftng-card', true],
      ['ftng-button', true],
    ]);
    expect(diagnostics.map((d) => d.message)).toEqual([
      'src/a.component.ts:6:5: Element "ftng-card" is missing its end tag. (1 markup problem). This isn\'t a syntax error, but instances in this file may be misread.',
    ]);
  });

  it('warns about a templateUrl that leads to a missing file, and a template that isn\'t a plain string', async () => {
    const { diagnostics } = await scan({
      'src/a.component.ts': `import { Component } from '@angular/core';\n@Component({ selector: 'app-a', templateUrl: './missing.html' })\nexport class A {}\n@Component({ selector: 'app-b', template: header + body })\nexport class B {}\n`,
    });
    expect(diagnostics.map((d) => d.message)).toEqual([
      "src/a.component.ts:4:1: the template of app-b isn't a plain string, so its tags aren't counted.",
      'src/missing.html: the file does not exist, so it was skipped.',
    ]);
  });

  it("skips a file that can't be read, with its reason", async () => {
    const { diagnostics } = await scan({ 'src/a.component.ts': Uint8Array.from([0x3c, 0xff, 0xfe]) });
    expect(diagnostics.map((d) => d.message)).toEqual(['src/a.component.ts: not UTF-8 text, so it was skipped.']);
  });
});

describe('the catalog', () => {
  it('warns and goes on when the catalog is not valid JSON', async () => {
    const result = await scanFiles(tmp, { 'ds-components.json': '{ not json', 'src/a.component.ts': inline('', '    <ftng-card />') }, CONFIG);
    expect(result.diagnostics.map((d) => d.message)).toContainEqual(expect.stringMatching(/[\\/]ds-components\.json isn't valid JSON \(.*\), so it isn't used\.$/));
    expect(result.instances.map((i) => i.source)).toEqual(['unresolved']);
  });

  it('is read beside a shared --config', async () => {
    const shared = join(tmp, 'shared');
    await writeFiles(shared, {
      'ds-scanner.config.json': CONFIG,
      'ds-components.json': { components: [{ canonical: 'Card', platforms: { angular: 'ftng-card' } }] },
    });
    await writeFiles(join(tmp, 'repo'), { 'src/a.component.ts': inline('', '    <ftng-card />') });
    const out = join(tmp, 'out');
    await runScan([join(tmp, 'repo'), '--config', join(shared, 'ds-scanner.config.json'), '--out', out], fakeIo());
    const instances = await readLines(join(out, 'repo', 'instances.jsonl'));
    expect(instances.map((i) => [i.component, i.source])).toEqual([['ftng-card', 'ds']]);
  });
});

describe('attribute components and directives', () => {
  const LINK = { components: [{ canonical: 'Link', platforms: { angular: 'a[ftngLink], button[ftngLink]' } }] };
  const props = (instances: Line[]) => instances.map((i) => `${i.component ?? '(unresolved)'} ${i.source} ${JSON.stringify(i.props)}${i.guessed ? ' guessed' : ''}${i.wraps ? ` wraps=${i.wraps}` : ''}`);

  it("matches a catalog attribute component on any element its selector names, under its first part, and drops the matched attribute from props", async () => {
    const { instances } = await scan({
      'ds-components.json': LINK,
      'src/a.component.ts': inline('', '    <a ftngLink tone="muted" href="/help">Help</a><button ftngLink>Go</button><span ftngLink>No</span>'),
    });
    expect(props(instances)).toEqual(['a[ftngLink] ds {"tone":"muted","href":"/help"}', 'a[ftngLink] ds {}']);
  });

  it('matches a bound attribute, keeping its value as a prop, but not attr., class. or style. bindings', async () => {
    const { instances } = await scan({
      'ds-components.json': LINK,
      'src/a.component.ts': inline('', '    <a [ftngLink]="target">A</a><a [(ftngLink)]="target">B</a><a [attr.ftngLink]="x">C</a><a [class.ftngLink]="x">D</a>'),
    });
    expect(props(instances)).toEqual(['a[ftngLink] ds {"ftngLink":{"expression":true}}', 'a[ftngLink] ds {"ftngLink":{"expression":true}}']);
  });

  it('matches attribute values, classes and :not() in a selector', async () => {
    const { instances } = await scan({
      'ds-components.json': {
        components: [
          { canonical: 'Input', platforms: { angular: 'input[type=text][ftngInput]:not([readonly])' } },
          { canonical: 'Chip', platforms: { angular: 'span.ftng-chip' } },
        ],
      },
      'src/a.component.ts': inline('', '    <input type="text" ftngInput autocomplete="off" /><input type="number" ftngInput autocomplete="off" /><input type="text" ftngInput readonly autocomplete="off" /><span class="big ftng-chip">x</span>'),
    });
    expect(props(instances)).toEqual(['input[type=text][ftngInput]:not([readonly]) ds {"type":"text","autocomplete":"off"}', 'span.ftng-chip ds {"class":"big ftng-chip"}']);
  });

  it('counts a directive the catalog lists as a second instance on the same element', async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [{ canonical: 'Button', platforms: { angular: 'ftng-button' } }, { canonical: 'Tooltip', platforms: { angular: '[ftngTooltip]' } }] },
      'src/a.component.ts': inline('', '    <ftng-button [ftngTooltip]="hint" tooltipPosition="bottom">Save</ftng-button><p ftngTooltip="Plain">Text</p>'),
    });
    expect(props(instances)).toEqual([
      'ftng-button ds {"ftngTooltip":{"expression":true},"tooltipPosition":"bottom"}',
      '[ftngTooltip] ds {"ftngTooltip":{"expression":true},"tooltipPosition":"bottom"}',
      '[ftngTooltip] ds {"ftngTooltip":"Plain"}',
    ]);
    expect(instances[0]!.column).toBe(instances[1]!.column);
  });

  it("makes a repo component with an attribute selector local, and a wrapper when its root is a design system component", async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [...LINK.components, { canonical: 'Button', platforms: { angular: 'ftng-button' } }] },
      'src/save.component.ts': `import { Component } from '@angular/core';\n@Component({ selector: 'button[app-save]', template: '<ftng-button>Save</ftng-button>' })\nexport class SaveComponent {}\n`,
      'src/help.component.ts': `import { Component } from '@angular/core';\n@Component({ selector: 'app-help', template: '<a ftngLink href="/help">Help</a>' })\nexport class HelpComponent {}\n`,
      'src/a.component.ts': inline('', '    <button app-save></button><app-help />'),
    });
    expect(props(instances).filter((p) => !p.startsWith('ftng-button') && !p.startsWith('a[ftngLink] ds {"href"'))).toEqual([
      'button[app-save] local {} wraps=ftng-button',
      'app-help local {} wraps=a[ftngLink]',
    ]);
  });

  it("matches Material's attribute components by their selectors when the entry imports from Material, and not otherwise", async () => {
    const template = '    <button mat-flat-button color="primary">Save</button><a mat-button href="/">Home</a><mat-icon>home</mat-icon>';
    const withMaterial = await scan({ 'src/a.component.ts': inline("import { MatButtonModule } from '@angular/material/button';", template) });
    expect(props(withMaterial.instances)).toEqual(['button[matButton] third-party {"color":"primary"}', 'button[matButton] third-party {"href":"/"}', 'mat-icon third-party {}']);
    const without = await scan({ 'src/a.component.ts': inline('', template) });
    expect(props(without.instances)).toEqual(['(unresolved) unresolved {}']);
  });

  it('makes Material ds when the entry names it as a design system package, before its catalog is drafted', async () => {
    const template = '    <button mat-flat-button>Save</button><mat-icon>home</mat-icon>';
    const { instances } = await scan(
      { 'src/a.component.ts': inline("import { MatButtonModule } from '@angular/material/button';", template) },
      { platforms: { angular: { packages: ['@angular/material'] } } },
    );
    expect(props(instances)).toEqual(['button[matButton] ds {}', 'mat-icon ds {}']);
  });

  it("matches an attribute to an imported class by Angular's naming convention, marked guessed, only when nothing else matches", async () => {
    const { instances } = await scan({
      'src/a.component.ts': inline("import { NgxTooltipDirective } from 'ngx-tooltip';", '    <span ngx-tooltip="Hi">A</span><span data-x="1">B</span>'),
    });
    expect(props(instances)).toEqual(['ngx-tooltip third-party {"ngx-tooltip":"Hi"} guessed']);
  });
});

describe('wrappers with attributes', () => {
  it('makes a root with a counted directive a wrapper of it, and a root that is several instances a wrapper of the first', async () => {
    const { instances } = await scan({
      'ds-components.json': { components: [{ canonical: 'Button', platforms: { angular: 'ftng-button' } }, { canonical: 'Tooltip', platforms: { angular: '[ftngTooltip]' } }] },
      'src/tip.component.ts': `import { Component } from '@angular/core';\n@Component({ selector: 'app-tip', template: '<div ftngTooltip="Hi"><ng-content /></div>' })\nexport class TipComponent {}\n`,
      'src/save.component.ts': `import { Component } from '@angular/core';\n@Component({ selector: 'app-save', template: '<ftng-button ftngTooltip="Saves">Save</ftng-button>' })\nexport class SaveComponent {}\n`,
      'src/a.component.ts': inline('', '    <app-tip /><app-save />'),
    });
    expect(instances.filter((i) => i.file === 'src/a.component.ts').map((i) => `${i.component} ${i.wraps ?? ''}`)).toEqual(['app-tip [ftngTooltip]', 'app-save ftng-button']);
  });
});
