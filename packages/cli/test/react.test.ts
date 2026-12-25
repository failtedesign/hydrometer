import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { REACT_CONTRACT_VERSION } from '../src/adapters/react.js';
import { runScan } from '../src/commands/scan.js';
import { CONFIG_FILE } from '../src/constants.js';
import { CONTRACT, SAMPLES, checkResults, fakeIo, readLines, scanFiles, summary, writeFiles } from './helpers.js';
import './every-source.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'react-test-'));
});
afterEach(async () => {
  // Every instances.jsonl and diagnostics.jsonl written here is checked against the contract.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const DS = '@failte/ui';
const CONFIG = { platforms: { react: { packages: [DS] } } };

const scan = (files: Record<string, unknown>, config: unknown = CONFIG) => scanFiles(tmp, files, config);

describe('the React adapter', () => {
  it('was written for the contract version in contract.json', async () => {
    const contract = JSON.parse(await readFile(join(CONTRACT, 'contract.json'), 'utf8'));
    expect(REACT_CONTRACT_VERSION).toBe(contract.contractVersion);
  });
});

describe('files read', () => {
  it('reads every JavaScript and TypeScript extension, but not declaration files', async () => {
    const use = `import { Button } from '${DS}';\nexport const A = () => <Button />;\n`;
    const { instances } = await scan({
      'src/a.js': use,
      'src/b.jsx': use,
      'src/c.mjs': use,
      'src/d.cjs': use,
      'src/e.ts': `import { Button } from '${DS}';\nimport { createElement } from 'react';\nexport const A = () => createElement(Button);\n`,
      'src/f.tsx': use,
      'src/g.mts': `import { Button } from '${DS}';\nimport { createElement } from 'react';\nexport const A = () => createElement(Button);\n`,
      'src/h.cts': `import { Button } from '${DS}';\nimport { createElement } from 'react';\nexport const A = () => createElement(Button);\n`,
      'src/types.d.ts': `declare const x: JSX.Element;\nexport const y = <Button />;\n`,
      'src/readme.md': '<Button />',
    });
    expect(instances.map((i) => i.file)).toEqual(['a.js', 'b.jsx', 'c.mjs', 'd.cjs', 'e.ts', 'f.tsx', 'g.mts', 'h.cts'].map((f) => `src/${f}`));
  });

  it('writes each instance at the < of its tag or the start of its call, 1-based, with the repo and commit', async () => {
    const { instances } = await scan({
      'src/App.tsx': `import React from 'react';\nimport { Card } from '${DS}';\nexport const App = () => (\n  <main>\n    <Card title="x" />\n    {React.createElement(Card, null)}\n  </main>\n);\n`,
    });
    expect(instances.map((i) => [i.line, i.column, i.syntax])).toEqual([
      [5, 5, 'jsx'],
      [6, 6, 'createElement'],
    ]);
    expect(instances[0]).toMatchObject({ entry: 'react', adapter: 'react', platform: 'react', repo: 'repo', commit: null });
  });
});

describe('sources', () => {
  it('tells design system, local, third-party and unresolved apart', async () => {
    const { instances } = await scan({
      'src/App.tsx': [
        `import { Button } from '${DS}';`,
        `import { Icon } from '${DS}/icon';`,
        `import Select from 'react-select';`,
        `import { Panel } from './Panel';`,
        `const Local = () => null;`,
        `export function App({ As }: { As: any }) {`,
        `  const Picked = Math.random() > 0.5 ? Button : Icon;`,
        `  return <><Button /><Icon /><Select /><Panel /><Local /><As /><Picked /></>;`,
        `}`,
      ].join('\n'),
      'src/Panel.tsx': 'export function Panel() { return null; }\n',
    });
    expect(summary(instances)).toEqual([
      'Button ds',
      'Icon ds',
      'Select third-party',
      'Panel local',
      'Local local',
      '(unresolved) unresolved',
      '(unresolved) unresolved',
    ]);
    expect(instances[5]!.component).toBeNull();
  });

  it('counts a workspace package as local, and a design system package as ds even when its source is in the repo', async () => {
    const { instances } = await scan({
      'packages/shared/package.json': { name: '@failte/shared', main: 'dist/index.js', source: 'src/index.ts' },
      'packages/shared/src/index.ts': `export { Banner } from './Banner';\n`,
      'packages/shared/src/Banner.tsx': 'export function Banner() { return null; }\n',
      'packages/ui/package.json': { name: DS, main: 'src/index.ts' },
      'packages/ui/src/index.ts': 'export function Button() { return null; }\n',
      'apps/web/src/App.tsx': `import { Banner } from '@failte/shared';\nimport { Button } from '${DS}';\nexport const App = () => <><Banner /><Button /></>;\n`,
    });
    expect(summary(instances)).toEqual(['Banner local via=packages/shared/src/index.ts', 'Button ds']);
  });

  it('never reads node_modules, so installed dependencies change nothing', async () => {
    const files = {
      'src/App.tsx': `import { Chart } from 'charts';\nimport { Button } from '${DS}';\nexport const App = () => <><Chart /><Button /></>;\n`,
    };
    const without = await scan(files);
    await rm(join(tmp, 'out'), { recursive: true, force: true });
    const withModules = await scan({
      ...files,
      'node_modules/charts/package.json': { name: 'charts', main: 'index.js' },
      'node_modules/charts/index.js': `export { Chart } from '${DS}';\n`,
      [`node_modules/${DS}/package.json`]: { name: DS },
    });
    expect(summary(withModules.instances)).toEqual(summary(without.instances));
    expect(summary(without.instances)).toEqual(['Chart third-party', 'Button ds']);
  });
});

describe('what is not counted', () => {
  it('skips HTML and custom elements, fragments, React’s own components and components passed as values', async () => {
    const { instances } = await scan({
      'src/App.tsx': [
        `import React, { Fragment, Suspense, StrictMode, Profiler } from 'react';`,
        `import { motion } from 'framer-motion';`,
        `import { Button, Route } from '${DS}';`,
        `export const App = () => (`,
        `  <StrictMode><Suspense><Profiler id="p" onRender={() => {}}>`,
        `    <div><failte-badge /><svg:rect /><></><Fragment /><React.Fragment />`,
        `      <Route component={Button} />`,
        `      <motion.div />`,
        `    </div>`,
        `  </Profiler></Suspense></StrictMode>`,
        `);`,
      ].join('\n'),
    });
    expect(summary(instances)).toEqual(['Route ds', 'motion.div third-party parent=motion']);
  });
});

describe('imports', () => {
  it('follows aliases, namespace and default imports, and names the component by its export', async () => {
    const { instances } = await scan({
      'src/App.tsx': [
        `import { Button as DSButton } from '${DS}';`,
        `import * as DS from '${DS}';`,
        `import Tooltip from '${DS}/tooltip';`,
        `import Hero from './Hero';`,
        `import Anonymous from './Anonymous';`,
        `export const App = () => <><DSButton /><DS.Button /><DS.Modal.Header /><Tooltip /><Hero /><Anonymous /></>;`,
      ].join('\n'),
      'src/Hero.tsx': 'export default function HeroBanner() { return null; }\n',
      'src/Anonymous.tsx': 'export default () => null;\n',
    });
    expect(summary(instances)).toEqual([
      'Button ds alias=DSButton',
      'Button ds alias=DS.Button',
      'Modal.Header ds alias=DS.Modal.Header parent=Modal',
      'Tooltip ds',
      'HeroBanner local alias=Hero',
      'Anonymous local',
    ]);
  });

  it('follows re-exports at any depth, through index files and the .js→.ts rewrite, listing each file passed through', async () => {
    const { instances } = await scan({
      'src/App.tsx': `import { FailteCard, Alert, Banner, Hero } from './ui/index.js';\nexport const App = () => <><FailteCard /><Alert /><Banner /><Hero /></>;\n`,
      'src/ui/index.ts': `export { Card as FailteCard } from './ds';\nexport * from './more';\nexport { default as Hero } from './Hero';\n`,
      'src/ui/ds.ts': `export { Card, Alert } from '${DS}';\n`,
      'src/ui/more/index.ts': `export * from './ds-more';\nexport { Banner } from './Banner';\n`,
      'src/ui/more/ds-more.ts': `export { Alert } from '${DS}';\n`,
      'src/ui/more/Banner.tsx': 'export function Banner() { return null; }\n',
      'src/ui/Hero.tsx': 'function Hero() { return null; }\nexport default Hero;\n',
    });
    expect(summary(instances)).toEqual([
      'Card ds alias=FailteCard via=src/ui/index.ts,src/ui/ds.ts',
      'Alert ds via=src/ui/index.ts,src/ui/more/index.ts,src/ui/more/ds-more.ts',
      'Banner local via=src/ui/index.ts,src/ui/more/index.ts',
      'Hero local via=src/ui/index.ts',
    ]);
  });

  it('stops at an import cycle', async () => {
    const { instances } = await scan({
      'src/App.tsx': `import { Loop } from './a';\nexport const App = () => <Loop />;\n`,
      'src/a.ts': `export * from './b';\n`,
      'src/b.ts': `export * from './a';\n`,
    });
    expect(summary(instances)).toEqual(['Loop local']);
  });

  it('follows tsconfig and jsconfig paths and baseUrl, through extends in the repo', async () => {
    const { instances } = await scan({
      'tsconfig.base.json': `{\n  // Comments and trailing commas are allowed, as in TypeScript.\n  "compilerOptions": { "paths": { "@/*": ["./apps/web/src/*"], }, },\n}\n`,
      'apps/web/tsconfig.json': { extends: '../../tsconfig.base.json' },
      'apps/web/src/App.tsx': `import { Card } from '@/ui';\nimport { Banner } from 'components/Banner';\nexport const App = () => <><Card /><Banner /></>;\n`,
      'apps/web/src/ui/index.ts': `export { Card } from '${DS}';\n`,
      'apps/legacy/jsconfig.json': { compilerOptions: { baseUrl: 'src' } },
      'apps/legacy/src/App.jsx': `import { Banner } from 'components/Banner';\nexport const App = () => <Banner />;\n`,
      'apps/legacy/src/components/Banner.jsx': 'export function Banner() { return null; }\n',
    });
    expect(summary(instances)).toEqual([
      'Banner local',
      'Card ds via=apps/web/src/ui/index.ts',
      'Banner third-party',
    ]);
  });
});

describe('subcomponents', () => {
  it('counts Modal.Header under its own name with Modal as its parent', async () => {
    const { instances } = await scan({
      'src/App.tsx': `import { Modal } from '${DS}';\nexport const App = () => <Modal><Modal.Header /></Modal>;\n`,
    });
    expect(summary(instances)).toEqual(['Modal ds', 'Modal.Header ds parent=Modal']);
  });
});

describe('props', () => {
  it('keeps literals, marks expressions and spreads, and leaves out children', async () => {
    const { instances } = await scan({
      'src/App.tsx': [
        `import { createElement } from 'react';`,
        `import { Button } from '${DS}';`,
        `export const App = (p: any) => <>`,
        `  <Button label="a" size={2} offset={-1} big={1_000} on={true} off={false} icon={null} flag tpl={\`x\`} go={() => p} {...p}>child</Button>`,
        `  {createElement(Button, { label: 'b', flag, n: 3, ...p, [p.key]: 1, go() {} }, 'child')}`,
        `  {createElement(Button, p)}`,
        `  {createElement(Button)}`,
        `</>;`,
        `const flag = true;`,
      ].join('\n'),
    });
    expect(instances.map((i) => i.props)).toEqual([
      {
        label: 'a',
        size: 2,
        offset: -1,
        big: 1000,
        on: true,
        off: false,
        icon: null,
        flag: true,
        tpl: 'x',
        go: { expression: true },
        '...': true,
      },
      { label: 'b', flag: { expression: true }, n: 3, '...': true, go: { expression: true } },
      { '...': true },
      {},
    ]);
  });
});

describe('entries that cover the same file', () => {
  it('gives each ds instance to the entry its package belongs to, and everything else to the first entry', async () => {
    const { instances, repo } = await scan(
      {
        'src/App.tsx': `import { Button } from '@failte/ui';\nimport { Old } from '@failte/legacy';\nimport { Panel } from './Panel';\nexport const App = () => <><Button /><Old /><Panel /></>;\n`,
        'src/Panel.tsx': 'export function Panel() { return null; }\n',
      },
      {
        platforms: {
          react: { packages: ['@failte/ui'] },
          'react-legacy': { adapter: 'react', packages: ['@failte/legacy'] },
        },
      },
    );
    expect(instances.map((i) => `${i.component} ${i.source} ${i.entry}`)).toEqual([
      'Button ds react',
      'Old ds react-legacy',
      'Panel local react',
    ]);
    expect(repo.instances).toEqual({ react: { ds: 1 }, 'react-legacy': { ds: 1 } });
  });
});

describe('counts', () => {
  it('gives each counting entry its instances by source in snapshot.json and the terminal', async () => {
    const { repo, out } = await scan(
      { 'src/App.tsx': `import { Button } from '${DS}';\nexport const App = () => <Button />;\n`, 'wc/index.html': '<x-a></x-a>\n' },
      { platforms: { react: { packages: [DS], paths: ['src/**'] }, 'web-components': { packages: ['@failte/wc'], paths: ['wc/**'] } } },
    );
    expect(repo.instances).toEqual({ react: { ds: 1 }, 'web-components': {} });
    expect(out).toContain('repo: 2 files (react 1, web-components 1)\n  react: 1 instance (1 ds)\n  web-components: 0 instances\n');
  });
});

describe('files with syntax errors', () => {
  it('counts every instance, marks it recovered, and gives the file one warning at its first error', async () => {
    const { instances, diagnostics, out, code } = await scan({
      'src/Broken.tsx': `import { Button, Card } from '${DS}';\nconst a = 1 +;\nconst b = );\nexport const App = () => <Card><Button /></Card>;\n`,
      'src/Fine.tsx': `import { Button } from '${DS}';\nexport const A = () => <Button />;\n`,
      'src/Other.tsx': `import { Button } from '${DS}';\nexport const B = () => <Button />;\n`,
      'src/More.tsx': `import { Button } from '${DS}';\nexport const C = () => <Button />;\n`,
      'src/Last.tsx': `import { Button } from '${DS}';\nexport const D = () => <Button />;\n`,
    });
    expect(code).toBe(0);
    expect(instances.filter((i) => i.recovered).map((i) => i.component)).toEqual(['Card', 'Button']);
    expect(instances.filter((i) => !i.recovered)).toHaveLength(4);
    expect(diagnostics.filter((d) => d.file)).toEqual([
      {
        level: 'warning',
        message: 'src/Broken.tsx:2:14: Expression expected. (2 syntax errors). Instances in this file are counted but may be incomplete.',
        file: 'src/Broken.tsx',
        line: 2,
        column: 14,
        entry: 'react',
        adapter: 'react',
      },
    ]);
    // One line per repo, not per file; 1 of 5 files is under a quarter.
    expect(out).toContain('  1 file has syntax errors; see diagnostics.jsonl.\n');
    expect(out).not.toContain('Broken.tsx');
    expect(out).not.toContain('such as Flow');
  });

  it("adds a hint when a quarter or more of the repo's files have errors", async () => {
    const broken = `import { Button } from '${DS}';\ntype T = {| a: string |};\nexport const A = () => <Button />;\n`;
    const { out } = await scan({
      'src/a.js': broken,
      'src/b.js': broken,
      'src/c.tsx': `export const C = 1;\n`,
      'src/d.tsx': `export const D = 1;\n`,
      'src/e.tsx': `export const E = 1;\n`,
      'src/f.tsx': `export const F = 1;\n`,
    });
    expect(out).toContain("  2 files have syntax errors; see diagnostics.jsonl.\n  The repo may use syntax the parser doesn't support, such as Flow.\n");
  });

  it('gives the sample its warning', async () => {
    const out = join(tmp, 'out');
    await runScan([SAMPLES, '--out', out], fakeIo());
    const diagnostics = await readLines(join(out, 'samples', 'diagnostics.jsonl'));
    expect(diagnostics.filter((d) => d.file && d.entry === 'react')).toEqual([
      {
        level: 'warning',
        message:
          'apps/web-react/src/pages/Promo.tsx:5:22: Expression expected. (1 syntax error). Instances in this file are counted but may be incomplete.',
        file: 'apps/web-react/src/pages/Promo.tsx',
        line: 5,
        column: 22,
        entry: 'react',
        adapter: 'react',
      },
    ]);
  });
});

describe('files that cannot be read', () => {
  it('skips the file with a warning giving its file and reason, and keeps the exit code', async () => {
    const root = join(tmp, 'repo');
    await writeFiles(root, { [CONFIG_FILE]: CONFIG, 'src/App.tsx': `import { Button } from '${DS}';\nexport const A = () => <Button />;\n` });
    await writeFile(join(root, 'src/Latin1.tsx'), Buffer.from([0x3c, 0x42, 0xe9, 0x2f, 0x3e]));
    const io = fakeIo();
    const code = await runScan([root, '--out', join(tmp, 'out')], io);
    expect(code).toBe(0);
    const diagnostics = await readLines(join(tmp, 'out', 'repo', 'diagnostics.jsonl'));
    expect(diagnostics.filter((d) => d.file)).toEqual([
      { level: 'warning', message: 'src/Latin1.tsx: not UTF-8 text, so it was skipped.', file: 'src/Latin1.tsx', entry: 'react', adapter: 'react' },
    ]);
    expect(io.out()).toContain("  react: 1 instance (1 ds)\n  1 file couldn't be read; see diagnostics.jsonl.\n");
  });
});
