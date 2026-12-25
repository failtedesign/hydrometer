# Compare a scan with the expected results

<!-- site: exclude -->

`npm test` scans the sample apps in `samples/` and compares the results with `samples/expected/`, which holds the hand-written ground truth. Every field of every instance is compared, and so is every other value in the expected files: each app's totals, installed versions and ignored files, and the whole of `summary.json`. Every pull request runs it in CI, so a wrong count is caught on the change that caused it.

This page is for maintainers and adapter authors. It covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [What is compared](#what-is-compared)
- [How instances are compared](#how-instances-are-compared)
- [Fields that don't apply to a platform](#fields-that-dont-apply-to-a-platform)
- [Each case has a sample](#each-case-has-a-sample)
- [Read a difference](#read-a-difference)
- [Change the expected results](#change-the-expected-results)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **The expected files are generated.** Each instance in the samples has an `expect:` marker comment on its line, and `samples/scripts/build-expected.mjs` collects them into `samples/expected/<app>.json` and `samples/expected/summary.json`. Don't edit the JSON by hand. See [the samples README](../samples/README.md#expected-results) for the marker format.
- **The samples were written for the scanner.** For a check against real code, counted by hand, see [Accuracy against a hand count](accuracy.md).
- **It runs with every `npm test`.** There's nothing separate to run. [The test workflow](../.github/workflows/test.yml) runs `npm test` on every pull request and each push to `development` or `main`.

## Quick start

1. Run the tests:

   ```bash
   npm test
   ```

2. Find the comparison in the results. With `--reporter=verbose`, each part is its own test:

   ```bash
   npx vitest run packages/cli/test/expected.test.ts --reporter=verbose
   ```

   ```text
   ✓ a scan of samples/ matches samples/expected/ > react instances, on every field
   ...
   ✓ a scan of the sample repos matches samples/expected/ > web-react instances, on every field, with paths relative to the repo
   ...
   ✓ a scan of the sample repos matches samples/expected/ > web-react.json: path, defaultPlatform, packages, totals and ignoredFiles
   ...
   ✓ a scan of the sample repos matches samples/expected/ > the apps in summary.json
   ```

3. If a test fails, its message lists every difference, one per line. See [Read a difference](#read-a-difference).

## What is compared

There are two scans, and between them they cover every value in `samples/expected/`:

| Scan | What it's compared with |
| --- | --- |
| `samples/` as one repo | Each platform's instances, across every app it appears in, on every field |
| Each app as a repo of its own, built by `samples/scripts/build-repos.mjs` and scanned on its own | Each app's instances, with paths relative to its repo; the rest of each `<app>.json`; and the apps in `summary.json` |

For the rest of each `<app>.json`, the scan of the app's repo gives:

| Expected value | From the scan |
| --- | --- |
| `path` | The folder in `samples/apps/` whose `package.json` is named `sample-<app>` |
| `defaultPlatform` | The platform of the most specific entry in `samples/ds-scanner.config.json` that covers `path` |
| `packages` | `versions` in `snapshot.json` |
| `totals.instances` and each platform's `instances` and `bySource` | `instances` in `snapshot.json` |
| Each platform's `dsComponents` | The `ds` instances in `instances.jsonl`, counted by component |
| `ignoredFiles` | `ignoredFiles` in `snapshot.json`, with `path` in front |

The apps in `summary.json`, each with its instances, unresolved instances and installed packages, are compared with each repo's `snapshot.json`, and its token coverage with the `samples/` scan's. Its `note` isn't a result, so it isn't compared.

See [One repo per app](../samples/README.md#one-repo-per-app).

## How instances are compared

**Which instances.** The results list design system and unresolved instances, so those are the ones compared. A marker of another source, `local` or `third-party`, adds no instance to the expected files.

**Pairing.** Instances are paired by file, line and component. When the same component appears more than once on a line, the expected ones are taken in marker order and the scanned ones in column order. An expected instance with no partner is reported as missing, and a scanned one as extra.

**Fields.** Every instance field in [the adapter contract](contract.md#instance) is compared, except these:

| Field | Why it isn't compared |
| --- | --- |
| `file`, `line`, `component` | They pair the instances, so a wrong value shows as a missing instance and an extra one. |
| `platform` | It picks which instances are compared. |
| `column`, `adapter`, `entry` | The expected files don't record them. |

The list comes from the contract, so a field added to the contract is compared as soon as it's added: until the markers give it, every instance that has it shows a difference.

For each paired instance:

- **A field the expected instance gives** must have the same value.
- **A field the expected instance leaves out** must be absent from the scanned one. For example, an instance without `alias=` in its marker must not have an `alias`.
- **`syntax`** is on every expected instance. `build-expected.mjs` fills it in from the file where that's certain, `jsx` in `.tsx` and `.jsx` files and `template` in `.vue` files, and every other marker gives it.
- **`props`** is compared only for the props the marker lists. The sample markers list every prop, but a marker of your own can list fewer: `props={"...":true}` checks that the spread is recorded, and other props on the same instance aren't compared.

## Fields that don't apply to a platform

Some fields can't occur on a platform, such as `case` on React, which only Vue templates have. `NOT_APPLYING` in `packages/cli/test/expected.ts` lists them, with the reason for each:

```ts
angular: {
  alias: 'a selector is used as declared, never imported under another name',
  parent: 'only JSX names a subcomponent through its parent, as in <Modal.Header>',
  ...
},
```

They're still compared: an instance of that platform must leave them out. Two tests keep the list honest:

- every field in it is a contract field, and every platform has an entry;
- no expected instance sets a field the list says doesn't apply to its platform.

## Each case has a sample

The "What is counted" section of each adapter guide, [React](react.md#what-is-counted), [React Native](react-native.md#what-is-counted), [Vue](vue.md#what-is-counted), [Angular](angular.md#what-is-counted) and [web components](web-components.md#what-is-counted-and-where), lists the cases the adapter handles, counted or not. Each case is a table row or a list item, and links to a line in the samples that shows it:

```markdown
- Fragments, `<>…</>`. Sample: [`App.tsx:45`](../samples/apps/web-react/src/App.tsx#L45).
```

That line has an `expect:` marker. A counted case has the instance's marker. A case that isn't counted has `expect: none`, which adds no instance, so the scan fails with an extra instance if it counts one there:

```tsx
<>{children}</>{/* expect: none */}
```

`packages/cli/test/guide-samples.test.ts` checks each guide:

- every case in the section links to a sample;
- each link's text matches its target, such as `` `App.tsx:40` `` for `App.tsx#L40`;
- the linked file exists, and the line has an `expect:` marker.

## Read a difference

**An instance.** Each line names the file, line and component, then what differs:

```text
apps/web-react/src/pages/Settings.tsx:7 Card alias: expected (absent), actual "FailteCard"
apps/web-react/src/App.tsx:31 Button: missing, expected {"file":"apps/web-react/src/App.tsx","line":31,"component":"Button",...}
apps/web-react/src/pages/Settings.tsx:7 FailteCard: extra, found {"file":"apps/web-react/src/pages/Settings.tsx","line":7,"component":"FailteCard",...}
```

- **A field line** means the instance was found, with one field wrong. `(absent)` means the field isn't there.
- **Missing** means the adapter didn't find an instance the marker expects.
- **Extra** means the adapter found an instance no marker expects. On an `expect: none` line, it means the adapter counted something it shouldn't.
- **Missing plus extra on the same line** usually means the component's name is wrong, such as `FailteCard` instead of `Card`.

**Another value.** Each line names the value by its path in the file:

```text
web-react.json.defaultPlatform: expected "vue", actual "react"
web-react.json.totals.byPlatform.react.dsComponents.Card: expected 5, actual 4
web-react.json.ignoredFiles: expected [], actual ["apps/web-react/src/components/Button.test.tsx"]
```

A list of a different length is shown whole, as `ignoredFiles` is here. A list of the same length is compared item by item, as in `summary.json.apps[0].packages[1].installed`.

**A guide's case.** The guide test names the case or the link:

```text
- Fragments, `<>…</>`.
../samples/apps/web-react/src/App.tsx#L20 has no expect: marker
```

The first is a case with no sample link. The second is a link to a line without a marker, usually because lines in the sample moved.

## Change the expected results

When a sample app changes, or a story adds a case:

1. Add or change the `expect:` marker on the instance's line. A line with several instances has one marker for each, in order. In a `.ts` or `.html` file, give `syntax=`.
2. Rebuild the expected files:

   ```bash
   node samples/scripts/build-expected.mjs
   ```

3. Check the diff of `samples/expected/`, and update the totals table in [the samples README](../samples/README.md#expected-results) if the counts changed.
4. If the adapter handles a new case, add it to the "What is counted" section of its guide, with a link to the sample line.

Adding lines to the end of a sample file, or to a line that's already there, keeps the line numbers the guides link to. Lines added in the middle move every marker after them, and the guide test names each link that no longer lands on a marker.

## Examples

**A case that isn't counted.** React doesn't count fragments. `web-react/src/App.tsx` shows one, with `expect: none`, and the React guide links to it. If a change made the React adapter count fragments, the React test would report an extra instance at `apps/web-react/src/App.tsx:40`.

**A field the marker got wrong.** If the marker of `<FailteCard>` in `web-react/src/pages/Settings.tsx` had no `alias=`, the comparison would report `alias: expected (absent), actual "FailteCard"`. The contract says `alias` is the name used in the file, so the adapter is right, and the marker needs `alias=FailteCard`.

**A card holding two buttons on one line.** Each app has a `Shortcuts` card, such as this one in `web-react/src/App.tsx`:

```tsx
<Card title="Shortcuts">{/* expect: ds Card props={"title":"Shortcuts"} */}<Button>Save</Button>{/* expect: ds Button props={} */}<Button>Cancel</Button>{/* expect: ds Button props={} */}</Card>
```

The `Card` pairs on its own name. The two `Button`s pair in order: the first marker with the leftmost button, and the second with the next.

## Troubleshooting

**`a marker in a .ts file needs syntax=`.** `build-expected.mjs` can't tell from a `.ts` or `.html` file whether a tag is in an Angular template, a Lit template or plain HTML. Add `syntax=template`, `syntax=html`, `syntax=h` or `syntax=jsx` to the marker.

**A field is wrong on many instances at once.** The markers may be missing a key that the adapter now fills, such as `case=pascal`, or the contract has a new field. Fix the markers if the adapter is right, then rebuild the expected files.

**`never sets a field that does not apply to the platform` fails.** A marker gives a field that `NOT_APPLYING` says can't occur on its platform. Either the marker is wrong, or the field does apply now, and its line comes out of `NOT_APPLYING`.

**`totals` differ but every instance matches.** The totals come from `snapshot.json`, not from `instances.jsonl`. Check how the scan totals the instances, such as which sources it lists.

**A guide link has no marker.** A sample line moved. Change the link to the line's new number, in both the link text and the `#L` anchor.
