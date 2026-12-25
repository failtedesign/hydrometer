# How Hydrometer reads HTML files and Lit templates

Hydrometer reads HTML files and Lit `html` templates with the HTML parser from Angular's compiler, `@angular/compiler` 22.3.3. That parser is already bundled inside the CLI for Angular templates (see [How Hydrometer reads Angular templates](angular-parsing.md)), but here it reads plain HTML, not Angular syntax. The JavaScript or TypeScript around a Lit template is read with the parser that reads every other script file; see [How Hydrometer reads JavaScript and TypeScript](parsing.md).

Nothing is installed alongside it: the CLI still has no runtime dependencies. Angular's license ships next to the parser in `vendor/angular-compiler/LICENSE.txt`.

This page is for consultants reading scan results from web component apps and for engineers wondering why a page or template was read the way it was. It covers:

- [Before you start](#before-you-start)
- [What is read](#what-is-read)
- [Tag names](#tag-names)
- [Lit expressions](#lit-expressions)
- [Attributes](#attributes)
- [Positions](#positions)
- [Files with syntax errors](#files-with-syntax-errors)
- [Files that can't be read](#files-that-cant-be-read)
- [Known limits](#known-limits)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

> **Status:** this is the parser the Web Components adapter uses. For what a scan counts in HTML files and Lit templates, see [Count web components](web-components.md).

## Before you start

- **Code is read, never run.** Pages aren't loaded in a browser, and Lit templates aren't rendered. The repo doesn't need to build.
- **Nothing to configure.** There are no parser options. Which files are read is set by each entry's `paths` and by `scan.ignore`; see [Files left out](scan.md#files-left-out).
- **HTML, not Angular.** Angular's parser can read Angular syntax, but it's turned off here. So `@`, `{`, `}`, `{{ }}` and `@let` in text are plain text, and an email address or a `{` in a paragraph is never an error.

## What is read

**HTML files.** A `.html` file is parsed as a whole. Elements are found wherever they are, including inside `<template>`, whose content a browser keeps for later.

What isn't found:

- elements in HTML comments, `<!-- <failte-card> -->`;
- text inside `<script>`, `<style>`, `<textarea>` and `<title>`, which isn't markup, so `<script>x("<failte-card>")</script>` has no `failte-card`;
- Lit templates inside an inline `<script>`; see [Known limits](#known-limits).

**Lit templates.** In any JavaScript or TypeScript file, a tagged template is read when its tag is Lit's `html`. That means `html` is imported from `lit`, `lit-html` or `lit-element`, or from one of their subpaths, such as `lit/static-html.js`. Any of these forms works:

```ts
import { html } from 'lit';
html`<failte-card></failte-card>`;

import { html as h } from 'lit-html';
h`<failte-card></failte-card>`;

import * as lit from 'lit';
lit.html`<failte-card></failte-card>`;
```

Other tagged templates aren't read:

- `svg` templates, because custom elements can't be inside SVG;
- an `html` declared in the file, or imported from another package, such as `common-tags`.

**Nested templates.** A template inside another template's expression, such as `` ${items.map((i) => html`<li>${i}</li>`)} ``, is parsed on its own, with its own elements at their own positions. Each template is found once, so its elements are never counted twice.

## Tag names

HTML ignores case in tag names, and so does Hydrometer:
- `<Failte-Card>` is reported as `failte-card`;
- `<TABLE>…</table>` is one element and not an error.

Only tag names change. Attribute names and values keep the case they're written in.

**A self-closing custom element is kept as written.** In `<failte-icon /><failte-card></failte-card>`, Hydrometer reads `failte-icon` as closed and `failte-card` as the next element beside it. A browser ignores the `/` on anything but a void element such as `<img>`, so it puts `failte-card` and everything after it inside `failte-icon`. Hydrometer reads what the author meant, not what the browser builds, and doesn't report the `/` as an error. This only changes which element is inside which, not the counts.

## Lit expressions

Each `${…}` in a template is hidden from the HTML parser before parsing. It's replaced with filler of exactly the same length, line breaks included. So:

- an expression never breaks parsing, even one containing `<`, `>` or quotes, such as `` ${t("a > b")} ``;
- an expression that spans several lines doesn't move the positions of the elements after it.

**A tag name built from an expression,** as in Lit's static templates, `<${tag}>…</${tag}>`, can't be known without running the code. Its element is still found, along with its attributes and the elements inside it. It's reported with its tag as written, `${tag}`, and marked as built from an expression, so the adapter can count it as unresolved.

**An expression on its own on an element,** such as a directive in `<input ${ref(field)}>`, isn't an attribute and is left out.

## Attributes

Each element keeps its attributes as written, in order. Each comes with:
- the name as written, such as `.items`;
- the name without its prefix, such as `items`;
- its value without quotes, when the value is static.

In a Lit template, the prefix gives the kind:

| Written | Kind | Name | Value |
| --- | --- | --- | --- |
| `label="Save"`, or `disabled` with no value | Attribute | `label`, `disabled` | `Save`, none |
| `label=${t}`, `label="Hi ${name}"` | Attribute, bound | `label` | none |
| `.items=${list}` | Property, bound | `items` | none |
| `?disabled=${off}` | Boolean, bound | `disabled` | none |
| `@click=${save}` | Event, bound | `click` | none |

An attribute is **bound** when its value uses an expression; a bound value isn't given, because it's only known when the code runs.

In an HTML file every attribute is a plain attribute, prefixes included: `@click="save()"` is an attribute named `@click` with the value `save()`. Character references in values are decoded, so `title="Fish &amp; chips"` gives `Fish & chips`, and in a Lit template escapes such as `\n` are read as the string they make.

## Positions

Every element and attribute is at its line and column in its file, counting from 1. For a Lit template, that's the `.js` or `.ts` file, so `instances.jsonl` and `diagnostics.jsonl` point at the line you see in your editor. Each template also has the position of its tag, the `html` before the backtick. Escape sequences in a template, such as `` \` `` or `\n`, are counted as the characters you see. Windows line ends (CRLF) count as one line break, and a byte order mark at the start of a file isn't counted.

## Files with syntax errors

**A problem never drops a file.** The parser reports it and keeps finding elements after it.

**Browsers accept any HTML, so broken markup in an HTML file or a Lit template is a markup problem, not a syntax error.** It's reported because the tags near it are likely not what was meant, with its own warning ending `This isn't a syntax error, but instances in this file may be misread.` Only a Lit file's JavaScript can have syntax errors, which TypeScript's parser reports; a file with both gets both warnings.

What is reported as a markup problem:

- **A tag missing its `>`,** such as `<div class="x"` followed by `<failte-card>`: `Opening tag "div" not terminated.` The elements after it are still found.
- **An end tag with no start tag,** such as a stray `</section>`.
- **An element left without its end tag,** such as `<failte-card>` with no `</failte-card>`: `Element "failte-card" is missing its end tag.` The end tag of its parent then has nothing to close, so it's usually reported too, as `Unexpected closing tag`.

What isn't reported, because HTML allows it:

- end tags that HTML lets you leave out: `</html>`, `</head>`, `</body>`, `</p>`, `</li>`, `</tr>`, `</td>` and the like;
- void elements such as `<input>` and `<br>`, and any self-closed element, such as `<div/>` or `<failte-icon />`;
- an unknown character reference, such as `&copyx;`, which a browser keeps as text;
- broken JavaScript inside a Lit expression's `${…}`, which is reported as a script error, not a template error.

A scan gives the file one markup warning at its earliest problem, and its instances have `"recovered": true`. It's counted under `markupProblemFiles` in `snapshot.json`, not `syntaxErrorFiles`:

```text
index.html:2:3: Opening tag "div" not terminated. (1 markup problem). This isn't a syntax error, but instances in this file may be misread.
```

For the other frameworks' syntax errors, see [Files with syntax errors](parsing.md#files-with-syntax-errors).

## Files that can't be read

The same reasons as for JavaScript files apply: `permission denied`, `not UTF-8 text`, `the file does not exist` and `it is a folder`. They apply to HTML files and to script files alike. See [Files that can't be read](parsing.md#files-that-cant-be-read).

## Known limits

- **Lit templates in inline scripts aren't read.** A `<script type="module">` in an HTML file is text, so a Lit `html` template written inside it isn't found. Move it to its own `.js` or `.ts` file to have it read.
- **Tables aren't rebuilt the way a browser rebuilds them.** A browser closes `<caption>` when `<colgroup>` opens, and moves stray text and elements out of a table. Angular's parser doesn't, so markup that leans on these rules may be reported as a markup problem. Every element is still found. Reading tables the way browsers do is planned.
- **Other template libraries aren't read.** Only Lit's `html` is. Templates from libraries such as `uhtml` or `htm`, and HTML in a plain string, aren't parsed.

## Examples

**The `web-components` sample.** `index.html` has 7 marked custom elements, such as `<failte-card heading="Spring offer">` on line 9, and they're all found at their lines with no errors. `src/promo-banner.ts` has one Lit template, at `html` on line 8, column 12. Its `failte-card`, `failte-badge` and `failte-button` are found on lines 9, 10 and 11 of the `.ts` file.

**A list rendered with a nested template.**

```ts
html`<ul>${items.map((i) => html`<li><failte-badge>${i}</failte-badge></li>`)}</ul>`;
```

This gives two templates. The first has `ul`. The second has `li` and `failte-badge`, and its `failte-badge` is at its own column on that line.

**A static tag.**

```ts
import { html, unsafeStatic } from 'lit/static-html.js';
html`<${tag} heading="x"><failte-button></failte-button></${tag}>`;
```

This gives an element whose tag is `${tag}`, marked as built from an expression, with the attribute `heading` and `failte-button` inside it.

## Troubleshooting

**A Lit template's elements are missing.** Check that `html` is imported from `lit`, `lit-html` or `lit-element`, not declared in the file or re-exported from a local helper module. A local `export { html } from 'lit'` imported as `import { html } from './lit'` isn't followed.

**An HTML file has a markup problem a browser doesn't mind.** Browsers fix a lot of broken HTML silently, which is why it isn't counted as a syntax error. Check the line and column in the warning. A common cause is an element closed by the wrong end tag, which a browser repairs. Every element is still found, so the counts are complete.

**A tag shows up as `${tag}`.** Its name is built from an expression, as with Lit's `unsafeStatic`, so it can't be known without running the code.
