import { typescript, type TS } from '../parse/typescript.js';
import type { ExportedName, ModuleReader, Target } from './exports.js';

/**
 * The classes an Angular NgModule exports, followed into the NgModules it exports in turn.
 * Apps that import a module can use every component and directive in its `exports`, so a design
 * system that exports only its modules, as Bitwarden's `FormControlModule` exports `bit-label`,
 * has components that aren't in the package's own exports. Read from `@NgModule({ exports: [...] })`
 * in source, and from `static ɵmod: i0.ɵɵNgModuleDeclaration<Module, [declarations], [imports], [exports]>`
 * in built declarations. Undefined when `target` isn't an NgModule.
 */
export function moduleExports(target: Target, reader: ModuleReader, visiting = new Set<TS.Node>()): ExportedName[] | undefined {
  if (target.kind !== 'declaration') return undefined;
  const ts = typescript();
  const node = target.node;
  if (!ts.isClassDeclaration(node)) return undefined;
  const listed = decoratorExports(ts, node, target.file, reader) ?? declarationExports(ts, node, target.file, reader);
  if (!listed) return undefined;
  visiting.add(node);
  const out: ExportedName[] = [];
  for (const exported of listed) {
    if (exported.target.kind === 'declaration' && visiting.has(exported.target.node)) continue;
    // An exported module passes on its own exports.
    const inner = moduleExports(exported.target, reader, visiting);
    if (inner) out.push(...inner);
    else out.push(exported);
  }
  return out;
}

/** The names in `@NgModule({ exports: [...] })`, followed to their declarations. */
function decoratorExports(ts: typeof TS, node: TS.ClassDeclaration, file: TS.SourceFile, reader: ModuleReader): ExportedName[] | undefined {
  for (const decorator of ts.getDecorators(node) ?? []) {
    const call = decorator.expression;
    if (!ts.isCallExpression(call) || !/(^|\.)NgModule$/.test(call.expression.getText(file))) continue;
    const options = call.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options)) return [];
    for (const property of options.properties) {
      if (!ts.isPropertyAssignment(property) || property.name.getText(file) !== 'exports') continue;
      return arrayNames(ts, property.initializer, file, reader, new Set());
    }
    return [];
  }
  return undefined;
}

/** The identifiers in an array, with spreads of other arrays in the same file followed, such as `exports: [...COMPONENTS, A]`. */
function arrayNames(ts: typeof TS, expression: TS.Expression, file: TS.SourceFile, reader: ModuleReader, seen: Set<string>): ExportedName[] {
  if (ts.isIdentifier(expression)) {
    // A const array declared in the same file.
    if (seen.has(expression.text)) return [];
    seen.add(expression.text);
    const resolved = reader.resolveLocal(file, expression.text).target;
    if (resolved.kind === 'declaration' && ts.isVariableDeclaration(resolved.node) && resolved.node.initializer) {
      return arrayNames(ts, unwrapAs(ts, resolved.node.initializer), resolved.file, reader, seen);
    }
    return [];
  }
  if (!ts.isArrayLiteralExpression(expression)) return [];
  const out: ExportedName[] = [];
  for (const element of expression.elements) {
    if (ts.isSpreadElement(element)) out.push(...arrayNames(ts, unwrapAs(ts, element.expression), file, reader, seen));
    else if (ts.isIdentifier(element)) out.push({ name: element.text, typeOnly: false, target: reader.resolveLocal(file, element.text).target });
  }
  return out;
}

function unwrapAs(ts: typeof TS, expression: TS.Expression): TS.Expression {
  let current = expression;
  while (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
}

/** The `typeof i1.Name` entries of the exports tuple in `static ɵmod: i0.ɵɵNgModuleDeclaration<...>`. */
function declarationExports(ts: typeof TS, node: TS.ClassDeclaration, file: TS.SourceFile, reader: ModuleReader): ExportedName[] | undefined {
  for (const member of node.members) {
    if (!ts.isPropertyDeclaration(member) || member.name.getText(file) !== 'ɵmod') continue;
    const type = member.type;
    const tuple = type && ts.isTypeReferenceNode(type) ? type.typeArguments?.[3] : undefined;
    if (!tuple || !ts.isTupleTypeNode(tuple)) return [];
    const out: ExportedName[] = [];
    for (const element of tuple.elements) {
      if (!ts.isTypeQueryNode(element)) continue;
      const name = element.exprName;
      if (ts.isIdentifier(name)) out.push({ name: name.text, typeOnly: false, target: reader.resolveLocal(file, name.text).target });
      else if (ts.isQualifiedName(name) && ts.isIdentifier(name.left)) {
        out.push({ name: name.right.text, typeOnly: false, target: reader.resolveQualified(file, name.left.text, name.right.text) });
      }
    }
    return out;
  }
  return undefined;
}
