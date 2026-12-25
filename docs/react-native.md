# Count React Native components

When a config has an entry with the `react-native` adapter, [`hydrometer scan`](scan.md) counts the components in React Native code the same way it counts React's. Only three things differ: React Native's own components aren't counted, platform files are marked, and imports find platform files.

This page is for consultants and design system leads reading React Native results. Everything not covered here, such as sources, naming, props and syntax errors, works as in [Count React components](react.md). It covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [What is counted](#what-is-counted)
- [React Native's own components](#react-natives-own-components)
- [Platform files](#platform-files)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **A config with a React Native entry.** [`hydrometer init`](init.md) writes one, such as `"react-native": { "packages": ["@failte/ds-native"], "paths": ["apps/mobile-rn/**"] }`.
- **The design system packages in `packages`.** As in React, they decide what counts as `ds`.
- **No install needed.** `node_modules` is never read.

## Quick start

1. Scan the samples:

   ```bash
   hydrometer scan samples
   ```

   ```text
   samples: 63 files, 1 ignored (react 25, react-native 6, vue 18, angular 8, web-components 63)
     react: 22 instances (21 ds, 1 unresolved, 1 recovered; 1 file with syntax errors)
     react-native: 11 instances (11 ds)
     ...
     3 files have syntax errors; see diagnostics.jsonl.
     Token coverage 37.4% (color 50.0%, spacing 29.4%, type 26.1%, radius 60.0%, shadow 0.0%); 67 hardcoded values, 10 unresolved; see values.jsonl.
   ```

2. Open `scan-results/samples/instances.jsonl` and look for `"platform":"react-native"`. This is `<Heading>` in `apps/mobile-rn/src/screens/Profile.ios.tsx`:

   ```json
   {"component":"Heading","entry":"react-native","adapter":"react-native","platform":"react-native","source":"ds","file":"apps/mobile-rn/src/screens/Profile.ios.tsx","line":7,"column":7,"syntax":"jsx","props":{},"filePlatform":"ios","repo":"samples","commit":"0660ebe35dd718a5e241127931522335a19270c3"}
   ```

The `View` around it isn't in the results: it's one of React Native's own components.

## What is counted

Everything [React counts](react.md#what-is-counted) is counted the same way. Each case below links to a line in the samples that shows it.

| Case | Sample |
| --- | --- |
| A JSX tag of a component, as in React | [`Home.tsx:8`](../samples/apps/mobile-rn/src/screens/Home.tsx#L8) |
| A design system component with the same name as one of React Native's: `Button` from `@failte/ds-native` is `ds` | [`Home.tsx:12`](../samples/apps/mobile-rn/src/screens/Home.tsx#L12) |
| A component in a file named for a platform, which has `filePlatform`; see [Platform files](#platform-files) | [`Profile.ios.tsx:7`](../samples/apps/mobile-rn/src/screens/Profile.ios.tsx#L7) |

**Not counted:** React Native's own components, however they're imported. See [React Native's own components](#react-natives-own-components).

- Imported directly: `import { View } from 'react-native'`. Sample: [`Home.tsx:7`](../samples/apps/mobile-rn/src/screens/Home.tsx#L7).
- Through a namespace: `<RN.Text>` after `import * as RN from 'react-native'`. Sample: [`Home.tsx:29`](../samples/apps/mobile-rn/src/screens/Home.tsx#L29).
- From inside the package: `react-native/Libraries/...`. Sample: [`Home.tsx:30`](../samples/apps/mobile-rn/src/screens/Home.tsx#L30).
- Through a repo file that re-exports them, such as `export { View as Box } from 'react-native'`. Sample: [`Home.tsx:28`](../samples/apps/mobile-rn/src/screens/Home.tsx#L28).

## React Native's own components

Components that come from the `react-native` package, such as `View`, `Text`, `ScrollView`, `Pressable` and `Animated.View`, aren't counted, just as HTML elements aren't counted in React. The audit is about the design system and the components teams build around it, not about the platform's building blocks.

They're left out however they're imported:

- directly: `import { View } from 'react-native'`;
- through a namespace: `<RN.Text>` after `import * as RN from 'react-native'`;
- from inside the package: `react-native/Libraries/...`;
- through a repo file that re-exports them, such as `export { View as Box } from 'react-native'`.

A design system component with the same name is still counted: `Text` imported from `@failte/ds-native` is `ds`. Components from other packages, such as `react-native-safe-area-context`, are `third-party`, as in React.

> Earlier versions had a `primitive` source and a `primitives` key that listed React Native components to count separately. Both are gone. A config that still has `primitives` gets the [unknown-key warning](config.md#unknown-keys-warn-fail-or-fix), and the scan goes on without it.

## Platform files

**File platform.** An instance in a file named for a platform has `filePlatform`:

| File | `filePlatform` |
| --- | --- |
| `Profile.ios.tsx` | `ios` |
| `Profile.android.tsx` | `android` |
| `Profile.native.tsx` | `native` |
| `Profile.web.tsx` | `web` |

Any extension the adapter reads works, such as `Profile.android.js`. Other files have no `filePlatform`.

**Imports.** React Native picks `Profile.ios.tsx` on iOS for `import { Profile } from './Profile'`. The scan does the same: when there's no `Profile.tsx`, the import tries `Profile.ios`, `Profile.android`, `Profile.native` and `Profile.web`, in that order, with each extension. The same goes for index files, such as `hero/index.native.ts`. A plain `Profile.tsx` always wins.

This matters when a platform file re-exports design system components. `export { Button as PayButton } from '@failte/ds-native'` in `ui.android.ts` makes `<PayButton>` a `ds` `Button`, with `via: ["src/ui.android.ts"]`. Without it, `<PayButton>` would look like a local component.

When `.ios` and `.android` files differ, the scan follows the `.ios` one. Instances in both files are counted, each with its own `filePlatform`.

## Examples

**The sample app.** `apps/mobile-rn` has 11 design system instances: `Card`, `Heading` and `Button`. Its own `StatCard` isn't listed, and its `View`, `Text` and `Pressable` elements aren't counted. `Profile.ios.tsx` and `Profile.android.tsx` each have a `Heading` and a `Button`, with `filePlatform` `ios` and `android`.

**A React entry over React Native code.** If a React entry's `paths` also cover a React Native app, for example after a typo in `paths`, it counts `View` and `Text` as `third-party`. The React adapter doesn't know React Native. Fix the entry's `paths` so each app is covered by the right adapter; see [Unknown keys](config.md#unknown-keys-warn-fail-or-fix) for an example.

## Troubleshooting

**A design system component in a platform file is missing, counted as `local`.** Check that the entry uses the `react-native` adapter: only React Native entries look for platform files. If the import has a path alias, check that the alias leads to the right folder.

**`unknown key "primitives"`.** Remove `primitives` from the config. React Native's own components are left out without it.
