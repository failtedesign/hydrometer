import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type TS from 'typescript6';

export type { TS };

// vendor/ sits next to src/ and dist/, so the same relative path works in both.
const VENDORED = fileURLToPath(new URL('../../vendor/typescript.cjs', import.meta.url));

/** The extensions the shared parser reads. Declaration files (`.d.ts`, `.d.mts`, `.d.cts`) end in these too. */
export const PARSED_EXTENSIONS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'] as const;

let loaded: typeof TS | undefined;

/**
 * The TypeScript 6 parser bundled with the CLI. Loaded on first use: it is a large file, and
 * commands that never parse code shouldn't pay for it.
 */
export function typescript(): typeof TS {
  if (!loaded) {
    if (!existsSync(VENDORED)) {
      throw new Error(`The bundled TypeScript parser is missing: ${VENDORED}. Run npm run build.`);
    }
    loaded = createRequire(import.meta.url)(VENDORED) as typeof TS;
  }
  return loaded;
}

/** A syntax error the parser recovered from, at a 1-based line and column. */
export interface ParseError {
  message: string;
  line: number;
  column: number;
  /**
   * Set when this isn't a syntax error the framework rejects, but markup the scanner flags itself
   * because the tags near it may be misread, such as an element without its end tag.
   */
  markup?: true;
}

/**
 * A parsed file: its tree and the syntax errors in it. The parser recovers from syntax errors,
 * so a file with errors still has a tree, and what follows an error is usually read correctly.
 * A file that can't be read has the reason instead.
 */
export type ParsedFile = { tree: TS.SourceFile; errors: ParseError[] } | { unreadable: string };

/** Reads and parses a JavaScript or TypeScript file. Never throws for the file's content or access. */
export function parseFile(path: string): ParsedFile {
  const text = readText(path);
  if (typeof text !== 'string') return text;
  const tree = parseSource(path, text);
  return { tree, errors: syntaxErrors(tree) };
}

/** A source file's text, decoded as UTF-8 without a byte order mark, or why it can't be read. */
export function readText(path: string): string | { unreadable: string } {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    return { unreadable: readFailure(error) };
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { unreadable: 'not UTF-8 text' };
  }
}

/** Parses JavaScript or TypeScript text, with parent links set. The kind of file comes from the path's extension. */
export function parseSource(path: string, text: string): TS.SourceFile {
  const ts = typescript();
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, scriptKind(ts, path));
}

/** The syntax errors the parser recovered from in a tree, in file order. */
export function syntaxErrors(tree: TS.SourceFile): ParseError[] {
  const ts = typescript();
  // The parser keeps its syntax errors on the tree. The property isn't in the public typings, but it
  // is what a program's getSyntacticDiagnostics returns, without building a program for each file.
  // The tests catch it if a parser upgrade moves it.
  const diagnostics = (tree as unknown as { parseDiagnostics?: readonly TS.DiagnosticWithLocation[] }).parseDiagnostics ?? [];
  // The parser reports some errors when it gives up on a construct, after errors further on,
  // such as an unclosed tag reported at its end: sort them so the first error is the earliest.
  return [...diagnostics].sort((a, b) => a.start - b.start).map((d) => {
    const { line, character } = tree.getLineAndCharacterOfPosition(d.start);
    return { message: ts.flattenDiagnosticMessageText(d.messageText, ' '), line: line + 1, column: character + 1 };
  });
}

function scriptKind(ts: typeof TS, path: string): TS.ScriptKind {
  if (/\.tsx$/.test(path)) return ts.ScriptKind.TSX;
  if (/\.jsx$/.test(path)) return ts.ScriptKind.JSX;
  // The parser reads JSX in every JavaScript file, as bundlers do. In TypeScript only .tsx allows it.
  if (/\.(m|c)?js$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function readFailure(error: unknown): string {
  switch ((error as NodeJS.ErrnoException).code) {
    case 'EACCES':
    case 'EPERM':
      return 'permission denied';
    case 'ENOENT':
      return 'the file does not exist';
    case 'EISDIR':
      return 'it is a folder';
    default:
      return error instanceof Error ? error.message : String(error);
  }
}
