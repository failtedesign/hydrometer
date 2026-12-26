import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseFile, typescript, type TS } from '../parse/typescript.js';

/** Where an exported name comes from. */
export type Target =
  /** A declaration found in a parsed file: a function, class, variable, type and so on. */
  | { kind: 'declaration'; node: TS.Node; file: TS.SourceFile }
  /** The default export of a Vue single-file component. */
  | { kind: 'vue-file'; path: string }
  /** A name that couldn't be followed, with the reason. */
  | { kind: 'unknown'; reason: string };

export interface ExportedName {
  name: string;
  /** Exported with `export type`, or declared as an interface or type alias. */
  typeOnly: boolean;
  target: Target;
}

/** Extensions tried, in order, for a relative import without a file extension. */
const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.mts', '.d.mts', '.cts', '.d.cts', '.js', '.jsx', '.mjs', '.cjs'];

/** Files read once per draft and shared across packages. */
export class ModuleReader {
  private readonly files = new Map<string, TS.SourceFile | undefined>();
  private readonly exportMaps = new Map<string, Map<string, ExportedName>>();

  /** Every name exported from a file, in source order. */
  exportsOf(path: string): ExportedName[] {
    return [...this.exportMap(path, new Set()).values()];
  }

  /** The file a relative import points to, or undefined. `.vue` files are returned as they are. */
  resolveImport(fromFile: string, specifier: string): string | undefined {
    if (!specifier.startsWith('.')) return undefined;
    const base = resolve(dirname(fromFile), specifier);
    if (specifier.endsWith('.vue')) {
      // vue-tsc writes Component.vue.d.ts next to where Component.vue would be.
      if (isFile(`${base}.d.ts`)) return `${base}.d.ts`;
      return isFile(base) ? base : undefined;
    }
    // Declarations written for ESM import './Button.js' when the file is Button.d.ts or Button.ts, and
    // ones that import './index.ts' itself, which TypeScript reads from index.d.ts, as in @nextcloud/vue.
    const stem = base.replace(/\.(m|c)?[jt]sx?$/, '');
    for (const ext of EXTENSIONS) if (isFile(stem + ext)) return stem + ext;
    if (isFile(base)) return base;
    for (const ext of EXTENSIONS) if (isFile(join(base, `index${ext}`))) return join(base, `index${ext}`);
    return undefined;
  }

  /** A parsed file, read once. Undefined when it can't be read. */
  parse(path: string): TS.SourceFile | undefined {
    if (!this.files.has(path)) {
      const parsed = parseFile(path);
      this.files.set(path, 'tree' in parsed ? parsed.tree : undefined);
    }
    return this.files.get(path);
  }

  private exportMap(path: string, visiting: Set<string>): Map<string, ExportedName> {
    const cached = this.exportMaps.get(path);
    if (cached) return cached;
    const out = new Map<string, ExportedName>();
    if (visiting.has(path)) return out; // An import cycle: the outer visit collects the names.
    visiting.add(path);

    const ts = typescript();
    const file = this.parse(path);
    if (!file) {
      visiting.delete(path);
      return out;
    }

    const add = (entry: ExportedName) => {
      // A name can be a value and a type at once; the value is what renders.
      const existing = out.get(entry.name);
      if (!existing || (existing.typeOnly && !entry.typeOnly)) out.set(entry.name, entry);
    };

    for (const statement of file.statements) {
      if (ts.isExportDeclaration(statement)) {
        const specifier =
          statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
            ? statement.moduleSpecifier.text
            : undefined;
        const clause = statement.exportClause;
        if (specifier !== undefined && !clause) {
          // export * from './x'
          const from = this.resolveImport(path, specifier);
          if (!from || from.endsWith('.vue')) continue;
          for (const entry of this.exportMap(from, visiting).values()) {
            if (entry.name !== 'default') add({ ...entry, typeOnly: entry.typeOnly || statement.isTypeOnly });
          }
        } else if (clause && ts.isNamespaceExport(clause)) {
          add({ name: clause.name.text, typeOnly: statement.isTypeOnly, target: unknown('a namespace export') });
        } else if (clause && ts.isNamedExports(clause)) {
          for (const element of clause.elements) {
            const exported = element.name.text;
            const imported = (element.propertyName ?? element.name).text;
            const typeOnly = statement.isTypeOnly || element.isTypeOnly;
            const resolved =
              specifier === undefined
                ? this.resolveLocal(file, imported, visiting)
                : this.resolveFrom(path, specifier, imported, visiting);
            add({ name: exported, typeOnly: typeOnly || resolved.typeOnly, target: resolved.target });
          }
        }
      } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
        // export default <expression>
        const expression = statement.expression;
        const resolved = ts.isIdentifier(expression)
          ? this.resolveLocal(file, expression.text, visiting)
          : { typeOnly: false, target: declaration(expression, file) };
        add({ name: 'default', ...resolved });
      } else if (hasExportModifier(ts, statement)) {
        const isDefault = hasModifier(ts, statement, ts.SyntaxKind.DefaultKeyword);
        if (ts.isVariableStatement(statement)) {
          for (const decl of statement.declarationList.declarations) {
            if (ts.isIdentifier(decl.name)) add({ name: decl.name.text, typeOnly: false, target: declaration(decl, file) });
          }
        } else if (
          ts.isFunctionDeclaration(statement) ||
          ts.isClassDeclaration(statement) ||
          ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement) ||
          ts.isEnumDeclaration(statement)
        ) {
          const name = isDefault ? 'default' : statement.name?.text;
          if (name) add({ name, typeOnly: isTypeDeclaration(ts, statement), target: declaration(statement, file) });
        }
      }
    }

    visiting.delete(path);
    this.exportMaps.set(path, out);
    return out;
  }

  /** Follows `name` exported from the module `specifier` imports. */
  private resolveFrom(
    fromPath: string,
    specifier: string,
    name: string,
    visiting: Set<string>,
  ): { typeOnly: boolean; target: Target } {
    const from = this.resolveImport(fromPath, specifier);
    if (!from) {
      return {
        typeOnly: false,
        target: unknown(specifier.startsWith('.') ? `${specifier} was not found` : `it comes from ${specifier}`),
      };
    }
    if (from.endsWith('.vue')) {
      return { typeOnly: false, target: name === 'default' ? { kind: 'vue-file', path: from } : unknown(`a named export of ${specifier}`) };
    }
    const entry = this.exportMap(from, visiting).get(name);
    return entry ? { typeOnly: entry.typeOnly, target: entry.target } : { typeOnly: false, target: unknown(`${specifier} does not export ${name}`) };
  }

  /**
   * Finds what `namespace.name` refers to, where `namespace` is `import * as namespace from '...'` at
   * the top of the file, as built Angular declarations write `typeof i1.FtngCardComponent`.
   */
  resolveQualified(file: TS.SourceFile, namespace: string, name: string): Target {
    const ts = typescript();
    for (const statement of file.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const bindings = statement.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === namespace) {
        return this.resolveFrom(file.fileName, statement.moduleSpecifier.text, name, new Set()).target;
      }
    }
    return unknown(`${namespace} is not a namespace import`);
  }

  /**
   * Finds what an import type refers to: `import("./Button").DsButton`, as declarations write a
   * name from a file the source didn't import. Only relative imports are followed.
   */
  resolveImportType(file: TS.SourceFile, node: TS.ImportTypeNode): Target {
    const ts = typescript();
    const { argument, qualifier } = node;
    if (!ts.isLiteralTypeNode(argument) || !ts.isStringLiteral(argument.literal)) return unknown('its import names no module');
    const specifier = argument.literal.text;
    if (!qualifier || !ts.isIdentifier(qualifier)) return unknown(`it names no single export of ${specifier}`);
    return this.resolveFrom(file.fileName, specifier, qualifier.text, new Set()).target;
  }

  /** Finds what a name refers to at the top level of a file: a declaration, or an import. */
  resolveLocal(file: TS.SourceFile, name: string, visiting: Set<string> = new Set()): { typeOnly: boolean; target: Target } {
    const ts = typescript();
    let typeMatch: TS.Node | undefined;
    for (const statement of file.statements) {
      if (ts.isVariableStatement(statement)) {
        for (const decl of statement.declarationList.declarations) {
          if (ts.isIdentifier(decl.name) && decl.name.text === name) return { typeOnly: false, target: declaration(decl, file) };
        }
      } else if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) &&
        statement.name?.text === name
      ) {
        return { typeOnly: false, target: declaration(statement, file) };
      } else if (
        (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
        statement.name.text === name
      ) {
        typeMatch ??= statement;
      } else if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
        const clause = statement.importClause;
        if (!clause) continue;
        const specifier = statement.moduleSpecifier.text;
        const typeOnly = clause.isTypeOnly;
        if (clause.name?.text === name) {
          const resolved = this.resolveFrom(file.fileName, specifier, 'default', visiting);
          return { typeOnly: typeOnly || resolved.typeOnly, target: resolved.target };
        }
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings) && bindings.name.text === name) {
          return { typeOnly, target: unknown('a namespace import') };
        }
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            if (element.name.text !== name) continue;
            const imported = (element.propertyName ?? element.name).text;
            const resolved = this.resolveFrom(file.fileName, specifier, imported, visiting);
            return { typeOnly: typeOnly || element.isTypeOnly || resolved.typeOnly, target: resolved.target };
          }
        }
      }
    }
    if (typeMatch) return { typeOnly: true, target: declaration(typeMatch, file) };
    return { typeOnly: false, target: unknown(`${name} is not declared in ${file.fileName}`) };
  }
}

function declaration(node: TS.Node, file: TS.SourceFile): Target {
  return { kind: 'declaration', node, file };
}

function unknown(reason: string): Target {
  return { kind: 'unknown', reason };
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

function hasModifier(ts: typeof TS, node: TS.Node, kind: TS.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

function hasExportModifier(ts: typeof TS, node: TS.Node): boolean {
  return hasModifier(ts, node, ts.SyntaxKind.ExportKeyword);
}

function isTypeDeclaration(ts: typeof TS, node: TS.Node): boolean {
  return ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);
}
