import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkResults, scanFiles, summary } from './helpers.js';
import './every-source.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'react-native-test-'));
});
afterEach(async () => {
  // Every instances.jsonl and diagnostics.jsonl written here is checked against the contract.
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const DS = '@failte/native';
const CONFIG = { platforms: { 'react-native': { packages: [DS] } } };
const scan = (files: Record<string, unknown>, config: unknown = CONFIG) => scanFiles(tmp, files, config);

describe('the React Native adapter', () => {
  it('counts components by the React rules, on the react-native platform', async () => {
    const { instances, repo, out } = await scan({
      'src/Home.tsx': [
        `import { createElement } from 'react';`,
        `import { Button as DSButton, Card } from '${DS}';`,
        `import Toast from 'react-native-toast-message';`,
        `import { StatCard } from './StatCard';`,
        `export function Home({ As }: { As: any }) {`,
        `  return <><Card><Card.Header /></Card><DSButton label="Go" {...As} /><Toast /><StatCard />{createElement(As)}</>;`,
        `}`,
      ].join('\n'),
      'src/StatCard.tsx': 'export function StatCard() { return null; }\n',
    });
    expect(summary(instances)).toEqual([
      'Card ds',
      'Card.Header ds parent=Card',
      'Button ds alias=DSButton',
      'Toast third-party',
      'StatCard local',
      '(unresolved) unresolved',
    ]);
    expect(instances[2]).toMatchObject({ entry: 'react-native', adapter: 'react-native', platform: 'react-native', props: { label: 'Go', '...': true } });
    expect(repo.instances).toEqual({ 'react-native': { ds: 3, unresolved: 1 } });
    expect(out).toContain('  react-native: 4 instances (3 ds, 1 unresolved)\n');
  });
});

describe("React Native's own components", () => {
  it('are not counted, however they are imported, while a design system component of the same name is', async () => {
    const { instances } = await scan({
      'src/Home.tsx': [
        `import { View, Text, ScrollView, Animated } from 'react-native';`,
        `import * as RN from 'react-native';`,
        `import SafeView from 'react-native/Libraries/Components/View/View';`,
        `import { Box } from './ui';`,
        `import { Text as DSText } from '${DS}';`,
        `export const Home = () => (`,
        `  <View><ScrollView><Animated.View /><RN.Text /><SafeView /><Box /><Text /><DSText /></ScrollView></View>`,
        `);`,
      ].join('\n'),
      'src/ui.ts': `export { View as Box } from 'react-native';\n`,
    });
    expect(summary(instances)).toEqual(['Text ds alias=DSText']);
  });

  it('are counted by a React entry, which knows nothing of React Native', async () => {
    const { instances } = await scan(
      { 'src/Home.tsx': `import { View } from 'react-native';\nexport const Home = () => <View />;\n` },
      { platforms: { react: { packages: [DS] } } },
    );
    expect(summary(instances)).toEqual(['View third-party']);
  });
});

describe('platform files', () => {
  it('gives instances in .ios., .android., .native. and .web. files their file platform', async () => {
    const use = `import { Button } from '${DS}';\nexport const A = () => <Button />;\n`;
    const { instances } = await scan({
      'src/A.ios.tsx': use,
      'src/B.android.jsx': use,
      'src/C.native.ts': `import { Button } from '${DS}';\nimport { createElement } from 'react';\nexport const C = () => createElement(Button);\n`,
      'src/D.web.js': use,
      'src/E.tsx': use,
      'src/F.iosx.tsx': use,
    });
    expect(summary(instances)).toEqual([
      'Button ds filePlatform=ios',
      'Button ds filePlatform=android',
      'Button ds filePlatform=native',
      'Button ds filePlatform=web',
      'Button ds',
      'Button ds',
    ]);
  });

  it('is not set by a React entry', async () => {
    const { instances } = await scan(
      { 'src/A.ios.tsx': `import { Button } from '${DS}';\nexport const A = () => <Button />;\n` },
      { platforms: { react: { packages: [DS] } } },
    );
    expect(instances[0]!.filePlatform).toBeUndefined();
  });

  it('are found by imports without the platform, in the order ios, android, native, web', async () => {
    const { instances } = await scan({
      'src/App.tsx': [
        `import { Profile } from './Profile';`,
        `import { Settings } from './Settings';`,
        `import { Banner } from './Banner';`,
        `import { Hero } from './hero';`,
        `import { PayButton } from './ui';`,
        `export const App = () => <><Profile /><Settings /><Banner /><Hero /><PayButton /></>;`,
      ].join('\n'),
      // Both platforms: ios comes first, so the import leads to the design system, not the local one.
      'src/Profile.ios.tsx': `export { Avatar as Profile } from '${DS}';\n`,
      'src/Profile.android.tsx': 'export function Profile() { return null; }\n',
      // A plain file wins over platform files.
      'src/Settings.tsx': 'export function Settings() { return null; }\n',
      'src/Settings.ios.tsx': `export { Card as Settings } from '${DS}';\n`,
      'src/Banner.web.tsx': 'export function Banner() { return null; }\n',
      'src/hero/index.native.ts': `export { Hero } from '${DS}';\n`,
      // A barrel in a platform file still leads to the design system.
      'src/ui.android.ts': `export { Button as PayButton } from '${DS}';\n`,
    });
    expect(summary(instances)).toEqual([
      'Avatar ds alias=Profile via=src/Profile.ios.tsx',
      'Settings local',
      'Banner local',
      'Hero ds via=src/hero/index.native.ts',
      'Button ds alias=PayButton via=src/ui.android.ts',
    ]);
  });

  it('are not found by imports in a React entry', async () => {
    const { instances } = await scan(
      {
        'src/App.tsx': `import { PayButton } from './ui';\nexport const App = () => <PayButton />;\n`,
        'src/ui.android.ts': `export { Button as PayButton } from '${DS}';\n`,
      },
      { platforms: { react: { packages: [DS] } } },
    );
    expect(summary(instances)).toEqual(['PayButton local']);
  });
});

describe('the primitives key', () => {
  it('is no longer known, so a config that sets it gets the unknown-key warning and still scans', async () => {
    const { code, out, instances } = await scan(
      { 'src/Home.tsx': `import { Button } from '${DS}';\nexport const Home = () => <Button />;\n` },
      { platforms: { 'react-native': { packages: [DS], primitives: ['View', 'Text'] } } },
    );
    expect(code).toBe(0);
    expect(out).toContain('platforms.react-native has an unknown key "primitives", which is ignored.');
    expect(summary(instances)).toEqual(['Button ds']);
  });
});
