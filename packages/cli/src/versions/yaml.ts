/**
 * Just enough YAML for pnpm-lock.yaml: nested block mappings of scalars, plain or quoted. Sequences
 * and flow collections are kept as their text, which is enough, since only mappings and versions are
 * read from the lockfile.
 */
export type YamlValue = string | { [key: string]: YamlValue };

export function parseYaml(text: string): { [key: string]: YamlValue } {
  const root: { [key: string]: YamlValue } = {};
  // Each open mapping, with the indentation of its keys.
  const stack: { indent: number; map: { [key: string]: YamlValue } }[] = [{ indent: -1, map: root }];
  let pending: { indent: number; parent: { [key: string]: YamlValue }; key: string } | undefined;

  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(raw) || /^(---|\.\.\.)\s*$/.test(raw)) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (line.startsWith('- ') || line === '-') continue;

    if (pending) {
      // The key before this line had no value: it opens a mapping if this line is indented further.
      if (indent > pending.indent) {
        const map: { [key: string]: YamlValue } = {};
        pending.parent[pending.key] = map;
        stack.push({ indent, map });
      } else {
        pending.parent[pending.key] = '';
      }
      pending = undefined;
    }
    while (stack.length > 1 && indent < stack[stack.length - 1]!.indent) stack.pop();
    const parent = stack[stack.length - 1]!.map;

    const split = splitKey(line);
    if (!split) continue;
    const [key, value] = split;
    if (value === '') pending = { indent, parent, key };
    else parent[key] = scalar(value);
  }
  if (pending) pending.parent[pending.key] = '';
  return root;
}

/** `key: value`, with the key plain or quoted. Undefined for a line that isn't a mapping entry. */
function splitKey(line: string): [string, string] | undefined {
  let key: string;
  let rest: string;
  if (line.startsWith("'") || line.startsWith('"')) {
    const quote = line[0]!;
    let end = 1;
    while (end < line.length) {
      if (line[end] === quote) {
        if (quote === "'" && line[end + 1] === "'") {
          end += 2;
          continue;
        }
        break;
      }
      if (quote === '"' && line[end] === '\\') end++;
      end++;
    }
    key = scalar(line.slice(0, end + 1));
    rest = line.slice(end + 1);
    if (!rest.startsWith(':')) return undefined;
    rest = rest.slice(1);
  } else {
    const at = line.search(/:(\s|$)/);
    if (at === -1) return undefined;
    key = line.slice(0, at);
    rest = line.slice(at + 1);
  }
  return [key, stripComment(rest.trim())];
}

function stripComment(value: string): string {
  if (value.startsWith("'") || value.startsWith('"')) {
    // The quoted scalar, without what follows its closing quote, such as a comment.
    const quote = value[0]!;
    for (let end = 1; end < value.length; end++) {
      if (quote === '"' && value[end] === '\\') end++;
      else if (value[end] === quote) {
        if (quote === "'" && value[end + 1] === "'") end++;
        else return value.slice(0, end + 1);
      }
    }
    return value;
  }
  const at = value.search(/\s#/);
  return at === -1 ? value : value.slice(0, at).trim();
}

function scalar(value: string): string {
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) return value.slice(1, -1).replace(/''/g, "'");
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) return JSON.parse(value) as string;
  return value;
}
