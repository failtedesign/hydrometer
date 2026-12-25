import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { brand } from '../src/brand.js';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { parseTemplate } from '@angular/compiler';
import { parse as parseVue, NodeTypes, type ElementNode } from '@vue/compiler-dom';
import ts from 'typescript6';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runScan } from '../src/commands/scan.js';
import { checkResults, fakeIo, SAMPLES } from './helpers.js';

// The samples' syntax errors are there on purpose, to test recovery, but each must also be an error
// the framework itself rejects. This parses every sample app file with the frameworks' own parsers,
// separately from the scanner, and checks three lists are the same: the files they reject, the files
// whose markers say recovered=true, and the files the scanner reports syntax errors in.

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'syntax-errors-test-'));
});
afterEach(async () => {
  await checkResults(tmp);
  await rm(tmp, { recursive: true, force: true });
});

const SCRIPT = /\.(?:[cm]?[jt]sx?)$/;

async function appFiles(): Promise<string[]> {
  const entries = await readdir(join(SAMPLES, 'apps'), { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(SAMPLES, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort();
}

/** TypeScript's syntax errors, not its type errors. */
function scriptErrors(name: string, text: string): string[] {
  const kind = /x$/.test(name) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, kind);
  return (file as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
}

/** Angular's errors for a template, as its compiler parses it. */
function angularErrors(file: string, template: string): string[] {
  return (parseTemplate(template, file, { preserveWhitespaces: true }).errors ?? []).map((e) => e.msg);
}

/** The inline `template` strings of an Angular component file. */
function inlineTemplates(name: string, text: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'template' && ts.isStringLiteralLike(node.initializer)) {
      found.push(node.initializer.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true));
  return found;
}

/** Vue's errors for a single-file component's blocks and template, and TypeScript's for its scripts. */
function vueErrors(name: string, text: string): string[] {
  const errors: string[] = [];
  const sfc = parseVue(text, { parseMode: 'sfc', onError: (e) => errors.push(e.message) });
  for (const block of sfc.children) {
    if (block.type !== NodeTypes.ELEMENT) continue;
    const element = block as ElementNode;
    const inner = element.children.length ? text.slice(element.children[0]!.loc.start.offset, element.children.at(-1)!.loc.end.offset) : '';
    if (element.tag === 'template') parseVue(inner, { onError: (e) => errors.push(e.message) });
    if (element.tag === 'script') errors.push(...scriptErrors(`${name}.tsx`, inner));
  }
  return errors;
}

/** The errors the platform's own parser gives a sample file. Plain HTML and Lit templates have none: browsers accept any HTML. */
function frameworkErrors(file: string, text: string): string[] {
  const angular = file.startsWith('apps/web-angular/');
  if (file.endsWith('.vue')) return vueErrors(file, text);
  if (file.endsWith('.html')) return angular ? angularErrors(file, text) : [];
  if (SCRIPT.test(file)) {
    const errors = scriptErrors(file, text);
    if (angular) for (const template of inlineTemplates(file, text)) errors.push(...angularErrors(file, template));
    return errors;
  }
  return [];
}

describe('sample syntax errors', () => {
  it(`are real errors, marked recovered, and the only ones ${brand.name} reports`, async () => {
    const rejected: string[] = [];
    const marked: string[] = [];
    for (const file of await appFiles()) {
      const text = await readFile(join(SAMPLES, file), 'utf8');
      if (frameworkErrors(file, text).length > 0) rejected.push(file);
      if (/expect:[^\n]*\brecovered=true\b/.test(text)) marked.push(file);
    }

    const out = join(tmp, 'out');
    expect(await runScan([SAMPLES, '--out', out], fakeIo())).toBe(0);
    const diagnostics = (await readFile(join(out, 'samples', 'diagnostics.jsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { message: string; file?: string });
    const reported = [...new Set(diagnostics.filter((d) => d.message.endsWith('may be incomplete.')).map((d) => d.file!))].sort();

    expect(rejected).toEqual([
      'apps/web-angular/src/app/promo/promo.component.html',
      'apps/web-react/src/pages/Promo.tsx',
      'apps/web-vue/src/components/PromoCard.vue',
    ]);
    expect(marked).toEqual(rejected);
    expect(reported).toEqual(rejected);
    // Markup the frameworks accept is reported apart, and the samples have none.
    expect(diagnostics.filter((d) => d.message.endsWith('may be misread.'))).toEqual([]);
  });
});
