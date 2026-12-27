# List and check adapters with `hydrometer adapters`

An adapter reads one platform's code and reports each component use it finds. Hydrometer has five built in: React, React Native, Vue, Angular and Web Components. Each adapter states the version of the [adapter contract](contract.md) it was written for, and the core checks that version before giving it any file, so an adapter built for a different contract fails clearly instead of producing wrong numbers.

`hydrometer adapters` lists the adapters this version can run and whether the core accepts each one. `hydrometer adapter-host` runs a built-in adapter as a separate process that speaks the [out-of-process protocol](contract.md#the-out-of-process-protocol), the way an adapter written in another language will.

This page covers:

- [Before you start](#before-you-start)
- [Quick start](#quick-start)
- [Options and exit codes](#options-and-exit-codes)
- [How versions are checked](#how-versions-are-checked)
- [Adapters in a separate process](#adapters-in-a-separate-process)
- [Run a built-in adapter with `adapter-host`](#run-a-built-in-adapter-with-adapter-host)
- [The `--json` output](#the---json-output)
- [Review the result](#review-the-result)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

## Before you start

- **Node 22 or later.**
- **Nothing else.** `adapters` reads nothing from your repos. `adapter-host` reads only the files the core names in its calls.

> **Status:** The built-in adapters are the only ones a scan runs today. A config can't yet name an adapter that isn't built in, so the version check passes for every scan, and the out-of-process protocol is used by `adapter-host` and the tests. Naming an adapter's command in the config is planned. The [conformance suite](contract.md#conformance) checks that every built-in adapter gives the same events in and out of process.
>
> **Install:** `npm install -g hydrometer`, or run it without installing with `npx hydrometer`. See [Install Hydrometer](install.md).

## Quick start

1. List the adapters:

   ```bash
   hydrometer adapters
   ```

   ```text
   This version of hydrometer implements contract 1.10.0. Built-in adapters:

   Adapter         Platform        Version  Contract  Status
   react           react           0.0.0    1.10.0    accepted
   react-native    react-native    0.0.0    1.10.0    accepted
   vue             vue             0.0.0    1.10.0    accepted
   angular         angular         0.0.0    1.10.0    accepted
   web-components  web-components  0.0.0    1.10.0    accepted
   ```

2. Check that every line says `accepted`. The command exits with code 1 when one doesn't.

3. For scripts, print the same list as JSON:

   ```bash
   hydrometer adapters --json
   ```

## Options and exit codes

```text
hydrometer adapters [options]
hydrometer adapter-host <adapter>
```

| Command and option | Description |
| --- | --- |
| `adapters` | List the adapters this version can run. |
| `adapters --json` | Print the list as JSON. See [The `--json` output](#the---json-output). |
| `adapter-host <adapter>` | Serve a built-in adapter over the out-of-process protocol on stdin and stdout: `react`, `react-native`, `vue`, `angular` or `web-components`. |
| `-h`, `--help` | Show help for the command. |

`adapters`:

| Code | Meaning |
| --- | --- |
| `0` | Every adapter is accepted. |
| `1` | An adapter is refused, or an option was wrong. |

`adapter-host`:

| Code | Meaning |
| --- | --- |
| `0` | The core sent `done`. |
| `1` | The core closed stdin without sending `done`, sent a line that isn't JSON, or the adapter name was wrong. The reason is printed to stderr. |

## How versions are checked

The core implements one contract version, `1.10.0` today, from [`packages/contract/contract.json`](../packages/contract/contract.json). Each adapter states the version it was written for: built-in adapters in their code, an adapter in a separate process in its [`hello`](contract.md#the-out-of-process-protocol). The core compares them before it gives the adapter any file.

| The adapter's version | What happens |
| --- | --- |
| The same major and minor as the core, such as `1.10.0` | Runs. |
| An older minor of the same major, such as `1.0.0` | Runs. A minor version only adds optional fields and calls, so the adapter's events are still valid. |
| A newer minor of the same major, such as `1.11.0` | Runs, with a warning in the terminal and `diagnostics.jsonl`. Fields in its events that this core doesn't know are kept as they are, in `instances.jsonl`, without being checked. |
| A different major, such as `2.0.0` or `0.9.0` | Refused. The scan stops with exit code 1 before any file is read. |
| Not a semver version, such as `1.4`, `v1.4.0` or `latest` | Refused, the same way. |

An adapter in a separate process is also refused when its `hello` doesn't match [`message-hello.json`](../packages/contract/schema/v1/message-hello.json), such as one without `extensions`: the core can't tell which files to give it. Fields a `hello` has that the schema doesn't list are allowed, for adapters on a newer minor version.

A refused adapter stops the whole scan rather than failing one repo, because every repo it scans would get numbers the core can't trust. A prerelease, such as `1.4.0-beta.1`, is compared by its major and minor like any other version.

The messages:

```text
The swiftui adapter was written for contract 2.1.0, and this version of the scanner implements contract 1.10.0. Their major versions differ, so its results can't be trusted. Upgrade the scanner, or use a version of the adapter written for contract 1.x.
```

```text
The test adapter's contract version, "latest", isn't a version like 1.10.0, so it can't be checked. This version of the scanner implements contract 1.10.0.
```

```text
Warning: The test adapter was written for contract 1.99.0, newer than this version of the scanner's 1.10.0. It runs, and fields this version doesn't know are kept as they are. Upgrade the scanner to check them.
```

## Adapters in a separate process

An adapter in a separate process gets exactly the calls an in-process adapter gets, as JSON lines on its stdin and stdout: a `collect` call for every file, every file's facts, then a `scanFile` call for every file, with the resolver's answers when it asks. The messages, their order and an example session are in [the adapter contract](contract.md#the-out-of-process-protocol). The core starts one process for each config entry, in the repo's root folder, and ends it with `done`.

The core checks everything the adapter sends against the contract's schemas, which ship with the CLI:

- **An invalid instance or diagnostic** isn't counted. The rest of the file's results are, and each invalid one becomes an error in `diagnostics.jsonl` that names the file and what's wrong:

  ```text
  src/a.tsx: the test adapter sent an invalid instance, which isn't counted: /line must be at least 1.
  ```

- **A message that breaks the protocol** fails the repo: a line on stdout that isn't JSON, a message of a type an adapter doesn't send, a reply to a call the core didn't make, or a `resolve` sent outside `scanFile`.
- **A process that exits before `done`** fails the repo, with the last part of its stderr in the error.
- **A reply that takes more than 60 seconds** fails the repo, and the process is stopped.
- **An `error` message** fails the repo with the adapter's message, as an exception from an in-process adapter would.

A failed repo is reported as any other: `failed` in its `snapshot.json`, with the error, and the scan exits with code 2. The other repos are still scanned.

## Run a built-in adapter with `adapter-host`

`adapter-host` serves one built-in adapter over the protocol. It's how the tests check that the five built-in adapters give the same results in and out of process, and a working adapter to compare yours with.

It says `hello` as soon as it starts, then answers the core's calls. You can drive it by hand. In a folder with `src/A.tsx`:

```tsx
import { Button } from '@failte/ds-react';

export const A = () => <Button variant="solid" />;
```

send it the request, the facts, one call and `done`:

```bash
printf '%s\n' \
  '{"type":"request","contractVersion":"1.10.0","context":{"root":".","entry":"react","adapter":"react","platform":"react","packages":["@failte/ds-react"],"options":{}}}' \
  '{"type":"facts","facts":[]}' \
  '{"type":"scanFile","id":1,"file":{"path":"src/A.tsx","absolutePath":"src/A.tsx"}}' \
  '{"type":"done"}' \
  | hydrometer adapter-host react
```

```text
{"type":"hello","name":"react","version":"0.0.0","contractVersion":"1.10.0","platform":"react","extensions":[".js",".jsx",".mjs",".cjs",".ts",".tsx",".mts",".cts"],"collect":false}
{"type":"scanned","id":1,"instances":[{"component":"Button","entry":"react","adapter":"react","platform":"react","source":"ds","file":"src/A.tsx","line":3,"column":24,"syntax":"jsx","props":{"variant":"solid"}}],"diagnostics":[]}
```

When a file imports from another repo file, the adapter asks the core where it leads with `resolve`, and waits for `resolved`. By hand, you answer those yourself, so files that import only from packages are the easiest to try.

Nothing but protocol messages goes to stdout. Errors go to stderr.

## The `--json` output

```json
{
  "contractVersion": "1.10.0",
  "adapters": [
    {
      "name": "react",
      "platform": "react",
      "version": "0.0.0",
      "contractVersion": "1.10.0",
      "builtIn": true,
      "accepted": true
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `contractVersion` | The contract version the core implements. |
| `adapters[].name` | The adapter's name, as config entries name it in `adapter`. |
| `adapters[].platform` | The platform its instances belong to. |
| `adapters[].version` | The adapter's own version. A built-in adapter's is the CLI's. |
| `adapters[].contractVersion` | The contract version the adapter was written for. |
| `adapters[].builtIn` | `true` for the adapters that ship with the CLI. |
| `adapters[].accepted` | Whether the core runs it. See [How versions are checked](#how-versions-are-checked). |
| `adapters[].message` | Why it's refused, or the warning it runs with. Left out when there's nothing to say. |

## Review the result

- **Every adapter you need is listed and accepted.** After upgrading Hydrometer, run `hydrometer adapters` before an audit.
- **The contract version matches what your adapter says.** An adapter author can compare `contractVersion` at the top with their adapter's `hello`.
- **A scan's `diagnostics.jsonl` has no `invalid instance` errors.** Each one is a use of a component that wasn't counted.

## Examples

**Check the adapters in CI before an audit run:**

```bash
hydrometer adapters --json > adapters.json || { echo "An adapter is refused"; exit 1; }
```

**List the platforms that are accepted, with jq:**

```bash
hydrometer adapters --json | jq -r '.adapters[] | select(.accepted) | .platform'
```

**Watch a built-in adapter's messages during a scan.** This session was recorded by putting a small relay, which logs every line in both directions, between the core and `adapter-host`. Here is the Vue adapter scanning a `.vue` file that imports `FailteCard` from a barrel; `collect` runs on both files first, and the adapter asks the resolver twice while it reads `App.vue`:

```text
adapter: {"type":"hello","name":"vue","version":"0.0.0","contractVersion":"1.10.0","platform":"vue","extensions":[".js",".jsx",".mjs",".cjs",".ts",".tsx",".mts",".cts",".vue"],"collect":true}
core:    {"type":"request","contractVersion":"1.10.0","context":{"root":"/repo","entry":"vue","adapter":"vue","platform":"vue","packages":["@failte/ds-vue"],"options":{},"catalogNames":[],"customElements":[]}}
core:    {"type":"collect","id":1,"file":{"path":"src/App.vue","absolutePath":"/repo/src/App.vue"}}
adapter: {"type":"collected","id":1,"facts":[]}
core:    {"type":"collect","id":2,"file":{"path":"src/ui/index.ts","absolutePath":"/repo/src/ui/index.ts"}}
adapter: {"type":"collected","id":2,"facts":[]}
core:    {"type":"facts","facts":[]}
core:    {"type":"scanFile","id":3,"file":{"path":"src/App.vue","absolutePath":"/repo/src/App.vue"}}
adapter: {"type":"resolve","id":1,"call":"import","fromFile":"src/App.vue","specifier":"./ui"}
core:    {"type":"resolved","id":1,"result":{"kind":"file","file":"src/ui/index.ts"}}
adapter: {"type":"resolve","id":2,"call":"export","file":"src/ui/index.ts","name":"FailteCard"}
core:    {"type":"resolved","id":2,"result":{"kind":"package","package":"@failte/ds-vue","subpath":"","name":"FtCard","via":["src/ui/index.ts"]}}
adapter: {"type":"scanned","id":3,"instances":[{"component":"FtCard","entry":"vue","adapter":"vue","platform":"vue","source":"ds","file":"src/App.vue","line":6,"column":3,"syntax":"template","props":{"title":"Plans"},"alias":"FailteCard","via":["src/ui/index.ts"],"case":"pascal"}],"diagnostics":[]}
core:    {"type":"scanFile","id":4,"file":{"path":"src/ui/index.ts","absolutePath":"/repo/src/ui/index.ts"}}
adapter: {"type":"scanned","id":4,"instances":[],"diagnostics":[]}
core:    {"type":"done"}
```

## Troubleshooting

**`The <adapter> adapter was written for contract 2.1.0, and this version of the scanner implements contract 1.10.0. Their major versions differ, ...`** The adapter and the core disagree on what an event is. Use a version of the adapter written for the core's major version, or upgrade Hydrometer when the adapter is newer. Nothing was scanned.

**`The <adapter> adapter's contract version, "...", isn't a version like 1.10.0, so it can't be checked.`** The adapter's `contractVersion` must be a full semver version, `MAJOR.MINOR.PATCH`, without a leading `v`.

**`The <adapter> adapter sent an invalid hello, so it can't be run: must have extensions.`** The adapter's first message is missing a field, or has one of the wrong type; the text after the colon says which. See [the protocol](contract.md#the-out-of-process-protocol) for what `hello` holds. Nothing was scanned.

**`Warning: The <adapter> adapter was written for contract 1.x.0, newer than this version of the scanner's ...`** The scan ran. The adapter may report fields this core doesn't check, which are kept in `instances.jsonl`, so those lines may not match this version's `instance.json` schema. Upgrade Hydrometer to check them.

**`<file>: the <adapter> adapter sent an invalid instance, which isn't counted: ...`** The adapter reported a use of a component that doesn't match [the instance schema](contract.md#instance); the text after the colon says which field. The rest of the file was counted. For an adapter you maintain, check the event against the schema; see [the contract's troubleshooting](contract.md#troubleshooting).

**`The <adapter> adapter exited with code 3 before it finished. Its stderr: ...`** The adapter's process crashed. Its stderr, after the message, says why. The repo is marked failed.

**`The <adapter> adapter didn't answer scanFile for <file> within 60 seconds.`** The adapter hung, or took too long on one file. The repo is marked failed. Try the file on its own with the adapter's own tools.

**`The <adapter> adapter wrote a line that isn't JSON to stdout: ... Only protocol messages may go to stdout; logs belong on stderr.`** The adapter printed a log line to stdout, where the core reads messages. Send logs to stderr.

**`The <adapter> adapter failed on <file>: ...`** The adapter answered a call with an `error` message. Its message follows.

**`Couldn't start the <adapter> adapter: <program> wasn't found.`** The adapter's program isn't installed or isn't on `PATH`.

**`The core closed stdin without sending done.`** From `adapter-host`: whatever was sending it messages stopped before `done`. When you drive it by hand, end with `{"type":"done"}`.

**`There's no built-in adapter named <name>.`** `adapter-host` serves only the built-in adapters: `react`, `react-native`, `vue`, `angular` and `web-components`.
