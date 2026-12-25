#!/usr/bin/env node
// Checks that a config schema, or any other file schema served beside it, still accepts every file the
// published version of it accepts. Files in many repos point to a published schema's URL, so a change
// that could reject one of them belongs in a new file, such as config.v<major + 1>.json, never in the
// published one.
//
//   node check-config-compat.mjs <published folder> <current folder>
//
// Compares each versioned schema, such as config.v1.json, in the current folder with the file of the same name in the
// published one, if it's there. Exits 1 and lists the problems when a change could reject a config.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MINIMUMS = ['minProperties', 'minItems', 'minLength', 'minimum', 'exclusiveMinimum'];
const MAXIMUMS = ['maxProperties', 'maxItems', 'maxLength', 'maximum', 'exclusiveMaximum'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const types = (node) => (node.type === undefined ? undefined : [node.type].flat());

/**
 * Each change from `before` to `after` that could make a config `before` accepts invalid, as
 * "<where>: <what>". Keys marked "x-reserved" in `before` are left out: they're accepted with a
 * warning and ignored, so their shape was never promised. Changes the check can't prove safe, such
 * as a new pattern or a changed oneOf, are listed to check by hand.
 */
export function incompatibilities(before, after) {
  const problems = [];
  const seen = new Set();
  const follow = (root, node) => {
    for (let hops = 0; node && typeof node === 'object' && typeof node.$ref === 'string' && hops < 20; hops++) {
      if (!node.$ref.startsWith('#/')) break;
      node = node.$ref
        .slice(2)
        .split('/')
        .reduce((n, key) => n?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], root);
    }
    return node;
  };
  const asSchema = (node) => (node === undefined || node === true ? {} : node === false ? { not: {} } : node);

  const compare = (b0, a0, where) => {
    const b = asSchema(follow(before, b0));
    const a = asSchema(follow(after, a0));
    if (b['x-reserved']) return;
    const key = `${JSON.stringify(b0)}\0${JSON.stringify(a0)}\0${where}`;
    if (seen.has(key)) return;
    seen.add(key);
    const problem = (what) => problems.push(`${where || '(the whole config)'}: ${what}`);

    const tb = types(b);
    const ta = types(a);
    if (ta) {
      if (!tb) problem(`must now be ${ta.join(' or ')}`);
      else {
        const lost = tb.filter((t) => !ta.includes(t) && !(t === 'integer' && ta.includes('number')));
        if (lost.length) problem(`no longer accepts ${lost.join(' or ')}`);
      }
    }
    if (a.enum) {
      if (!b.enum) problem(`is now limited to ${a.enum.map((v) => JSON.stringify(v)).join(', ')}`);
      else {
        const lost = b.enum.filter((v) => !a.enum.some((w) => same(v, w)));
        if (lost.length) problem(`no longer accepts ${lost.map((v) => JSON.stringify(v)).join(', ')}`);
      }
    }
    if (a.const !== undefined && !same(a.const, b.const)) problem(`must now be ${JSON.stringify(a.const)}`);
    if (a.pattern !== undefined && a.pattern !== b.pattern) problem(`has a ${b.pattern === undefined ? 'new' : 'changed'} pattern, ${a.pattern}; check by hand that it accepts everything ${b.pattern ?? 'it did'}`);
    for (const k of MINIMUMS) if (a[k] !== undefined && (b[k] === undefined || a[k] > b[k])) problem(`${k} is now ${a[k]}`);
    for (const k of MAXIMUMS) if (a[k] !== undefined && (b[k] === undefined || a[k] < b[k])) problem(`${k} is now ${a[k]}`);
    const added = (a.required ?? []).filter((k) => !(b.required ?? []).includes(k));
    if (added.length) problem(`now requires ${added.join(', ')}`);
    if (a.not !== undefined && !same(a.not, b.not)) problem('has a new or changed "not"; check by hand');

    // Keys: one removed is rejected when unknown keys are; a known one must keep accepting what it did.
    const closed = (s) => s.additionalProperties === false;
    if (closed(a) && !closed(b) && (!tb || tb.includes('object'))) problem("no longer accepts keys it doesn't list");
    for (const [name, schema] of Object.entries(b.properties ?? {})) {
      const next = a.properties?.[name];
      if (next !== undefined) compare(schema, next, `${where}${where ? '.' : ''}${name}`);
      else if (closed(a)) problem(`no longer accepts the key ${name}`);
      else compare(schema, a.additionalProperties, `${where}${where ? '.' : ''}${name}`);
    }
    if (a.additionalProperties !== undefined && a.additionalProperties !== false && b.additionalProperties !== false) {
      compare(b.additionalProperties, a.additionalProperties, `${where}${where ? '.' : ''}<any key>`);
    }
    if (a.propertyNames !== undefined) compare(b.propertyNames, a.propertyNames, `${where} key names`);
    if (a.items !== undefined) compare(b.items, a.items, `${where}[]`);

    for (const k of ['allOf', 'anyOf', 'oneOf']) {
      // Compared even when the text is the same: a $ref in it may lead to a schema that changed.
      if (a[k] === undefined) continue;
      if (b[k] && b[k].length === a[k].length) a[k].forEach((s, i) => compare(b[k][i], s, `${where} (${k} ${i + 1})`));
      else problem(`has a new or changed ${k}; check by hand`);
    }
  };

  compare(before, after, '');
  return problems;
}

/** The breaking changes made before the public launch, which the check accepts. */
export const ACCEPTED = JSON.parse(readFileSync(new URL('../breaking-before-launch.json', import.meta.url), 'utf8')).accepted;

/**
 * The problems for each versioned schema, such as config.v1.json, in `current` that's also in `published`,
 * other than those `accepted`.
 */
export function checkFolders(published, current, accepted = ACCEPTED) {
  const problems = [];
  for (const file of readdirSync(current).filter((f) => /^[a-z][a-z-]*\.v\d+\.json$/.test(f)).sort()) {
    const old = join(published, file);
    if (!existsSync(old)) continue;
    const found = incompatibilities(JSON.parse(readFileSync(old, 'utf8')), JSON.parse(readFileSync(join(current, file), 'utf8')));
    problems.push(...found.map((p) => `${file}: ${p}`).filter((p) => !accepted.includes(p)));
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [published, current] = process.argv.slice(2);
  if (!published || !current) {
    console.error('Usage: check-config-compat.mjs <published folder> <current folder>');
    process.exit(2);
  }
  const problems = checkFolders(published, current);
  if (problems.length === 0) {
    console.log('The schemas accept every file their published versions accept.');
  } else {
    console.error(`These changes could reject a file the published schema accepts:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    console.error('Files in many repos point to the published schema, so put a change like this in a new version of the file, such as config.v<next>.json, instead. See "Changing the schema" in docs/config.md.');
    process.exit(1);
  }
}
