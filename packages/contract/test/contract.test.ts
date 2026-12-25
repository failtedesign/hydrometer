import { readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSource, typescript, type TS } from '../../cli/src/parse/typescript.js';
import { CONTRACT, CONTRACT_SCHEMAS, SAMPLES, checkResults, contractValidator, writeFiles } from '../../cli/test/helpers.js';

const brand = JSON.parse(readFileSync(join(CONTRACT, '../cli/brand.json'), 'utf8')) as { configSchemaUrl: string };
const { contractVersion } = JSON.parse(readFileSync(join(CONTRACT, 'contract.json'), 'utf8')) as { contractVersion: string };

/** The errors a schema gives for a value, as `path message` lines; empty when it is valid. */
function problems(schema: string, value: unknown): string[] {
  const validate = contractValidator(schema);
  return validate(value) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
}

const INSTANCE = {
  component: 'Button',
  entry: 'react',
  adapter: 'react',
  platform: 'react',
  source: 'ds',
  file: 'apps/web-react/src/App.tsx',
  line: 18,
  column: 9,
  syntax: 'jsx',
  props: { variant: 'solid', size: 2, disabled: true, icon: null, onClick: { expression: true }, '...': true },
};

describe('the contract version', () => {
  it('is semver, and its major is the one in every schema $id', () => {
    expect(contractVersion).toMatch(/^\d+\.\d+\.\d+$/);
    const major = contractVersion.split('.')[0];
    for (const schema of Object.values(CONTRACT_SCHEMAS)) expect(schema.$id).toContain(`/contract/v${major}/`);
  });

  it('puts every schema next to the config schema, under contract/v1/<file name>', () => {
    const base = dirname(brand.configSchemaUrl);
    for (const [name, schema] of Object.entries(CONTRACT_SCHEMAS)) expect(schema.$id).toBe(`${base}/contract/v1/${name}`);
  });

  it('has the schemas the stories list, and no package event', () => {
    expect(Object.keys(CONTRACT_SCHEMAS).sort()).toEqual([
      'definition.json',
      'diagnostic.json',
      'instance.json',
      'instances-line.json',
      ...MESSAGES.map(([, file]) => file),
      'message.json',
      'scan-output.json',
      'snapshot.json',
      'summary.json',
      'token-coverage.json',
      'values-line.json',
    ].sort());
  });

  it('keeps the product name out of the schemas, apart from the site they are published on', () => {
    const { name, homeUrl } = JSON.parse(readFileSync(join(CONTRACT, '../cli/brand.json'), 'utf8')) as { name: string; homeUrl: string };
    // The site's domain stays when the product is renamed, so the URLs in $id keep working.
    const site = new URL(homeUrl).origin;
    for (const file of readdirSync(join(CONTRACT, 'schema/v1'))) {
      expect(readFileSync(join(CONTRACT, 'schema/v1', file), 'utf8').replaceAll(site, '').toLowerCase()).not.toContain(name.toLowerCase());
    }
  });
});

/** Each protocol message's type, schema file and TypeScript type. */
const MESSAGES = [
  ['hello', 'message-hello.json', 'HelloMessage'],
  ['request', 'message-request.json', 'RequestMessage'],
  ['collect', 'message-collect.json', 'CollectMessage'],
  ['collected', 'message-collected.json', 'CollectedMessage'],
  ['facts', 'message-facts.json', 'FactsMessage'],
  ['scanFile', 'message-scan-file.json', 'ScanFileMessage'],
  ['scanned', 'message-scanned.json', 'ScannedMessage'],
  ['resolve', 'message-resolve.json', 'ResolveMessage'],
  ['resolved', 'message-resolved.json', 'ResolvedMessage'],
  ['error', 'message-error.json', 'ErrorMessage'],
  ['done', 'message-done.json', 'DoneMessage'],
] as const;

describe('protocol messages', () => {
  it('each have a schema whose type is the message\'s, and message.json accepts any of them', () => {
    const anyOf = (CONTRACT_SCHEMAS['message.json'] as { anyOf: { $ref: string }[] }).anyOf.map((s) => s.$ref);
    expect(anyOf).toEqual(MESSAGES.map(([, file]) => file));
    for (const [type, file] of MESSAGES) {
      const schema = CONTRACT_SCHEMAS[file] as Record<string, any>;
      const branches: Record<string, any>[] = schema.anyOf ?? [schema];
      for (const branch of branches) expect(branch.properties.type, file).toEqual({ const: type });
      expect(problems('message.json', { type: 'nonsense' })).not.toEqual([]);
    }
  });

  it('accept an example session, as docs/contract.md shows it', () => {
    const file = { path: 'src/App.tsx', absolutePath: '/repo/src/App.tsx' };
    const session = [
      { type: 'hello', name: 'react', version: '0.1.0', contractVersion: '1.4.0', platform: 'react', extensions: ['.tsx', '.jsx'], collect: true },
      { type: 'request', contractVersion: '1.4.0', context: { root: '/repo', entry: 'react', adapter: 'react', platform: 'react', packages: ['@failte/ds-react'], options: {} } },
      { type: 'collect', id: 1, file },
      { type: 'collected', id: 1, facts: [] },
      { type: 'facts', facts: [] },
      { type: 'scanFile', id: 2, file },
      { type: 'resolve', id: 1, call: 'import', fromFile: 'src/App.tsx', specifier: '@failte/ds-react' },
      { type: 'resolved', id: 1, result: { kind: 'package', package: '@failte/ds-react', subpath: '' } },
      { type: 'scanned', id: 2, instances: [{ ...INSTANCE, file: 'src/App.tsx' }], diagnostics: [] },
      { type: 'done' },
    ];
    for (const message of session) expect(problems('message.json', message), JSON.stringify(message)).toEqual([]);
  });

  it.each([
    ['a hello without extensions', { type: 'hello', name: 'x', version: '1', contractVersion: '1.4.0', platform: 'react', extensions: [] }],
    ['a hello with a platform in capitals', { type: 'hello', name: 'x', version: '1', contractVersion: '1.4.0', platform: 'React', extensions: ['.tsx'] }],
    ['a call without an id', { type: 'scanFile', file: { path: 'a.tsx', absolutePath: '/a.tsx' } }],
    ['a call with an absolute path as path', { type: 'collect', id: 1, file: { path: '/a.tsx', absolutePath: '/a.tsx' } }],
    ['a scanned message with an invalid instance', { type: 'scanned', id: 1, instances: [{ ...INSTANCE, line: 0 }], diagnostics: [] }],
    ['an import question without its specifier', { type: 'resolve', id: 1, call: 'import', fromFile: 'a.tsx' }],
    ['an error without a message', { type: 'error', id: 1 }],
  ])('refuse %s', (_name, message) => {
    expect(problems('message.json', message)).not.toEqual([]);
  });
});

describe('instance', () => {
  it('accepts an instance with every field', () => {
    expect(
      problems('instance.json', {
        ...INSTANCE,
        alias: 'DSButton',
        parent: 'Modal',
        via: ['apps/web-react/src/ui/index.ts'],
        wraps: 'Card',
        filePlatform: 'ios',
        registered: 'global',
        case: 'kebab',
        recovered: true,
      }),
    ).toEqual([]);
  });

  it('accepts an unresolved instance, whose component is null', () => {
    expect(problems('instance.json', { ...INSTANCE, source: 'unresolved', component: null })).toEqual([]);
  });

  it.each([
    ['an unresolved instance with a component', { source: 'unresolved' }],
    ['a resolved instance without one', { component: null }],
    ['an unknown source', { source: 'npm' }],
    ['an unknown syntax', { syntax: 'vue' }],
    ['line 0', { line: 0 }],
    ['column 0', { column: 0 }],
    ['an absolute file', { file: '/repo/src/App.tsx' }],
    ['a Windows file', { file: 'src\\App.tsx' }],
    ['a spread that is not true', { props: { '...': false } }],
    ['an expression that is not true', { props: { onClick: { expression: false } } }],
    ['an expression with its source text', { props: { onClick: { expression: true, text: 'go()' } } }],
    ['a prop that is an array', { props: { items: [1, 2] } }],
    ['an empty via', { via: [] }],
    ['a field the contract does not list, such as defaultProps', { defaultProps: ['variant'] }],
    ['recovered: false', { recovered: false }],
    ['an old kebab-case key', { 'file-platform': 'ios' }],
    ['a misspelled key', { compnent: 'Button' }],
  ])('rejects %s', (_, change) => {
    expect(problems('instance.json', { ...INSTANCE, ...change })).not.toEqual([]);
  });

  it.each(['component', 'entry', 'adapter', 'platform', 'source', 'file', 'line', 'column', 'syntax', 'props'])(
    'requires %s',
    (key) => {
      const { [key as keyof typeof INSTANCE]: _, ...rest } = INSTANCE;
      expect(problems('instance.json', rest)).not.toEqual([]);
    },
  );
});

describe('a line of instances.jsonl', () => {
  const COMMIT = '0660ebe35dd7a0d1b6bb0a0b2c4f0e5d7d0c1a2b';

  it('is an instance with the repo and commit', () => {
    expect(problems('instances-line.json', { ...INSTANCE, repo: 'samples', commit: COMMIT })).toEqual([]);
    expect(problems('instances-line.json', { ...INSTANCE, repo: 'samples', commit: null })).toEqual([]);
  });

  it('needs both, a full commit hash, and no other keys', () => {
    expect(problems('instances-line.json', { ...INSTANCE, commit: COMMIT })).not.toEqual([]);
    expect(problems('instances-line.json', { ...INSTANCE, repo: 'samples' })).not.toEqual([]);
    expect(problems('instances-line.json', { ...INSTANCE, repo: 'samples', commit: '0660ebe' })).not.toEqual([]);
    expect(problems('instances-line.json', { ...INSTANCE, repo: 'samples', commit: COMMIT, extra: 1 })).not.toEqual([]);
  });

  it('still checks the instance fields', () => {
    expect(problems('instances-line.json', { ...INSTANCE, line: 0, repo: 'samples', commit: COMMIT })).not.toEqual([]);
  });
});

describe('a line of values.jsonl', () => {
  const VALUE = {
    file: 'apps/web-react/src/styles/app.css',
    line: 22,
    column: 21,
    entries: ['react', 'web-components'],
    property: 'border',
    value: '#dad6e4',
    category: 'color',
    kind: 'hardcoded',
    suggestion: { token: 'color.border.default', code: 'var(--failte-color-border-default)', value: '#d9d5e3', match: 'nearest', difference: 0.2, measure: 'deltaE2000' },
    repo: 'samples',
    commit: null,
  };

  it('accepts a hardcoded value with a suggestion, and an unresolved one without', () => {
    expect(problems('values-line.json', VALUE)).toEqual([]);
    const { suggestion: _s, ...unresolved } = VALUE;
    expect(problems('values-line.json', { ...unresolved, value: 'var(--legacy-accent)', kind: 'unresolved' })).toEqual([]);
    expect(problems('values-line.json', { ...VALUE, suggestion: { token: 'radius.md', code: 'var(--failte-radius-md)', value: '8px', match: 'exact' } })).toEqual([]);
  });

  it('refuses a category token coverage doesn\'t measure, a difference without its measure, and other keys', () => {
    expect(problems('values-line.json', { ...VALUE, category: 'motion' })).not.toEqual([]);
    const { measure: _m, ...noMeasure } = VALUE.suggestion;
    expect(problems('values-line.json', { ...VALUE, suggestion: noMeasure })).not.toEqual([]);
    expect(problems('values-line.json', { ...VALUE, extra: 1 })).not.toEqual([]);
  });
});

describe('token coverage', () => {
  const none = { tokens: 0, hardcoded: 0, unresolved: 0, coverage: null };
  const coverage = { color: { tokens: 3, hardcoded: 1, unresolved: 0, coverage: 0.75 }, spacing: none, type: none, radius: none, shadow: none, all: { tokens: 3, hardcoded: 1, unresolved: 0, coverage: 0.75 } };

  it('is measured, with each category and entry, or not, with why', () => {
    expect(problems('token-coverage.json', { measured: true, files: 2, repo: coverage, entries: { react: coverage } })).toEqual([]);
    expect(problems('token-coverage.json', { measured: false, reason: 'The config has no "tokens" key naming the design tokens files.' })).toEqual([]);
    expect(problems('token-coverage.json', { measured: false, files: 2, repo: coverage, entries: {} })).not.toEqual([]);
    expect(problems('token-coverage.json', { measured: true, files: 2, repo: { ...coverage, motion: none }, entries: {} })).not.toEqual([]);
  });
});

describe('definition', () => {
  const DEFINITION = {
    component: 'Alert',
    package: '@failte/ds-react',
    props: [{ name: 'tone', default: 'info' }, { name: 'kind', deprecated: 'Use tone.' }, { name: 'title' }, { name: 'legacy', deprecated: '' }],
  };

  it('accepts props with defaults and deprecations', () => {
    expect(problems('definition.json', DEFINITION)).toEqual([]);
  });

  it.each([
    ['a prop without a name', { props: [{ default: 1 }] }],
    ['a default that is not a literal', { props: [{ name: 'a', default: { expression: true } }] }],
    ['deprecated: true instead of a message', { props: [{ name: 'a', deprecated: true }] }],
    ['no package', { package: undefined }],
  ])('rejects %s', (_, change) => {
    expect(problems('definition.json', JSON.parse(JSON.stringify({ ...DEFINITION, ...change })))).not.toEqual([]);
  });
});

describe('diagnostic', () => {
  it('accepts the diagnostics scans write today', () => {
    expect(problems('diagnostic.json', { level: 'warning', message: 'Not in a git repo, so the commit is unknown.' })).toEqual([]);
    expect(problems('diagnostic.json', { level: 'error', message: 'No ds-scanner.config.json in the repo.' })).toEqual([]);
  });

  it('accepts a place in a file, and the entry and adapter', () => {
    expect(
      problems('diagnostic.json', {
        level: 'warning',
        message: 'src/a.tsx:3:5: Expression expected.',
        file: 'src/a.tsx',
        line: 3,
        column: 5,
        entry: 'react',
        adapter: 'react',
      }),
    ).toEqual([]);
  });

  it.each([
    ['an unknown level', { level: 'info' }],
    ['an empty message', { message: '' }],
    ['a line without a file', { line: 3 }],
    ['a column without a line', { file: 'a.ts', column: 3 }],
  ])('rejects %s', (_, change) => {
    expect(problems('diagnostic.json', { level: 'warning', message: 'Something.', ...change })).not.toEqual([]);
  });
});

describe('checking a results folder', () => {
  it('passes good lines and names each bad one', async () => {
    const tmp = await mkdtemp(join(tmpdir(), 'contract-test-'));
    try {
      await writeFiles(tmp, {
        'out/a/diagnostics.jsonl': '{"level":"warning","message":"Fine."}\n',
        'out/a/instances.jsonl': `${JSON.stringify({ ...INSTANCE, repo: 'a', commit: null })}\n`,
      });
      await checkResults(tmp);
      await writeFiles(tmp, { 'out/b/diagnostics.jsonl': '{"level":"warning","message":"Fine."}\n{"level":"info","message":"Bad."}\n' });
      await expect(checkResults(tmp)).rejects.toThrow(/out[\\/]b[\\/]diagnostics\.jsonl:2:/);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe('samples/expected', () => {
  // owners.json lists who owns what, not instances.
  const apps = readdirSync(join(SAMPLES, 'expected')).filter((name) => name !== 'summary.json' && name !== 'owners.json');

  // The expected files list only what the markers check. Filling in the rest checks that every key
  // and value they do list is the contract's.
  it.each(apps)('%s uses the contract names and values', (app) => {
    const { instances } = JSON.parse(readFileSync(join(SAMPLES, 'expected', app), 'utf8')) as { instances: Record<string, unknown>[] };
    for (const instance of instances) {
      const filled = { entry: instance.platform, adapter: instance.platform, column: 1, syntax: 'jsx', props: {}, ...instance };
      expect(problems('instance.json', filled), JSON.stringify(instance)).toEqual([]);
    }
  });
});

describe('the TypeScript types', () => {
  const file = parseSource(join(CONTRACT, 'index.d.ts'), readFileSync(join(CONTRACT, 'index.d.ts'), 'utf8'));
  const ts = typescript();

  /** The member names of an interface, or of the object types and types it combines in a type alias. */
  function members(name: string): string[] {
    const names = new Set<string>();
    const collect = (node: TS.Node): void => {
      if (ts.isPropertySignature(node)) {
        // A member's own type, such as props: Props, adds no names at this level.
        if (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) names.add(node.name.text);
        return;
      }
      if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && node.typeName.text !== name) {
        const target = declaration(node.typeName.text);
        if (target && (ts.isInterfaceDeclaration(target) || ts.isTypeAliasDeclaration(target))) members(node.typeName.text).forEach((n) => names.add(n));
      }
      ts.forEachChild(node, collect);
    };
    const found = declaration(name);
    if (!found) throw new Error(`No ${name} in index.d.ts`);
    if (ts.isInterfaceDeclaration(found)) found.members.forEach(collect);
    else if (ts.isTypeAliasDeclaration(found)) collect(found.type);
    return [...names].sort();
  }

  function declaration(name: string): TS.InterfaceDeclaration | TS.TypeAliasDeclaration | undefined {
    return file.statements.find(
      (s): s is TS.InterfaceDeclaration | TS.TypeAliasDeclaration =>
        (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) && s.name.text === name,
    );
  }

  const fields = (schema: string, defs?: string) => {
    const root = CONTRACT_SCHEMAS[schema]! as Record<string, any>;
    return Object.keys((defs ? root.$defs[defs] : root).properties).sort();
  };

  it('give Instance the schema fields', () => {
    // From InstanceFields and the source and component union.
    expect(members('Instance')).toEqual(fields('instance.json', 'fields'));
  });

  it('give InstancesLine the line schema fields', () => {
    expect(members('InstancesLine')).toEqual([...fields('instance.json', 'fields'), ...fields('instances-line.json')].sort());
  });

  it('give Definition, DefinitionProp and Diagnostic the schema fields', () => {
    const definition = CONTRACT_SCHEMAS['definition.json'] as Record<string, any>;
    expect(members('Definition')).toEqual(fields('definition.json'));
    expect(members('DefinitionProp')).toEqual(Object.keys(definition.properties.props.items.properties).sort());
    expect(members('Diagnostic')).toEqual(fields('diagnostic.json'));
  });

  it.each(MESSAGES)('give the %s message the schema fields', (_type, file, name) => {
    const schema = CONTRACT_SCHEMAS[file] as Record<string, any>;
    const branches: Record<string, any>[] = schema.anyOf ?? [schema];
    expect(members(name)).toEqual([...new Set(branches.flatMap((b) => Object.keys(b.properties)))].sort());
  });
});
