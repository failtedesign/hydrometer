const MAX_INLINE = 80;

/**
 * JSON.stringify with two-space indents, but arrays of strings, numbers and booleans stay on
 * one line when they fit, so configs read like hand-written ones.
 */
export function formatJson(value: unknown): string {
  return `${format(value, '')}\n`;
}

function format(value: unknown, indent: string): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const inline = `[${value.map((v) => JSON.stringify(v)).join(', ')}]`;
    if (value.every(isScalar) && inline.length + indent.length <= MAX_INLINE) return inline;
    const inner = indent + '  ';
    return `[\n${value.map((v) => inner + (flatObject(v, inner) ?? format(v, inner))).join(',\n')}\n${indent}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    const inner = indent + '  ';
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${format(v, inner)}`).join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}

/** An object in an array whose values are all scalars, on one line when it fits: `{ "name": "variant", "default": "solid" }`. */
function flatObject(value: unknown, indent: string): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  if (entries.length === 0 || !entries.every(([, v]) => isScalar(v))) return undefined;
  const inline = `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;
  return inline.length + indent.length <= MAX_INLINE + 20 ? inline : undefined;
}

function isScalar(value: unknown): boolean {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}
