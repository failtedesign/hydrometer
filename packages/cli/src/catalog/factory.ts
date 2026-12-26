import { typescript, type TS } from '../parse/typescript.js';
import type { ModuleReader } from './exports.js';

/** A function that makes components, such as `createIcon` in `export const CloseIcon = createIcon(close)`. */
export interface Factory {
  /** The function itself: a declaration, an arrow function or a function expression. */
  node: TS.FunctionDeclaration | TS.ArrowFunction | TS.FunctionExpression;
  file: TS.SourceFile;
}

/**
 * The function a call calls, when it can be followed to one in the repo or an installed package:
 * `createIcon` in `createIcon(close)`, declared with `function` or as a `const` arrow function.
 */
export function calledFactory(call: TS.CallExpression, file: TS.SourceFile, reader: ModuleReader): Factory | undefined {
  const ts = typescript();
  if (!ts.isIdentifier(call.expression)) return undefined;
  const { target } = reader.resolveLocal(file, call.expression.text);
  if (target.kind !== 'declaration') return undefined;
  let node: TS.Node = target.node;
  if (ts.isVariableDeclaration(node) && node.initializer) node = node.initializer;
  if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    return { node, file: target.file };
  }
  return undefined;
}

/**
 * What a factory returns, for a factory without a declared return type: the expression of each
 * `return`, or an arrow function's body. A returned name declared in the factory, as in
 * `const Icon = (props) => …; return Icon;`, is replaced by its value.
 */
export function factoryResults(factory: Factory): TS.Node[] {
  const ts = typescript();
  const { node } = factory;
  if (!node.body) return [];
  if (!ts.isBlock(node.body)) return [node.body];
  const locals = new Map<string, TS.Node>();
  const results: TS.Node[] = [];
  const visit = (at: TS.Node): void => {
    // A function inside the factory has returns of its own.
    if (at !== node.body && (ts.isFunctionLike(at) || ts.isClassLike(at))) {
      if (ts.isFunctionDeclaration(at) && at.name) locals.set(at.name.text, at);
      return;
    }
    if (ts.isVariableDeclaration(at) && ts.isIdentifier(at.name) && at.initializer) locals.set(at.name.text, at.initializer);
    if (ts.isReturnStatement(at) && at.expression) results.push(at.expression);
    ts.forEachChild(at, visit);
  };
  visit(node.body);
  return results.map((result) => (ts.isIdentifier(result) ? (locals.get(result.text) ?? result) : result));
}
