import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PARSED_EXTENSIONS, parseFile, typescript, type ParsedFile, type TS } from '../src/parse/typescript.js';

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'parse-test-'));
});
afterEach(async () => {
  await chmod(tmp, 0o755);
  await rm(tmp, { recursive: true, force: true });
});

async function parse(name: string, text: string | Uint8Array): Promise<ParsedFile> {
  const path = join(tmp, name);
  await writeFile(path, text);
  return parseFile(path);
}

function tree(parsed: ParsedFile): TS.SourceFile {
  if (!('tree' in parsed)) throw new Error(`Unreadable: ${parsed.unreadable}`);
  return parsed.tree;
}

function errors(parsed: ParsedFile) {
  if (!('errors' in parsed)) throw new Error(`Unreadable: ${parsed.unreadable}`);
  return parsed.errors;
}

/** The JSX tag names in a tree, in file order. */
function tags(file: TS.SourceFile): string[] {
  const ts = typescript();
  const found: string[] = [];
  const visit = (node: TS.Node): void => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) found.push(node.tagName.getText(file));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('file types', () => {
  it('reads the extensions the story lists', () => {
    expect(PARSED_EXTENSIONS).toEqual(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
  });

  it.each(['a.js', 'a.jsx', 'a.mjs', 'a.cjs', 'a.tsx'])('reads JSX in %s', async (name) => {
    const parsed = await parse(name, `import { Button } from '@failte/ds-react';\nexport const A = () => <Button primary />;\n`);
    expect(errors(parsed)).toEqual([]);
    expect(tags(tree(parsed))).toEqual(['Button']);
  });

  it.each(['a.ts', 'a.tsx', 'a.mts', 'a.cts'])('reads TypeScript syntax in %s', async (name) => {
    const parsed = await parse(name, `interface P { size?: 'sm' | 'lg' }\nexport function f<T>(p: P, t: T): T { return t satisfies T; }\nexport enum E { A }\n`);
    expect(errors(parsed)).toEqual([]);
  });

  it.each(['a.d.ts', 'a.d.mts', 'a.d.cts'])('reads declarations in %s', async (name) => {
    const parsed = await parse(name, `export declare const Button: (props: { primary?: boolean }) => unknown;\nexport { Card } from './card';\n`);
    expect(errors(parsed)).toEqual([]);
  });

  it('treats JSX in a .ts file as a syntax error, as TypeScript does', async () => {
    const parsed = await parse('a.ts', `export const A = () => <Button />;\n`);
    expect(errors(parsed).length).toBeGreaterThan(0);
  });

  it('reads angle-bracket casts in a .ts file', async () => {
    expect(errors(await parse('a.ts', `const x = <any>y;\n`))).toEqual([]);
  });
});

describe('syntax errors', () => {
  // A design system component before the error and two after it.
  const around = (error: string) => `import { Badge, Button, Card } from '@failte/ds-react';
export function A() { return <Card title="a"><Button primary /></Card>; }
${error}
export function B() { return <Badge count={2} />; }
export function C() { return <Button size="lg">Go</Button>; }
`;
  const all = ['Card', 'Button', 'Badge', 'Button'];

  it.each([
    ['a missing }', 'a.tsx', 'export function X() { if (y) { return null; }'],
    ['a stray character', 'a.tsx', 'export const x = 1 @;'],
    ['an unclosed string', 'a.tsx', "const s = 'oops;"],
    ['leftover merge markers', 'a.tsx', '<<<<<<< HEAD\nconst v = 1;\n=======\nconst v = 2;\n>>>>>>> main'],
    ['Flow-only syntax', 'a.js', 'type P = {| a: string |};'],
    ['a Babel-plugin operator', 'a.js', 'const r = x |> f;'],
    ['a template placeholder', 'a.js', 'const cfg = {{ CONFIG }};'],
  ])('finds every component after %s', async (_, name, error) => {
    const parsed = await parse(name, around(error));
    expect(errors(parsed).length).toBeGreaterThan(0);
    expect(tags(tree(parsed))).toEqual(all);
  });

  it('finds every component after an unclosed tag', async () => {
    const parsed = await parse('a.tsx', around('export function X() { return <Card>; }'));
    expect(errors(parsed).length).toBeGreaterThan(0);
    // The unclosed <Card> is itself found, between the components before and after it.
    expect(tags(tree(parsed))).toEqual(['Card', 'Button', 'Card', 'Badge', 'Button']);
  });

  it('gives each error a message and a 1-based line and column, in file order', async () => {
    const parsed = await parse('a.tsx', `const a = 1;\nconst b = 2 @;\n`);
    // Column 13 is the @.
    expect(errors(parsed)).toEqual([
      { message: "',' expected.", line: 2, column: 13 },
      { message: 'Expression expected.', line: 2, column: 14 },
    ]);
  });

  it('sorts errors by position, though the parser reports an unclosed tag last', async () => {
    const parsed = await parse('a.tsx', `export function X() { return <Card><Button />; }\nexport function B() { return <Badge />; }\n`);
    const positions = errors(parsed).map((e) => [e.line, e.column]);
    expect(positions).toEqual([...positions].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!));
    expect(errors(parsed)[0]).toEqual({ message: "JSX element 'Card' has no corresponding closing tag.", line: 1, column: 31 });
  });

  it('reads a component after an unclosed tag as inside it', async () => {
    const ts = typescript();
    const file = tree(await parse('a.tsx', `export function X() { return <Card><Button />; }\nexport function B() { return <Badge />; }\n`));
    let parent: string | undefined;
    const visit = (node: TS.Node): void => {
      if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(file) === 'Badge' && ts.isJsxElement(node.parent)) {
        parent = node.parent.openingElement.tagName.getText(file);
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    // The parser's guess, not real nesting: Card's closing tag is missing, zero characters wide.
    expect(parent).toBe('Card');
  });

  it('reads only the first side of a merge conflict', async () => {
    const parsed = await parse('a.tsx', `<<<<<<< HEAD\nconst a = <Button />;\n=======\nconst a = <Card />;\n>>>>>>> main\nconst b = <Badge />;\n`);
    expect(tags(tree(parsed))).toEqual(['Button', 'Badge']);
    expect(errors(parsed)[0]).toMatchObject({ message: 'Merge conflict marker encountered.', line: 1, column: 1 });
  });

  it('places an unterminated string at the end of its line', async () => {
    expect(errors(await parse('a.tsx', `const a = 1;\nconst s = 'oops;\n`))).toEqual([
      { message: 'Unterminated string literal.', line: 2, column: 17 },
    ]);
  });

  it('counts a byte order mark as nothing, so columns match an editor', async () => {
    const plain = errors(await parse('a.ts', `const b = 2 @;\n`));
    const marked = errors(await parse('b.ts', `\uFEFFconst b = 2 @;\n`));
    expect(marked).toEqual(plain);
    expect(marked[0]).toMatchObject({ line: 1, column: 13 });
  });

  it('has no errors in a clean file', async () => {
    expect(errors(await parse('a.tsx', around('')))).toEqual([]);
  });
});

describe('unreadable files', () => {
  it('gives a reason for a file that is not UTF-8 text', async () => {
    // UTF-16 with a byte order mark, as some Windows editors save.
    const utf16 = Buffer.from('﻿const a = 1;\n', 'utf16le');
    expect(await parse('a.ts', utf16)).toEqual({ unreadable: 'not UTF-8 text' });
  });

  // Windows has no read permission to take away with chmod.
  it.skipIf(process.platform === 'win32')('gives a reason for a file without read permission', async () => {
    if (process.getuid?.() === 0) return; // root can read anything
    const path = join(tmp, 'secret.ts');
    await writeFile(path, 'const a = 1;\n');
    await chmod(path, 0o000);
    expect(parseFile(path)).toEqual({ unreadable: 'permission denied' });
  });

  it('gives a reason for a missing file', () => {
    expect(parseFile(join(tmp, 'gone.ts'))).toEqual({ unreadable: 'the file does not exist' });
  });

  it('gives a reason for a folder', async () => {
    await mkdir(join(tmp, 'folder.ts'));
    expect(parseFile(join(tmp, 'folder.ts'))).toEqual({ unreadable: 'it is a folder' });
  });
});
