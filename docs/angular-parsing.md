# How Hydrometer reads Angular templates

Hydrometer reads Angular templates with the HTML parser from Angular's own compiler, `@angular/compiler` 22.3.3, bundled inside the CLI. It reads templates in their own files (`templateUrl`) and inline templates (`template`) in a component's `.ts` file. The TypeScript around them is read with the parser that reads every other JavaScript and TypeScript file; see [How Hydrometer reads JavaScript and TypeScript](parsing.md).

Nothing is installed alongside it: the CLI still has no runtime dependencies. Angular's license ships next to the parser in `vendor/angular-compiler/LICENSE.txt`.

This page is for consultants reading scan results from Angular repos and for engineers wondering why a template was read the way it was. It covers:

- [Before you start](#before-you-start)
- [What is read](#what-is-read)
- [Attributes](#attributes)
- [Positions](#positions)
- [Files with syntax errors](#files-with-syntax-errors)
- [Templates that aren't read](#templates-that-arent-read)
- [Files that can't be read](#files-that-cant-be-read)
- [Known limits](#known-limits)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

> **Status:** this is the parser the Angular adapter uses. For what a scan counts in Angular templates, see [Count Angular components](angular.md).

## Before you start

- **Code is read, never run.** Templates aren't compiled and nothing is type-checked. The repo doesn't need to build, and its own Angular version doesn't matter, except that template syntax newer than the bundled parser is reported as an error; see [Files with syntax errors](#files-with-syntax-errors).
- **Nothing to configure.** There are no parser options. Which files are read is set by each entry's `paths` and by `scan.ignore`; see [Files left out](scan.md#files-left-out).
- **Why the HTML parser, not the full template parser.** Angular's full template parser returns nothing at all for a template with an HTML error, such as a tag missing its `>`. Its HTML parser, which the full parser is built on, keeps going and finds every element it can. It also gives each element once: the full parser gives `<ftng-card *ngIf="x">` twice.

## What is read

**Component files.** In a `.ts` file, each class decorated with `@Component({...})`, where `Component` is imported from `@angular/core`, gives:

| Option | What is read |
| --- | --- |
| `selector` | Its value, when it's a plain string. |
| `template` | The inline template, parsed in place. |
| `templateUrl` | The path as written, and the file it leads to, beside the `.ts` file. That file is parsed on its own. |

Other decorators, such as `@Directive` or `@Component` from another package, aren't read.

**Template files.** An `.html` template, such as `app.component.html`, is parsed as a whole.

**Elements are found wherever they are in a template:**

- inside control flow blocks: `@if`, `@else if`, `@else`, `@for`, `@empty`, `@switch`, `@case`, `@default`, `@defer`, `@placeholder`, `@loading` and `@error`;
- on and inside structural directives, such as `<ftng-card *ngIf="show">`;
- inside `<ng-template>` and `<ng-container>`;
- inside ICU messages, such as `{count, plural, =0 {<ftng-icon />}}`.

Each element is found once. Elements in HTML comments, `<!-- <ftng-card /> -->`, aren't found.

## Attributes

Each element keeps its attributes as written, in order, with the name as written (`[title]`), the name without its brackets or prefix (`title`), and the value without its quotes. Values are kept as text: expressions aren't evaluated.

| Written | Kind | Name |
| --- | --- | --- |
| `title="Accounts"`, or `disabled` with no value | Static | `title`, `disabled` |
| `[title]="t"`, `bind-title="t"` | Property | `title` |
| `[attr.aria-label]`, `[class.active]`, `[style.width]` | Property | `attr.aria-label`, `class.active`, `style.width` |
| `(click)="save()"`, `on-click="save()"` | Event | `click` |
| `[(ngModel)]="name"`, `bindon-ngModel="name"` | Two-way | `ngModel` |
| `*ngIf="show"`, `*ngFor="let a of b"` | Structural | `ngIf`, `ngFor` |
| `#card`, `ref-card` | Reference | `card` |
| `let-item` on `<ng-template>` | Variable | `item` |
| `@fade`, `[@fade]="state"` | Animation | `fade` |

## Positions

Every element and attribute is at its line and column in its file, counting from 1. For an inline template, that's the `.ts` file, so `instances.jsonl` and `diagnostics.jsonl` point at the line you see in your editor. Escape sequences in the string, such as `\n` or `\'`, are counted as the characters you see. Windows line ends (CRLF) count as one line break, and a byte order mark at the start of a file isn't counted.

## Files with syntax errors

**A syntax error never drops a template.** The parser reports the error and keeps finding elements after it. Errors in a component file's TypeScript and in its inline templates are reported together, in file order. The file gets one warning at its earliest error, and its instances have `"recovered": true`; see [Files with syntax errors](parsing.md#files-with-syntax-errors) for the warning and the terminal summary.

What is reported:

- **A tag missing its `>`,** such as `<div class="x"` followed by `<ftng-card />`: `Opening tag "div" not terminated.` The elements after it are still found.
- **An end tag with no start tag,** such as a stray `</section>`.
- **A broken block,** such as `@if (a {` with a missing `)`. See [Known limits](#known-limits).

Every syntax error Hydrometer reports in a template is one Angular's own parser, `@angular/compiler` 22.3.3, reports. Template syntax added to Angular after it, such as a new block, is reported as an error, though the repo's own Angular builds it; its instances are still counted, marked `recovered`. See [Real errors, and newer syntax](parsing.md#real-errors-and-newer-syntax).

**An element left without its end tag is a markup problem, not a syntax error.** Angular accepts `<ftng-card>` with no `</ftng-card>` and closes it at its parent's end, so the elements after it become its children, which is likely not what was meant. Hydrometer reports it with its own warning:

```text
src/a.component.ts:6:5: Element "ftng-card" is missing its end tag. (1 markup problem). This isn't a syntax error, but instances in this file may be misread.
```

Elements HTML closes by itself aren't reported: void elements such as `<input>` and `<br>`, self-closed elements such as `<ftng-card />`, and elements such as `<p>` and `<li>` that the next one closes. The file's instances have `"recovered": true`, and it's counted under `markupProblemFiles` in `snapshot.json`, not `syntaxErrorFiles`. See [`snapshot.json`](scan.md#snapshotjson).

**Binding expressions aren't checked.** `[title]="user.name +"` has a broken expression, but the element and its attributes are still read exactly, so it isn't reported and its instance isn't marked `recovered`.

## Templates that aren't read

A `template` or `templateUrl` that isn't a plain string, such as `template: header + body` or a template literal with `${...}`, can't be read without running the code. Its elements aren't counted, and the file gets one warning, at the decorator:

```json
{"level":"warning","message":"apps/web/src/app/page.component.ts:5:1: the template of app-page isn't a plain string, so its tags aren't counted.","file":"apps/web/src/app/page.component.ts","line":5,"column":1}
```

The component is named by its selector, or by its class when it has no plain-string selector. The warning doesn't change the exit code.

## Files that can't be read

The same reasons as for JavaScript files apply: `permission denied`, `not UTF-8 text`, `the file does not exist` and `it is a folder`. They apply to component files and to template files, including a `templateUrl` that leads to a file that isn't there. The file is skipped with one warning; see [Files that can't be read](parsing.md#files-that-cant-be-read).

## Known limits

- **A broken block loses the elements after it.** In `@if (user.isAdmin {`, with a missing `)`, the parser can't tell where the block ends, so the elements after it in the same template aren't found. The file still gets its syntax-error warning. The template wouldn't build either, so this is rare in committed code.
- **A lone `}` in an app older than Angular 17 is reported as a syntax error.** Angular 17 made `{`, `}` and `@` special in templates, and templates are always read the new way. In an older app, text such as `<p>Press } to go on</p>` gets a syntax-error warning and its file's instances are marked `recovered`, although every element is still found. A plain `@`, as in an email address, is read fine.

## Examples

**The `web-angular` sample.** `app.component.ts` has `templateUrl: './app.component.html'`, which leads to `src/app/app.component.html` beside it. Its 8 marked component elements are found at their lines, such as `<ftng-card title="Accounts">` on line 2. `summary/summary.component.ts` has an inline template, and its `<ftng-alert kind="warning">` is found on line 11 of the `.ts` file, column 7.

**A component with control flow.** A template with `@if (user) { <ftng-avatar /> } @else { <ftng-button>Sign in</ftng-button> }` gives both `ftng-avatar` and `ftng-button`, because both can render.

**A template left half edited.** `<ftng-card title="Plan">` has no end tag. The file gets `Element "ftng-card" is missing its end tag.` at the card's line, and the card and every element after it are found and marked `recovered`.

## Troubleshooting

**A component's elements are missing.** Check `diagnostics.jsonl` for the component's file. A warning that its template isn't a plain string means it's built in code; a syntax-error warning near a `@` block may mean a broken block. Also check that `Component` is imported from `@angular/core`.

**An external template isn't read.** Check that `templateUrl` is a plain string and that the file it names is beside the component, as written. A `templateUrl` that leads to a missing file gives `the file does not exist`.

**An older Angular app has many syntax errors.** Look at the first few warnings. If they point at `}` or `{` in text, the app predates Angular 17; every element is still found, and the counts are complete.
