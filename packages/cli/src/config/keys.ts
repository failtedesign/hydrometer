import { readFileSync } from 'node:fs';

/**
 * Key names come from the config's JSON Schema, which ships with the CLI, so the editor and the
 * CLI never disagree about which keys exist.
 */

type SchemaNode = Record<string, unknown>;

// schema/ sits next to src/ and dist/, two levels up from this file in both.
export const configSchema: SchemaNode = JSON.parse(readFileSync(new URL('../../schema/config.v1.json', import.meta.url), 'utf8'));

/** A key the schema doesn't know, and the known keys it could have meant. */
export interface UnknownKey {
  /** Path of the object that holds the key. */
  parent: string[];
  key: string;
  /** Known keys of that object, other than those already in it. */
  candidates: string[];
}

export interface KeyReport {
  unknown: UnknownKey[];
}

/** Walks a parsed config alongside the schema and lists the keys the schema doesn't allow. */
export function findKeys(json: unknown): KeyReport {
  const report: KeyReport = { unknown: [] };
  walk(json, configSchema, [], report);
  return report;
}

function walk(value: unknown, node: SchemaNode, path: string[], report: KeyReport): void {
  const parts = expand(node);
  if (!isObject(value)) return;

  const properties = new Map<string, SchemaNode>();
  let additional: SchemaNode | false | undefined;
  for (const part of parts) {
    if (isObject(part.properties)) {
      // Later parts only narrow a property ("adapter": { "const": "react" }), so the first is kept.
      for (const [key, child] of Object.entries(part.properties)) {
        if (!properties.has(key)) properties.set(key, child as SchemaNode);
      }
    }
    if (part.additionalProperties === false) additional = false;
    else if (isObject(part.additionalProperties) && additional === undefined) additional = part.additionalProperties;
  }

  for (const [key, child] of Object.entries(value)) {
    const childNode = properties.get(key) ?? (additional || undefined);
    if (childNode) walk(child, childNode, [...path, key], report);
    else if (additional === false) {
      report.unknown.push({ parent: path, key, candidates: [...properties.keys()].filter((k) => !Object.hasOwn(value, k)) });
    }
  }
}

/** A node with its $ref and allOf followed, as a list of the nodes that apply. */
function expand(node: SchemaNode): SchemaNode[] {
  if (typeof node.$ref === 'string') {
    const target = node.$ref
      .replace(/^#\//, '')
      .split('/')
      .reduce<unknown>((at, segment) => (isObject(at) ? at[segment] : undefined), configSchema);
    if (!isObject(target)) throw new Error(`The config schema has a broken reference: ${node.$ref}`);
    return [node, ...expand(target)];
  }
  const all = Array.isArray(node.allOf) ? (node.allOf as SchemaNode[]).flatMap(expand) : [];
  return [node, ...all];
}

/**
 * The candidate a mistyped word most likely meant, or undefined when none is close or two are
 * equally close. Case is ignored, and a swap of two neighboring letters counts as one edit.
 */
export function closest(word: string, candidates: readonly string[]): string | undefined {
  const typed = word.toLowerCase().replace(/[_\s]/g, '');
  const limit = typed.length >= 6 ? 2 : 1;
  let best: string | undefined;
  let bestDistance = Infinity;
  let tie = false;
  for (const candidate of candidates) {
    const distance = editDistance(typed, candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      tie = false;
    } else if (distance === bestDistance) {
      tie = true;
    }
  }
  return best !== undefined && bestDistance <= limit && !tie ? best : undefined;
}

/** Optimal string alignment distance: insertions, deletions, substitutions and adjacent swaps. */
function editDistance(a: string, b: string): number {
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = d;
    }
  }
  return rows[a.length]![b.length]!;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
