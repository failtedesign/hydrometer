/**
 * Reads the declarations in a stylesheet: CSS, SCSS or Less, a whole file or a block inside
 * another file. It reads only what token coverage needs: each declaration's property, its value and
 * where the value is, and variables as they're set. Comments, strings and selectors are skipped, and
 * a problem, such as a comment that's never closed, is reported with where it is, without stopping.
 */

export type StyleSyntax = 'css' | 'scss' | 'less';

export interface Declaration {
  /** The property as written, lowercased for properties: `color`, `--card-bg`, `$brand`, `@brand`. */
  property: string;
  /** A property, a custom property, or a Sass or Less variable. */
  kind: 'property' | 'custom' | 'sass' | 'less';
  /** The value, without `!important`, `!default` or `!global`. */
  value: string;
  /** Where the value starts, as an offset into the text. */
  offset: number;
  /** Set inside `@font-face`, where a font family names a font rather than using one. */
  inFontFace?: true;
}

export interface StylesheetProblem {
  offset: number;
  message: string;
}

export interface ParsedStylesheet {
  declarations: Declaration[];
  problems: StylesheetProblem[];
}

export function parseStylesheet(text: string, syntax: StyleSyntax): ParsedStylesheet {
  const declarations: Declaration[] = [];
  const problems: StylesheetProblem[] = [];
  /** The headers of the blocks we're in: `a:hover`, `@media (min-width: 600px)`. */
  const blocks: string[] = [];
  const lineComments = syntax !== 'css';
  let i = 0;

  /** Skips whitespace and comments. */
  const skipSpace = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i]!)) i++;
      if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        if (end < 0) {
          problems.push({ offset: i, message: 'A comment is never closed.' });
          i = text.length;
          return;
        }
        i = end + 2;
      } else if (lineComments && text.startsWith('//', i)) {
        const end = text.indexOf('\n', i);
        i = end < 0 ? text.length : end + 1;
      } else return;
    }
  };

  while (i < text.length) {
    skipSpace();
    if (i >= text.length) break;
    if (text[i] === '}') {
      if (blocks.length === 0) problems.push({ offset: i, message: 'A "}" closes a block that was never opened.' });
      blocks.pop();
      i++;
      continue;
    }
    // A statement runs to the first ";", "{" or "}" outside strings, brackets, comments and interpolation.
    const start = i;
    let depth = 0;
    let end: ';' | '{' | '}' | undefined;
    while (i < text.length) {
      const c = text[i]!;
      if (c === '"' || c === "'") {
        const close = closeQuote(text, i);
        if (close < 0) {
          problems.push({ offset: i, message: 'A string is never closed.' });
          i = text.length;
          break;
        }
        i = close + 1;
        continue;
      }
      if (text.startsWith('/*', i)) {
        const close = text.indexOf('*/', i + 2);
        i = close < 0 ? text.length : close + 2;
        continue;
      }
      // A `//` inside brackets is part of the value, as in url(https://...).
      if (lineComments && depth === 0 && text.startsWith('//', i)) {
        const close = text.indexOf('\n', i);
        i = close < 0 ? text.length : close;
        continue;
      }
      // Interpolation: #{...} in Sass, @{...} in Less. Its braces don't open a block.
      if ((c === '#' || c === '@') && text[i + 1] === '{') {
        const close = matching(text, i + 1);
        i = close < 0 ? text.length : close + 1;
        continue;
      }
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
      else if (depth === 0 && (c === ';' || c === '{' || c === '}')) {
        end = c;
        break;
      }
      i++;
    }
    const statement = text.slice(start, i);
    if (end === '{') {
      blocks.push(statement.trim());
      i++;
      continue;
    }
    const found = declaration(statement, start, syntax, blocks);
    if (found) declarations.push(found);
    if (end === ';') i++;
    // A "}" ends the block; the loop's next turn closes it.
  }
  if (blocks.length > 0) problems.push({ offset: text.length, message: `${blocks.length === 1 ? 'A block is' : `${blocks.length} blocks are`} never closed.` });
  return { declarations, problems };
}

/** A declaration, `property: value`, or undefined when the statement isn't one, such as `@import "a";`. */
function declaration(statement: string, start: number, syntax: StyleSyntax, blocks: string[]): Declaration | undefined {
  const m = /^(\s*)(--[\w-]+|\$[\w-]+|@[\w-]+|-?[a-zA-Z][\w-]*)\s*:/.exec(statement);
  if (!m) return undefined;
  const name = m[2]!;
  let kind: Declaration['kind'] = 'property';
  if (name.startsWith('--')) kind = 'custom';
  else if (name.startsWith('$')) {
    if (syntax !== 'scss') return undefined;
    kind = 'sass';
  } else if (name.startsWith('@')) {
    // In Less, `@name: value` sets a variable. Anywhere else, `@` starts an at-rule.
    if (syntax !== 'less') return undefined;
    kind = 'less';
  }
  let valueStart = m[0].length;
  while (valueStart < statement.length && /\s/.test(statement[valueStart]!)) valueStart++;
  let value = statement.slice(valueStart).replace(/\s*!\s*(important|default|global)\b/gi, '').trimEnd();
  if (kind === 'property' && value === '') return undefined;
  // An empty Sass or CSS variable is allowed, but has nothing to count.
  value = value.replace(/\s+$/, '');
  return {
    property: kind === 'property' ? name.toLowerCase() : name,
    kind,
    value,
    offset: start + valueStart,
    ...(blocks.some((b) => /^@font-face\b/i.test(b)) ? { inFontFace: true as const } : {}),
  };
}

/** The offset of the quote that closes the string starting at `open`, or -1. */
export function closeQuote(text: string, open: number): number {
  const quote = text[open];
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === quote) return i;
    else if (text[i] === '\n') return -1;
  }
  return -1;
}

/** The offset of the `}` that closes the `{` at `open`, or -1. */
function matching(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return -1;
}
