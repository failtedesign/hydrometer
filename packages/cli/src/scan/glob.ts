/**
 * Glob patterns for `paths`, matched against a file's whole path from the repo root, with
 * forward slashes. Supports `**` (any number of folders), `*` and `?` (within one folder),
 * `{a,b}` alternatives and `[abc]` character classes. A pattern ending in `/` matches
 * everything under that folder.
 */
export function globToRegExp(pattern: string): RegExp {
  let source = pattern.replace(/^\.\//, '');
  if (source.endsWith('/')) source += '**';
  return new RegExp(`^${translate(source)}$`);
}

/** True when the path matches any of the patterns. */
export function matchesAny(path: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(path));
}

function translate(glob: string): string {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!;
    if (char === '*') {
      if (glob[i + 1] === '*') {
        const atStart = i === 0 || glob[i - 1] === '/';
        const atEnd = i + 2 === glob.length;
        if (atStart && glob[i + 2] === '/') {
          out += '(?:.*/)?'; // "**/" : zero or more folders
          i += 2;
        } else if (atStart && atEnd && out.endsWith('/')) {
          out = `${out.slice(0, -1)}(?:/.*)?`; // "/**" at the end: the folder and everything under it
          i += 1;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (char === '?') {
      out += '[^/]';
    } else if (char === '{') {
      const close = findClose(glob, i);
      if (close === -1) {
        out += '\\{';
      } else {
        const options = splitTopLevel(glob.slice(i + 1, close));
        out += `(?:${options.map(translate).join('|')})`;
        i = close;
      }
    } else if (char === '[') {
      const close = glob.indexOf(']', i + 2);
      if (close === -1) {
        out += '\\[';
      } else {
        const body = glob.slice(i + 1, close).replace(/^!/, '^').replace(/\\/g, '\\\\');
        out += `[${body}]`;
        i = close;
      }
    } else {
      out += char.replace(/[.+^$()|\\\]}]/g, '\\$&');
    }
  }
  return out;
}

/** The index of the `}` matching the `{` at `open`, or -1. */
function findClose(glob: string, open: number): number {
  let depth = 0;
  for (let i = open; i < glob.length; i++) {
    if (glob[i] === '{') depth++;
    else if (glob[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Splits "a,b{c,d}" on commas outside nested braces. */
function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '{') depth++;
    else if (body[i] === '}') depth--;
    else if (body[i] === ',' && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts;
}
