/**
 * A strict JSON parser that remembers where each key and value is, so config messages can give a
 * line and column, and `config --fix` can replace a key without touching the rest of the file.
 * It accepts exactly what JSON.parse accepts, plus a leading byte order mark.
 */

/** A place in the text. Line and column count from 1; offset counts UTF-16 units from 0. */
export interface Position {
  offset: number;
  line: number;
  column: number;
}

/** Where a value is, and for an object member, where its key is, including the quotes. */
export interface Location {
  key?: Position & { length: number };
  value: Position;
}

export interface JsonSource {
  value: unknown;
  /** The location of the value at `path`: object keys, and array indexes as strings. */
  locate(path: readonly string[]): Location | undefined;
}

export class JsonSyntaxError extends Error {
  override name = 'JsonSyntaxError';
  constructor(
    message: string,
    readonly position: Position,
  ) {
    super(message);
  }
}

export function parseJson(text: string): JsonSource {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const lineStarts = [start];
  for (let i = start; i < text.length; i++) if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const locations = new Map<string, Location>();

  const positionAt = (offset: number): Position => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    return { offset, line: low + 1, column: offset - lineStarts[low]! + 1 };
  };

  let pos = start;
  const fail = (message: string, at = pos): never => {
    throw new JsonSyntaxError(message, positionAt(at));
  };
  const describe = (at: number): string => {
    if (at >= text.length) return 'the end of the file';
    const char = text[at]!;
    return char === '"' ? `'"'` : `"${char}"`;
  };

  const skipSpace = () => {
    for (;;) {
      const char = text[pos];
      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') pos++;
      else if (char === '/' && (text[pos + 1] === '/' || text[pos + 1] === '*')) fail('Comments are not allowed in JSON.');
      else return;
    }
  };

  const parseValue = (path: string[], key?: Position & { length: number }): unknown => {
    skipSpace();
    const location: Location = { value: positionAt(pos) };
    if (key) location.key = key;
    locations.set(JSON.stringify(path), location);
    const char = text[pos];
    if (char === '{') return parseObject(path);
    if (char === '[') return parseArray(path);
    if (char === '"') return parseString();
    if (char === '-' || (char !== undefined && char >= '0' && char <= '9')) return parseNumber();
    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(word, pos)) {
        pos += word.length;
        return value;
      }
    }
    if (char === "'") return fail('Strings need double quotes, not single quotes.');
    return fail(`Expected a value, but found ${describe(pos)}.`);
  };

  const parseObject = (path: string[]): Record<string, unknown> => {
    const object: Record<string, unknown> = {};
    pos++;
    skipSpace();
    if (text[pos] === '}') {
      pos++;
      return object;
    }
    for (;;) {
      skipSpace();
      if (text[pos] !== '"') {
        if (text[pos] === '}') fail('Remove the comma before "}": JSON does not allow a trailing comma.', pos);
        fail(`Expected a key in double quotes, but found ${describe(pos)}.`);
      }
      const keyStart = positionAt(pos);
      const name = parseString();
      const keyAt = { ...keyStart, length: pos - keyStart.offset };
      skipSpace();
      if (text[pos] !== ':') fail(`Expected ":" after the key "${name}", but found ${describe(pos)}.`);
      pos++;
      // defineProperty, so a "__proto__" key is an ordinary key, as with JSON.parse.
      Object.defineProperty(object, name, {
        value: parseValue([...path, name], keyAt),
        enumerable: true,
        writable: true,
        configurable: true,
      });
      skipSpace();
      if (text[pos] === ',') {
        pos++;
        continue;
      }
      if (text[pos] === '}') {
        pos++;
        return object;
      }
      fail(`Expected "," or "}" after the value of "${name}", but found ${describe(pos)}.`);
    }
  };

  const parseArray = (path: string[]): unknown[] => {
    const array: unknown[] = [];
    pos++;
    skipSpace();
    if (text[pos] === ']') {
      pos++;
      return array;
    }
    for (;;) {
      skipSpace();
      if (text[pos] === ']') fail('Remove the comma before "]": JSON does not allow a trailing comma.');
      array.push(parseValue([...path, String(array.length)]));
      skipSpace();
      if (text[pos] === ',') {
        pos++;
        continue;
      }
      if (text[pos] === ']') {
        pos++;
        return array;
      }
      fail(`Expected "," or "]" in the list, but found ${describe(pos)}.`);
    }
  };

  const parseString = (): string => {
    const begin = pos;
    pos++;
    let result = '';
    for (;;) {
      if (pos >= text.length) fail('This string has no closing quote.', begin);
      const code = text.charCodeAt(pos);
      if (code === 0x22) {
        pos++;
        return result;
      }
      if (code < 0x20) fail(code === 10 ? 'This string has no closing quote.' : 'Strings cannot contain control characters.', code === 10 ? begin : pos);
      if (code !== 0x5c) {
        result += text[pos++];
        continue;
      }
      const escape = text[pos + 1];
      const simple: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      if (escape !== undefined && escape in simple) {
        result += simple[escape];
        pos += 2;
      } else if (escape === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(pos + 2, pos + 6))) {
        result += String.fromCharCode(parseInt(text.slice(pos + 2, pos + 6), 16));
        pos += 6;
      } else {
        fail(`"\\${escape ?? ''}" is not a valid escape.`);
      }
    }
  };

  const parseNumber = (): number => {
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(pos));
    if (!match) return fail('This is not a valid number.');
    pos += match[0].length;
    return Number(match[0]);
  };

  const value = parseValue([]);
  skipSpace();
  if (pos < text.length) fail(`Expected the end of the file after the value, but found ${describe(pos)}.`);
  return { value, locate: (path) => locations.get(JSON.stringify(path)) };
}
