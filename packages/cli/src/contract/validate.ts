/**
 * Checks values against the contract's JSON Schemas (draft 2020-12). The CLI has no runtime
 * dependencies, so this covers the keywords the contract's schemas use, and refuses a schema that
 * uses any other: a new keyword must be added here, and to the tests that compare this with Ajv.
 */

type Schema = boolean | { [keyword: string]: unknown };

/** A schema and the file it is in, so references in it resolve against that file. */
interface Located {
  schema: Schema;
  file: string;
}

export interface SchemaProblem {
  /** A JSON pointer to the value, `""` for the whole value. */
  path: string;
  message: string;
}

export interface ValidateOptions {
  /**
   * Accepts properties the schema doesn't name, where it says `additionalProperties: false` or
   * `unevaluatedProperties: false`. For an adapter written for a newer minor version of the
   * contract, whose new fields this version doesn't know.
   */
  allowUnknownProperties?: boolean;
}

// `format` is an annotation in draft 2020-12 unless a validator opts in to checking it, as the tests' Ajv doesn't.
const ANNOTATIONS = new Set(['$schema', '$id', 'title', 'description', '$comment', 'default', 'examples', 'deprecated', 'format']);
const KEYWORDS = new Set([
  ...ANNOTATIONS,
  '$ref',
  '$defs',
  'type',
  'enum',
  'const',
  'required',
  'properties',
  'additionalProperties',
  'unevaluatedProperties',
  'dependentRequired',
  'anyOf',
  'allOf',
  'if',
  'then',
  'else',
  'items',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minLength',
  'pattern',
  'minimum',
  'maximum',
]);

/** Schemas by file name, such as `instance.json`, with `$ref`s between them. */
export class SchemaSet {
  private readonly patterns = new Map<string, RegExp>();

  constructor(private readonly files: Readonly<Record<string, Schema>>) {
    for (const [file, schema] of Object.entries(files)) checkKeywords(schema, file, '');
  }

  /** The problems with `value` against the schema in `file`; empty when it's valid. */
  validate(file: string, value: unknown, options: ValidateOptions = {}): SchemaProblem[] {
    const schema = this.files[file];
    if (schema === undefined) throw new Error(`No schema named ${file}.`);
    const problems: SchemaProblem[] = [];
    this.check({ schema, file }, value, '', problems, options);
    return problems;
  }

  /**
   * Checks `value` against `at`, adding problems, and returns the names of the object properties
   * it evaluated, for `unevaluatedProperties`.
   */
  private check(at: Located, value: unknown, path: string, problems: SchemaProblem[], options: ValidateOptions): Set<string> {
    const evaluated = new Set<string>();
    const { schema, file } = at;
    if (schema === true) return evaluated;
    if (schema === false) {
      problems.push({ path, message: 'is not allowed' });
      return evaluated;
    }
    const s = schema;
    const add = (message: string) => problems.push({ path, message });

    if (s.$ref !== undefined) {
      for (const name of this.check(this.resolve(s.$ref as string, file), value, path, problems, options)) evaluated.add(name);
    }
    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? (s.type as string[]) : [s.type as string];
      if (!types.some((t) => isType(value, t))) {
        add(`must be ${types.map(article).join(' or ')}`);
        return evaluated;
      }
    }
    if (s.enum !== undefined && !(s.enum as unknown[]).some((v) => equal(v, value))) {
      add(`must be one of ${(s.enum as unknown[]).map((v) => JSON.stringify(v)).join(', ')}`);
    }
    if (s.const !== undefined && !equal(s.const, value)) add(`must be ${JSON.stringify(s.const)}`);
    if (typeof value === 'string') {
      if (s.minLength !== undefined && [...value].length < (s.minLength as number)) {
        add(s.minLength === 1 ? 'must not be empty' : `must be at least ${s.minLength as number} characters`);
      }
      if (s.pattern !== undefined && !this.pattern(s.pattern as string).test(value)) add(`must match ${s.pattern as string}`);
    }
    if (typeof value === 'number' && s.minimum !== undefined && value < (s.minimum as number)) add(`must be at least ${s.minimum as number}`);
    if (typeof value === 'number' && s.maximum !== undefined && value > (s.maximum as number)) add(`must be at most ${s.maximum as number}`);
    if (Array.isArray(value)) {
      if (s.minItems !== undefined && value.length < (s.minItems as number)) {
        add(s.minItems === 1 ? 'must not be empty' : `must have at least ${s.minItems as number} items`);
      }
      if (s.maxItems !== undefined && value.length > (s.maxItems as number)) add(`must have at most ${s.maxItems as number} items`);
      if (s.uniqueItems === true && value.some((v, i) => value.findIndex((w) => equal(v, w)) !== i)) add('must not repeat an item');
      if (s.items !== undefined) {
        value.forEach((item, i) => this.check({ schema: s.items as Schema, file }, item, `${path}/${i}`, problems, options));
      }
    }
    if (isObject(value)) {
      for (const name of (s.required as string[] | undefined) ?? []) {
        if (!(name in value)) add(`must have ${name}`);
      }
      for (const [name, needs] of Object.entries((s.dependentRequired as Record<string, string[]> | undefined) ?? {})) {
        if (!(name in value)) continue;
        for (const other of needs) if (!(other in value)) add(`must have ${other} when it has ${name}`);
      }
      const properties = (s.properties as Record<string, Schema> | undefined) ?? {};
      for (const [name, sub] of Object.entries(properties)) {
        if (!(name in value)) continue;
        evaluated.add(name);
        this.check({ schema: sub, file }, value[name], `${path}/${pointer(name)}`, problems, options);
      }
      if (s.additionalProperties !== undefined) {
        for (const name of Object.keys(value)) {
          if (name in properties) continue;
          evaluated.add(name);
          if (s.additionalProperties === false && options.allowUnknownProperties) continue;
          this.check({ schema: s.additionalProperties as Schema, file }, value[name], `${path}/${pointer(name)}`, problems, options);
        }
      }
    }
    if (s.allOf !== undefined) {
      for (const sub of s.allOf as Schema[]) for (const name of this.check({ schema: sub, file }, value, path, problems, options)) evaluated.add(name);
    }
    if (s.anyOf !== undefined) {
      const branches = (s.anyOf as Schema[]).map((sub) => {
        const found: SchemaProblem[] = [];
        return { found, names: this.check({ schema: sub, file }, value, path, found, options) };
      });
      const passing = branches.filter((b) => b.found.length === 0);
      if (passing.length === 0) {
        // The branch that came closest says what's wrong: the one whose problems are deepest, then fewest.
        const closest = [...branches].sort((a, b) => depth(b.found) - depth(a.found) || a.found.length - b.found.length)[0];
        problems.push(...(closest?.found ?? [{ path, message: 'matches none of the allowed shapes' }]));
      }
      for (const b of passing) for (const name of b.names) evaluated.add(name);
    }
    if (s.if !== undefined) {
      const found: SchemaProblem[] = [];
      const names = this.check({ schema: s.if as Schema, file }, value, path, found, options);
      const branch = found.length === 0 ? s.then : s.else;
      if (found.length === 0) for (const name of names) evaluated.add(name);
      if (branch !== undefined) for (const name of this.check({ schema: branch as Schema, file }, value, path, problems, options)) evaluated.add(name);
    }
    if (s.unevaluatedProperties !== undefined && isObject(value)) {
      for (const name of Object.keys(value)) {
        if (evaluated.has(name)) continue;
        if (s.unevaluatedProperties === false && options.allowUnknownProperties) continue;
        this.check({ schema: s.unevaluatedProperties as Schema, file }, value[name], `${path}/${pointer(name)}`, problems, options);
        evaluated.add(name);
      }
    }
    return evaluated;
  }

  /** `#/$defs/file`, `instance.json` or `instance.json#/$defs/fields`, from the schema in `file`. */
  private resolve(ref: string, file: string): Located {
    const [target = '', fragment = ''] = ref.split('#');
    const inFile = target === '' ? file : target;
    let schema: unknown = this.files[inFile];
    if (schema === undefined) throw new Error(`${file} refers to ${ref}, which isn't one of the schemas.`);
    for (const part of fragment.split('/').filter(Boolean)) {
      schema = (schema as Record<string, unknown>)[part.replace(/~1/g, '/').replace(/~0/g, '~')];
      if (schema === undefined) throw new Error(`${file} refers to ${ref}, which doesn't exist.`);
    }
    return { schema: schema as Schema, file: inFile };
  }

  private pattern(source: string): RegExp {
    let re = this.patterns.get(source);
    if (!re) this.patterns.set(source, (re = new RegExp(source, 'u')));
    return re;
  }
}

/** `/line must be at least 1`, `must have file`: problems as short lines, for messages. */
export function describeProblems(problems: readonly SchemaProblem[]): string {
  return problems.map((p) => (p.path === '' ? p.message : `${p.path} ${p.message}`)).join('; ');
}

function checkKeywords(schema: unknown, file: string, at: string): void {
  if (typeof schema === 'boolean') return;
  if (!isObject(schema)) throw new Error(`${file}${at}: a schema must be an object or a boolean.`);
  for (const [keyword, value] of Object.entries(schema)) {
    if (!KEYWORDS.has(keyword)) throw new Error(`${file}${at}: the keyword ${keyword} isn't supported by the CLI's schema checks.`);
    if (ANNOTATIONS.has(keyword) || ['type', 'enum', 'const', 'required', 'dependentRequired', 'minItems', 'maxItems', 'uniqueItems', 'minLength', 'pattern', 'minimum', 'maximum', '$ref'].includes(keyword)) continue;
    if (keyword === '$defs' || keyword === 'properties') {
      for (const [name, sub] of Object.entries(value as Record<string, unknown>)) checkKeywords(sub, file, `${at}/${keyword}/${name}`);
    } else if (keyword === 'anyOf' || keyword === 'allOf') {
      (value as unknown[]).forEach((sub, i) => checkKeywords(sub, file, `${at}/${keyword}/${i}`));
    } else {
      checkKeywords(value, file, `${at}/${keyword}`);
    }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isType(value: unknown, type: string): boolean {
  switch (type) {
    case 'null':
      return value === null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isObject(value);
    default:
      throw new Error(`Unknown type in a schema: ${type}.`);
  }
}

function article(type: string): string {
  return type === 'null' ? 'null' : type === 'integer' || type === 'object' || type === 'array' ? `an ${type}` : `a ${type}`;
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (isObject(a) && isObject(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => k in b && equal(a[k], b[k]));
  }
  return false;
}

function pointer(name: string): string {
  return name.replace(/~/g, '~0').replace(/\//g, '~1');
}

function depth(problems: readonly SchemaProblem[]): number {
  return Math.max(0, ...problems.map((p) => p.path.split('/').length));
}
