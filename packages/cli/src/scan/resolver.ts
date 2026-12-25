import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { ResolvedExport, ResolvedImport, Resolver } from 'ds-scanner-contract';
import { parseFile, typescript, type TS } from '../parse/typescript.js';

/** Extensions tried, in order, for an import without one, as TypeScript tries them. */
const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.js', '.jsx', '.mts', '.mjs', '.cts', '.cjs'];
/** A JavaScript extension that may stand for a TypeScript file, as in `import './Button.js'` for `Button.ts`. */
const JS_EXTENSION = /\.(m|c)?jsx?$/;
const TS_FOR_JS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts', '.d.mts'],
  '.cjs': ['.cts', '.d.cts'],
};

/** The parts of a tsconfig.json or jsconfig.json that decide where imports lead. */
interface PathConfig {
  /** Repo-relative folder non-relative imports are tried against, from `baseUrl`. */
  baseUrl?: string;
  /** `paths` patterns, with the repo-relative folder their targets are relative to. */
  paths?: { patterns: Record<string, string[]>; base: string };
}

/** How one entry resolves imports. */
interface EntryRules {
  /** Whether a package is one of the entry's design system packages. */
  isDs: (name: string) => boolean;
  /** Platform suffixes tried, in order, when an import finds no file: `ios` finds `Profile.ios.tsx`. */
  suffixes: readonly string[];
  /** Extensions tried after the usual ones, such as `.vue` in Vue entries. */
  extensions: readonly string[];
}

/** How a file path is completed: the platform suffixes and extra extensions of an entry. */
type FileRules = Pick<EntryRules, 'suffixes' | 'extensions'>;

/** A package whose package.json is in the repo. */
interface Workspace {
  dir: string;
  manifest: Record<string, unknown>;
}

/**
 * The core's answers about a repo's files, shared by every entry of a scan. Files are parsed once.
 * `node_modules` is never read: a package is named by its import, so results don't depend on
 * whether dependencies are installed.
 */
export class RepoResolver {
  private readonly trees = new Map<string, TS.SourceFile | undefined>();
  private readonly configs = new Map<string, PathConfig | undefined>();
  private readonly nearestConfig = new Map<string, string | undefined>();
  private readonly workspaces = new Map<string, Workspace>();

  /**
   * @param root The repo's absolute path.
   * @param files Every file in the repo, relative to the root, for finding workspace packages.
   */
  constructor(
    private readonly root: string,
    files: readonly string[],
  ) {
    for (const file of files) {
      if (file !== 'package.json' && !file.endsWith('/package.json')) continue;
      const manifest = this.readJson(file);
      const name = manifest?.name;
      // The first package.json with a name wins, in sorted order, as files come.
      if (typeof name === 'string' && !this.workspaces.has(name)) {
        this.workspaces.set(name, { dir: posix.dirname(file), manifest: manifest! });
      }
    }
  }

  /**
   * A resolver for one entry. Its design system packages always resolve as packages, even when their
   * source is in the repo. `suffixes` are platform file suffixes, such as React Native's `ios`, and
   * `extensions` are tried after the usual ones, such as `.vue`.
   */
  forEntry(packages: readonly string[], suffixes: readonly string[] = [], extensions: readonly string[] = []): Resolver {
    const rules: EntryRules = { isDs: (name) => packages.includes(name), suffixes, extensions };
    return {
      resolveImport: async (fromFile, specifier) => this.resolveImport(fromFile, specifier, rules),
      resolveExport: async (file, name) => this.resolveExport(file, name, rules, new Set()),
    };
  }

  /** The parsed tree of a repo file, or undefined when it can't be read or isn't JavaScript or TypeScript. */
  tree(file: string): TS.SourceFile | undefined {
    if (!this.trees.has(file)) {
      const parsed = /\.(m|c)?[jt]sx?$/.test(file) ? parseFile(join(this.root, file)) : undefined;
      this.trees.set(file, parsed && 'tree' in parsed ? parsed.tree : undefined);
    }
    return this.trees.get(file);
  }

  private resolveImport(fromFile: string, specifier: string, rules: EntryRules): ResolvedImport | undefined {
    if (specifier.startsWith('.') || specifier.startsWith('/')) {
      const base = specifier.startsWith('/') ? specifier.slice(1) : posix.join(posix.dirname(fromFile), specifier);
      const file = this.moduleFile(base, rules);
      return file ? { kind: 'file', file } : undefined;
    }
    const pkg = packageOf(specifier);
    // A design system package is a package, wherever a path alias or workspace would send it.
    if (pkg && rules.isDs(pkg.package)) return { kind: 'package', ...pkg };

    const config = this.configFor(fromFile);
    if (config?.paths) {
      const target = this.matchPaths(specifier, config.paths, rules);
      if (target) return { kind: 'file', file: target };
    }
    if (config?.baseUrl !== undefined) {
      const file = this.moduleFile(posix.join(config.baseUrl, specifier), rules);
      if (file) return { kind: 'file', file };
    }
    if (!pkg) return undefined;
    const workspace = this.workspaces.get(pkg.package);
    if (workspace) return { kind: 'file', file: this.workspaceFile(workspace, pkg.subpath, rules) };
    return { kind: 'package', ...pkg };
  }

  private resolveExport(file: string, name: string, rules: EntryRules, visiting: Set<string>): ResolvedExport | undefined {
    const key = `${file}\0${name}`;
    if (visiting.has(key)) return undefined; // A cycle stops resolution.
    visiting.add(key);
    try {
      return this.findExport(file, name, rules, visiting);
    } finally {
      visiting.delete(key);
    }
  }

  private findExport(file: string, name: string, rules: EntryRules, visiting: Set<string>): ResolvedExport | undefined {
    const declared = (declaredName: string): ResolvedExport => ({ kind: 'file', file, name: declaredName, via: [] });
    // A Vue single-file component's default export is the component, named after the file, as Vue names it.
    if (file.endsWith('.vue')) return name === 'default' ? declared(posix.basename(file, '.vue')) : undefined;
    const ts = typescript();
    const tree = this.tree(file);
    if (!tree) return undefined;
    // Follows a name imported or re-exported from another module; this file is passed through.
    const from = (specifier: string, imported: string): ResolvedExport | undefined => {
      const target = this.resolveImport(file, specifier, rules);
      if (!target) return undefined;
      if (target.kind === 'package') return { kind: 'package', package: target.package, subpath: target.subpath, name: imported, via: [file] };
      const inner = this.resolveExport(target.file, imported, rules, visiting);
      return inner && { ...inner, via: [file, ...inner.via] };
    };
    // What a top-level name in this file is: a declaration here, or an import.
    const local = (localName: string): ResolvedExport | undefined => {
      const binding = topLevelBinding(ts, tree, localName);
      if (!binding) return undefined;
      if (binding.kind === 'declaration') return declared(localName);
      if (binding.kind === 'namespace') return declared(localName);
      const result = from(binding.specifier, binding.imported);
      // An import that leads nowhere is still declared, as far as the repo can tell, by this file.
      return result ?? declared(localName);
    };

    let star: ResolvedExport | undefined;
    for (const statement of tree.statements) {
      if (ts.isExportDeclaration(statement)) {
        if (statement.isTypeOnly) continue;
        const specifier =
          statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : undefined;
        const clause = statement.exportClause;
        if (!clause) {
          // export * from './x': every name but the default.
          if (specifier !== undefined && name !== 'default' && !star) star = from(specifier, name);
        } else if (ts.isNamespaceExport(clause)) {
          if (clause.name.text === name) return declared(name);
        } else {
          for (const element of clause.elements) {
            if (element.isTypeOnly || element.name.text !== name) continue;
            const imported = (element.propertyName ?? element.name).text;
            if (specifier !== undefined) return from(specifier, imported);
            // export { Card as FailteCard } for a name of this file: its declaration, or where its import leads.
            const binding = topLevelBinding(ts, tree, imported);
            if (binding && binding.kind === 'import') {
              const result = from(binding.specifier, binding.imported);
              if (result) return result;
            }
            return declared(imported);
          }
        }
      } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
        if (name !== 'default') continue;
        // export default Card names a declaration or import of this file.
        if (ts.isIdentifier(statement.expression)) return local(statement.expression.text) ?? declared('default');
        return declared('default');
      } else if (hasModifier(ts, statement, ts.SyntaxKind.ExportKeyword)) {
        const isDefault = hasModifier(ts, statement, ts.SyntaxKind.DefaultKeyword);
        if (ts.isVariableStatement(statement)) {
          for (const decl of statement.declarationList.declarations) {
            if (ts.isIdentifier(decl.name) && decl.name.text === name) return declared(name);
          }
        } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) {
          const declaredName = statement.name?.text;
          // export default function Card() is the default export, named Card where it's declared.
          if (isDefault ? name === 'default' : declaredName === name) return declared(declaredName ?? 'default');
        }
      }
    }
    return star;
  }

  /**
   * The repo file an import of `base` (repo-relative, without resolution) leads to. Platform files,
   * such as `Profile.ios.tsx`, are tried in the order of `suffixes` when nothing else is found.
   */
  private moduleFile(base: string, rules: FileRules): string | undefined {
    const { suffixes } = rules;
    const extensions = [...EXTENSIONS, ...rules.extensions];
    const normal = posix.normalize(base);
    if (normal.startsWith('..') || normal.split('/').includes('node_modules')) return undefined;
    const ext = posix.extname(normal);
    for (const replacement of TS_FOR_JS[ext] ?? []) {
      const candidate = normal.slice(0, -ext.length) + replacement;
      if (this.isFile(candidate)) return candidate;
    }
    if (this.isFile(normal)) return normal;
    for (const extension of extensions) if (this.isFile(normal + extension)) return normal + extension;
    for (const suffix of suffixes) {
      for (const extension of extensions) if (this.isFile(`${normal}.${suffix}${extension}`)) return `${normal}.${suffix}${extension}`;
    }
    for (const index of ['index', ...suffixes.map((suffix) => `index.${suffix}`)]) {
      for (const extension of extensions) {
        const file = posix.join(normal, `${index}${extension}`);
        if (this.isFile(file)) return file;
      }
    }
    return undefined;
  }

  /**
   * Where a workspace package's import leads: its source entry, then its `exports`, `module`, `main`
   * and `types`, then an index file in the package or its `src`. When none is in the repo, its
   * package.json, so the import still counts as the repo's own.
   */
  private workspaceFile(workspace: Workspace, subpath: string, rules: FileRules): string {
    const { dir, manifest } = workspace;
    const candidates: string[] = [];
    const exportsField = manifest.exports;
    const key = subpath ? `./${subpath}` : '.';
    const entry =
      typeof exportsField === 'string' || Array.isArray(exportsField)
        ? subpath
          ? undefined
          : exportsField
        : exportsField && typeof exportsField === 'object'
          ? Object.keys(exportsField).some((k) => k.startsWith('.'))
            ? (exportsField as Record<string, unknown>)[key]
            : subpath
              ? undefined
              : exportsField
          : undefined;
    if (!subpath && typeof manifest.source === 'string') candidates.push(manifest.source);
    candidates.push(...stringLeaves(entry));
    if (!subpath) {
      for (const field of ['module', 'main', 'types', 'typings']) {
        if (typeof manifest[field] === 'string') candidates.push(manifest[field] as string);
      }
    }
    candidates.push(subpath || '.', posix.join('src', subpath || '.'));
    for (const candidate of candidates) {
      const file = this.moduleFile(posix.join(dir, candidate), rules);
      if (file) return file;
    }
    return posix.join(dir, 'package.json');
  }

  /** The first `paths` target, longest pattern first, that leads to a repo file. */
  private matchPaths(specifier: string, paths: NonNullable<PathConfig['paths']>, rules: FileRules): string | undefined {
    let best: { pattern: string; star: string } | undefined;
    for (const pattern of Object.keys(paths.patterns)) {
      const at = pattern.indexOf('*');
      if (at < 0) {
        if (pattern === specifier) {
          best = { pattern, star: '' };
          break;
        }
        continue;
      }
      const prefix = pattern.slice(0, at);
      const suffix = pattern.slice(at + 1);
      if (specifier.length < prefix.length + suffix.length || !specifier.startsWith(prefix) || !specifier.endsWith(suffix)) continue;
      if (!best || prefix.length > best.pattern.indexOf('*')) {
        best = { pattern, star: specifier.slice(prefix.length, specifier.length - suffix.length) };
      }
    }
    if (!best) return undefined;
    for (const target of paths.patterns[best.pattern] ?? []) {
      const file = this.moduleFile(posix.join(paths.base, target.replace('*', best.star)), rules);
      if (file) return file;
    }
    return undefined;
  }

  /** The path settings of the tsconfig.json or jsconfig.json nearest to a file, in its folder or above. */
  private configFor(file: string): PathConfig | undefined {
    const dir = posix.dirname(file);
    if (!this.nearestConfig.has(dir)) {
      let found: string | undefined;
      for (let at = dir; ; at = posix.dirname(at)) {
        const candidates = ['tsconfig.json', 'jsconfig.json'].map((name) => (at === '.' ? name : `${at}/${name}`));
        found = candidates.find((c) => this.isFile(c));
        if (found || at === '.') break;
      }
      this.nearestConfig.set(dir, found);
    }
    const path = this.nearestConfig.get(dir);
    return path === undefined ? undefined : this.loadConfig(path, new Set());
  }

  /** Reads a config and the configs it extends within the repo; the config's own settings win. */
  private loadConfig(path: string, visiting: Set<string>): PathConfig | undefined {
    if (this.configs.has(path)) return this.configs.get(path);
    if (visiting.has(path)) return undefined;
    visiting.add(path);
    const ts = typescript();
    let text: string;
    try {
      text = readFileSync(join(this.root, path), 'utf8');
    } catch {
      this.configs.set(path, undefined);
      return undefined;
    }
    const json = (ts.parseConfigFileTextToJson(path, text).config ?? {}) as {
      extends?: string | string[];
      compilerOptions?: { baseUrl?: unknown; paths?: unknown };
    };
    const dir = posix.dirname(path);
    let result: PathConfig = {};
    const parents = typeof json.extends === 'string' ? [json.extends] : Array.isArray(json.extends) ? json.extends : [];
    for (const parent of parents) {
      // Only configs in the repo are read; `@tsconfig/node20` and the like are in node_modules.
      if (typeof parent !== 'string' || !parent.startsWith('.')) continue;
      let parentPath = posix.normalize(posix.join(dir, parent));
      if (!parentPath.endsWith('.json') && !this.isFile(parentPath)) parentPath += '.json';
      if (parentPath.startsWith('..')) continue;
      const inherited = this.loadConfig(parentPath, visiting);
      if (inherited) result = { ...result, ...inherited };
    }
    const options = json.compilerOptions ?? {};
    if (typeof options.baseUrl === 'string') result.baseUrl = posix.normalize(posix.join(dir, options.baseUrl));
    if (options.paths && typeof options.paths === 'object') {
      const patterns = Object.fromEntries(
        Object.entries(options.paths as Record<string, unknown>).map(([k, v]) => [k, Array.isArray(v) ? v.filter((t) => typeof t === 'string') : []]),
      );
      // Paths are relative to baseUrl when there is one, otherwise to the config that sets them.
      result.paths = { patterns, base: result.baseUrl ?? dir };
    } else if (result.paths && typeof options.baseUrl === 'string') {
      result.paths = { ...result.paths, base: result.baseUrl! };
    }
    visiting.delete(path);
    this.configs.set(path, result);
    return result;
  }

  private isFile(file: string): boolean {
    if (file.startsWith('..') || posix.isAbsolute(file)) return false;
    const path = join(this.root, file);
    return existsSync(path) && statSync(path).isFile();
  }

  private readJson(file: string): Record<string, unknown> | undefined {
    try {
      const value = JSON.parse(readFileSync(join(this.root, file), 'utf8'));
      return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }
}

/** The package and subpath a bare import names: `@failte/ds-react/button` → `@failte/ds-react` and `button`. */
export function packageOf(specifier: string): { package: string; subpath: string } | undefined {
  if (specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('#') || specifier === '') return undefined;
  const parts = specifier.split('/');
  const count = specifier.startsWith('@') ? 2 : 1;
  if (parts.length < count || parts.slice(0, count).some((p) => p === '')) return undefined;
  return { package: parts.slice(0, count).join('/'), subpath: parts.slice(count).join('/') };
}

/** What a top-level name of a file is bound to. */
export type TopLevelBinding =
  | { kind: 'declaration' }
  | { kind: 'import'; specifier: string; imported: string }
  | { kind: 'namespace'; specifier: string };

/** Finds a name declared or imported at the top level of a file. Type-only imports and declarations don't count. */
export function topLevelBinding(ts: typeof TS, tree: TS.SourceFile, name: string): TopLevelBinding | undefined {
  for (const statement of tree.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly) continue;
      const specifier = statement.moduleSpecifier.text;
      if (clause.name?.text === name) return { kind: 'import', specifier, imported: 'default' };
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === name) return { kind: 'namespace', specifier };
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (element.name.text === name && !element.isTypeOnly) {
            return { kind: 'import', specifier, imported: (element.propertyName ?? element.name).text };
          }
        }
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (bindsName(ts, decl.name, name)) return { kind: 'declaration' };
      }
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return { kind: 'declaration' };
    }
  }
  return undefined;
}

/** Whether a binding name, possibly destructured, declares `name`. */
export function bindsName(ts: typeof TS, binding: TS.BindingName, name: string): boolean {
  if (ts.isIdentifier(binding)) return binding.text === name;
  return binding.elements.some((element) => !ts.isOmittedExpression(element) && bindsName(ts, element.name, name));
}

function hasModifier(ts: typeof TS, node: TS.Node, kind: TS.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

/** Every string in an `exports` value, in order: conditions and arrays are walked. */
function stringLeaves(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringLeaves);
  if (value && typeof value === 'object') return Object.values(value).flatMap(stringLeaves);
  return [];
}
