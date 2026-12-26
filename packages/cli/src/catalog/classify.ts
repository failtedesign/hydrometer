import type { Platform } from '../platforms.js';
import { typescript, type TS } from '../parse/typescript.js';
import type { ExportedName, ModuleReader, Target } from './exports.js';
import { calledFactory, factoryResults } from './factory.js';
import { componentName, normalSelector, parseSelector, selectorParts } from './selector.js';

/** What an export turned out to be. */
export type Verdict =
  /** `selector` is an Angular component's whole selector, when it has more than its name. */
  | { kind: 'component'; name: string; subcomponents?: string[]; selector?: string }
  /** An Angular directive: not a component, but one the user can choose to count. */
  | { kind: 'directive'; name: string; selector: string; className: string }
  /** Clearly not a component: a hook, a type, a constant, a service. Left out without a note. */
  | { kind: 'skip' }
  /** Might be a component. Left out, with a note asking the user to check. */
  | { kind: 'unsure'; reason: string };

const SKIP: Verdict = { kind: 'skip' };

/** PascalCase with at least one lowercase letter, so `Button` but not `useTheme` or `THEME`. */
export function isPascalCase(name: string): boolean {
  // A lowercase letter keeps constants such as API out; H1 to H6, a capital and digits, are headings.
  return /^[A-Z][A-Za-z0-9]*$/.test(name) && (/[a-z]/.test(name) || /^[A-Z]\d+$/.test(name));
}

/** Type names that mean "a React component". */
const REACT_COMPONENT_TYPES = new Set([
  'FC', 'FunctionComponent', 'VFC', 'VoidFunctionComponent', 'ComponentType', 'ComponentClass',
  'ForwardRefExoticComponent', 'MemoExoticComponent', 'NamedExoticComponent', 'ExoticComponent',
  'LazyExoticComponent', 'JSXElementConstructor', 'StyledComponent',
]);
/** Calls that return a React component. */
const REACT_COMPONENT_CALLS = new Set(['forwardRef', 'memo', 'lazy', 'observer', 'styled', 'createComponent']);
/** Types of a React export that renders: JSX.Element, ReactElement, ReactNode. */
const REACT_RENDER_TYPES = /\b(JSX\.Element|ReactElement|ReactNode|ReactPortal)\b/;
/** Types that mean "a Vue component". */
const VUE_COMPONENT_TYPES = /\b(DefineComponent|DefineSetupFnComponent|FunctionalComponent|ComponentOptions)\b/;

export function classify(platform: Platform, exported: ExportedName, reader: ModuleReader): Verdict {
  if (exported.typeOnly || exported.name === 'default') return SKIP;
  switch (platform) {
    case 'react':
    case 'react-native':
      return classifyReact(exported, reader);
    case 'vue':
      return classifyVue(exported, reader);
    case 'angular':
      return classifyAngular(exported);
    case 'web-components':
      return SKIP; // Web components come from the Custom Elements Manifest.
  }
}

function classifyReact(exported: ExportedName, reader: ModuleReader): Verdict {
  if (!isPascalCase(exported.name)) return SKIP;
  const verdict = reactTarget(exported.target, reader, 0);
  if (verdict.kind !== 'component') return verdict;
  return { kind: 'component', name: exported.name, ...subcomponentsOf(exported.target, verdict.subcomponents) };
}

/** Classifies a React declaration. `name` in the result is unused; the caller sets it. */
function reactTarget(target: Target, reader: ModuleReader, depth: number): Verdict {
  if (target.kind === 'unknown') return { kind: 'unsure', reason: `could not follow it: ${target.reason}` };
  if (target.kind === 'vue-file') return SKIP;
  if (depth > 5) return { kind: 'unsure', reason: 'it is an alias of an alias too many times over' };
  const ts = typescript();
  const node = target.node;
  const component: Verdict = { kind: 'component', name: '' };

  if (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    // Source rarely declares a return type; declarations always do, and then it must render.
    if (!node.type || REACT_RENDER_TYPES.test(node.type.getText())) return component;
    return { kind: 'unsure', reason: `it returns ${node.type.getText()}` };
  }
  if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
    const extendsComponent = (node.heritageClauses ?? []).some(
      (clause) =>
        clause.token === ts.SyntaxKind.ExtendsKeyword &&
        clause.types.some((t) => /Component$/.test(t.expression.getText())),
    );
    return extendsComponent ? component : SKIP;
  }
  if (ts.isEnumDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return SKIP;
  if (ts.isVariableDeclaration(node)) {
    if (node.type) return reactType(node.type, target.file, reader, depth);
    if (node.initializer) return reactExpression(node.initializer, target.file, reader, depth);
    return { kind: 'unsure', reason: 'it has neither a type nor a value' };
  }
  return reactExpression(node, target.file, reader, depth);
}

function reactExpression(expression: TS.Node, file: TS.SourceFile, reader: ModuleReader, depth: number): Verdict {
  const ts = typescript();
  const node = unwrap(expression);
  const component: Verdict = { kind: 'component', name: '' };
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isClassExpression(node)) {
    return reactTarget({ kind: 'declaration', node, file }, reader, depth);
  }
  if (ts.isTaggedTemplateExpression(node)) return component; // styled.button`...`
  if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) return SKIP;
  if (ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return SKIP;
  if (ts.isIdentifier(node)) return reactTarget(reader.resolveLocal(file, node.text).target, reader, depth + 1);
  if (ts.isCallExpression(node)) {
    const callee = lastName(node.expression);
    if (callee === 'createContext') return SKIP;
    if (callee === 'assign' && node.expression.getText() === 'Object.assign') {
      // Object.assign(Root, { Header, Body }): a component with subcomponents.
      const [root, ...parts] = node.arguments;
      if (!root) return { kind: 'unsure', reason: 'Object.assign has no arguments' };
      const verdict = reactExpression(root, file, reader, depth + 1);
      if (verdict.kind !== 'component') return verdict;
      const subcomponents = parts.flatMap((part) => (ts.isObjectLiteralExpression(part) ? propertyNames(part) : []));
      return { kind: 'component', name: '', subcomponents: subcomponents.filter(isPascalCase) };
    }
    if (callee && REACT_COMPONENT_CALLS.has(callee)) return component;
    // styled(Button)`...` is a tagged template; styled(Button)({...}) and HOCs end up here.
    if (callee && /^with[A-Z]/.test(callee)) return component;
    // A factory, such as createIcon(close): what it returns says what this is.
    const made = factoryVerdict(node, file, reader, depth);
    if (made) return made;
    return { kind: 'unsure', reason: `it is the result of calling ${node.expression.getText()}()` };
  }
  return { kind: 'unsure', reason: 'could not tell what kind of value it is' };
}

/**
 * What a factory call makes, from the factory's declared return type or else from what it
 * returns. Undefined when the factory can't be followed or what it makes isn't clear.
 */
function factoryVerdict(call: TS.CallExpression, file: TS.SourceFile, reader: ModuleReader, depth: number): Verdict | undefined {
  if (depth > 4) return undefined;
  const factory = calledFactory(call, file, reader);
  if (!factory) return undefined;
  if (factory.node.type) {
    const verdict = reactType(factory.node.type, factory.file, reader, depth + 1);
    return verdict.kind === 'unsure' ? undefined : verdict;
  }
  const verdicts = factoryResults(factory).map((result) => reactExpression(result, factory.file, reader, depth + 1));
  if (verdicts.length === 0) return undefined;
  if (verdicts.every((v) => v.kind === 'component')) return { kind: 'component', name: '' };
  if (verdicts.every((v) => v.kind === 'skip')) return SKIP;
  return undefined;
}

function reactType(type: TS.TypeNode, file: TS.SourceFile, reader: ModuleReader, depth: number): Verdict {
  const ts = typescript();
  const component: Verdict = { kind: 'component', name: '' };
  if (ts.isParenthesizedTypeNode(type)) return reactType(type.type, file, reader, depth);
  if (ts.isIntersectionTypeNode(type)) {
    // typeof ModalRoot & { Header: typeof ModalHeader }: the component, with its subcomponents.
    let base: Verdict | undefined;
    const subcomponents: string[] = [];
    for (const part of type.types) {
      if (ts.isTypeLiteralNode(part)) {
        for (const member of part.members) {
          if (member.name && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))) {
            if (isPascalCase(member.name.text)) subcomponents.push(member.name.text);
          }
        }
      } else {
        const verdict = reactType(part, file, reader, depth);
        if (verdict.kind === 'component' || !base) base = verdict;
      }
    }
    if (base?.kind !== 'component') return base ?? { kind: 'unsure', reason: 'its type has no component part' };
    return { kind: 'component', name: '', subcomponents };
  }
  if (ts.isTypeReferenceNode(type)) return reactTypeName(lastName(type.typeName), type);
  if (ts.isTypeQueryNode(type) && ts.isIdentifier(type.exprName)) {
    return reactTarget(reader.resolveLocal(file, type.exprName.text).target, reader, depth + 1);
  }
  if (ts.isImportTypeNode(type)) {
    // Declarations name a type the source didn't import as an import type:
    // import("react").ForwardRefExoticComponent<…>, or typeof import("./Button").Button.
    if (type.isTypeOf) return reactTarget(reader.resolveImportType(file, type), reader, depth + 1);
    return reactTypeName(type.qualifier && lastName(type.qualifier), type);
  }
  if (ts.isFunctionTypeNode(type) || ts.isConstructorTypeNode(type)) {
    return REACT_RENDER_TYPES.test(type.type.getText()) ? component : SKIP;
  }
  if (ts.isTypeLiteralNode(type)) {
    // A callable type literal: { (props: P): JSX.Element; displayName?: string }
    const call = type.members.find(ts.isCallSignatureDeclaration);
    if (call?.type && REACT_RENDER_TYPES.test(call.type.getText())) return component;
    return SKIP;
  }
  return { kind: 'unsure', reason: `its type is ${type.getText()}` };
}

/** A type named `FC<…>`, `React.FC<…>` or `import("react").FC<…>`: the name decides. */
function reactTypeName(name: string | undefined, type: TS.TypeNode): Verdict {
  if (name && REACT_COMPONENT_TYPES.has(name)) return { kind: 'component', name: '' };
  if (name === 'Context' || name === 'Provider' || name === 'Consumer') return SKIP;
  return { kind: 'unsure', reason: `its type is ${type.getText()}` };
}

/** Static subcomponents set after the declaration: `Card.Header = CardHeader`, or `static Header`. */
function subcomponentsOf(target: Target, found: string[] = []): { subcomponents?: string[] } {
  const names = [...found];
  if (target.kind === 'declaration') {
    const ts = typescript();
    const node = target.node;
    const localName =
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isVariableDeclaration(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
        ? node.name.text
        : undefined;
    if (localName) {
      for (const statement of target.file.statements) {
        if (!ts.isExpressionStatement(statement)) continue;
        const expression = statement.expression;
        if (
          ts.isBinaryExpression(expression) &&
          expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
          ts.isPropertyAccessExpression(expression.left) &&
          ts.isIdentifier(expression.left.expression) &&
          expression.left.expression.text === localName &&
          isPascalCase(expression.left.name.text)
        ) {
          names.push(expression.left.name.text);
        }
      }
    }
    if (ts.isClassDeclaration(node)) {
      for (const member of node.members) {
        const isStatic =
          ts.canHaveModifiers(member) && (ts.getModifiers(member) ?? []).some((m) => m.kind === ts.SyntaxKind.StaticKeyword);
        if (isStatic && member.name && ts.isIdentifier(member.name) && isPascalCase(member.name.text)) {
          names.push(member.name.text);
        }
      }
    }
  }
  const unique = [...new Set(names)];
  return unique.length > 0 ? { subcomponents: unique } : {};
}

function classifyVue(exported: ExportedName, reader: ModuleReader): Verdict {
  if (!isPascalCase(exported.name)) return SKIP;
  const verdict = vueTarget(exported.target, reader, 0);
  return verdict.kind === 'component' ? { kind: 'component', name: exported.name } : verdict;
}

function vueTarget(target: Target, reader: ModuleReader, depth: number): Verdict {
  if (target.kind === 'vue-file') return { kind: 'component', name: '' };
  if (target.kind === 'unknown') return { kind: 'unsure', reason: `could not follow it: ${target.reason}` };
  if (depth > 5) return { kind: 'unsure', reason: 'it is an alias of an alias too many times over' };
  const ts = typescript();
  const node = target.node;
  if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) return SKIP;
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) return SKIP;
  if (ts.isVariableDeclaration(node)) {
    if (node.type) {
      if (VUE_COMPONENT_TYPES.test(node.type.getText())) return { kind: 'component', name: '' };
      // A custom directive, such as v-focus, isn't a component.
      if (/^(?:import\(['"]vue['"]\)\.)?(ObjectDirective|FunctionDirective|Directive)\b/.test(node.type.getText())) return SKIP;
      // vue-tsc: declare const _default: typeof __VLS_export
      if (ts.isTypeQueryNode(node.type) && ts.isIdentifier(node.type.exprName)) {
        return vueTarget(reader.resolveLocal(target.file, node.type.exprName.text).target, reader, depth + 1);
      }
      // vue-tsc, for a component with slots: declare const _default: __VLS_WithTemplateSlots<typeof __VLS_component, ...>
      const wrapped = ts.isTypeReferenceNode(node.type) && /^__VLS_With/.test(node.type.typeName.getText()) ? node.type.typeArguments?.[0] : undefined;
      if (wrapped && ts.isTypeQueryNode(wrapped) && ts.isIdentifier(wrapped.exprName)) {
        return vueTarget(reader.resolveLocal(target.file, wrapped.exprName.text).target, reader, depth + 1);
      }
      return { kind: 'unsure', reason: `its type is ${node.type.getText()}` };
    }
    if (node.initializer) return vueExpression(node.initializer, target.file, reader, depth);
  }
  return vueExpression(node, target.file, reader, depth);
}

function vueExpression(expression: TS.Node, file: TS.SourceFile, reader: ModuleReader, depth: number): Verdict {
  const ts = typescript();
  const node = unwrap(expression);
  if (ts.isCallExpression(node)) {
    const callee = lastName(node.expression);
    if (callee === 'defineComponent' || callee === 'defineAsyncComponent') return { kind: 'component', name: '' };
    return { kind: 'unsure', reason: `it is the result of calling ${node.expression.getText()}()` };
  }
  if (ts.isIdentifier(node)) return vueTarget(reader.resolveLocal(file, node.text).target, reader, depth + 1);
  if (ts.isObjectLiteralExpression(node)) {
    // An options object is a component when it renders: it has a template, render or setup.
    const keys = propertyNames(node);
    return keys.some((k) => k === 'template' || k === 'render' || k === 'setup') ? { kind: 'component', name: '' } : SKIP;
  }
  return SKIP;
}

function classifyAngular(exported: ExportedName): Verdict {
  const target = exported.target;
  if (target.kind === 'unknown') {
    return /Component$/.test(exported.name)
      ? { kind: 'unsure', reason: `could not follow it: ${target.reason}` }
      : SKIP;
  }
  if (target.kind !== 'declaration') return SKIP;
  const ts = typescript();
  const node = target.node;
  if (!ts.isClassDeclaration(node)) return SKIP;

  const declared = decoratorSelector(node) ?? declarationSelector(node);
  if (declared === undefined) return SKIP; // A pipe, module, service or plain class.
  const { kind, selector } = declared;
  if (!selector || selectorParts(selector).some((part) => !parseSelector(part))) {
    return kind === 'Component' ? { kind: 'unsure', reason: selector ? `its selector "${selector}" can't be read` : 'it has no selector to read' } : SKIP;
  }
  // The catalog keeps the whole selector, so every element name and attribute in it is matched.
  const name = componentName(selector);
  const whole = normalSelector(selector);
  if (kind === 'Directive') return { kind: 'directive', name, selector: whole, className: exported.name };
  return { kind: 'component', name, ...(whole !== name ? { selector: whole } : {}) };
}

/** A component's or directive's selector, with which it is. An empty selector when it isn't a literal. */
type Declared = { kind: 'Component' | 'Directive'; selector: string };

/** The selector in `@Component({ selector: '...' })` or `@Directive(...)`, from source. */
function decoratorSelector(node: TS.ClassDeclaration): Declared | undefined {
  const ts = typescript();
  for (const decorator of ts.getDecorators(node) ?? []) {
    const call = decorator.expression;
    const kind = ts.isCallExpression(call) ? lastName(call.expression) : undefined;
    if (!ts.isCallExpression(call) || (kind !== 'Component' && kind !== 'Directive')) continue;
    const options = call.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options)) return { kind, selector: '' };
    for (const property of options.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        propertyName(property.name) === 'selector' &&
        (ts.isStringLiteral(property.initializer) || ts.isNoSubstitutionTemplateLiteral(property.initializer))
      ) {
        return { kind, selector: property.initializer.text };
      }
    }
    return { kind, selector: '' }; // No literal selector.
  }
  return undefined;
}

/**
 * The selector in built declarations: `static ɵcmp: i0.ɵɵComponentDeclaration<Cls, "ftng-button", ...>`,
 * or `static ɵdir: i0.ɵɵDirectiveDeclaration<Cls, "[ftngTooltip]", ...>` for a directive.
 */
function declarationSelector(node: TS.ClassDeclaration): Declared | undefined {
  const ts = typescript();
  for (const member of node.members) {
    const name = ts.isPropertyDeclaration(member) ? propertyName(member.name) : undefined;
    if (name !== 'ɵcmp' && name !== 'ɵdir') continue;
    const kind = name === 'ɵcmp' ? 'Component' : 'Directive';
    const type = (member as TS.PropertyDeclaration).type;
    if (!type || !ts.isTypeReferenceNode(type)) return { kind, selector: '' };
    const selector = type.typeArguments?.[1];
    if (selector && ts.isLiteralTypeNode(selector) && ts.isStringLiteral(selector.literal)) return { kind, selector: selector.literal.text };
    return { kind, selector: '' };
  }
  return undefined;
}

function unwrap(node: TS.Node): TS.Node {
  const ts = typescript();
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/** The last identifier of `a.b.c` or `a.b.c()`, or undefined. */
function lastName(node: TS.Node): string | undefined {
  const ts = typescript();
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isQualifiedName(node)) return node.right.text;
  if (ts.isCallExpression(node)) return lastName(node.expression); // styled(Button)(...)
  return undefined;
}

function propertyNames(object: TS.ObjectLiteralExpression): string[] {
  const ts = typescript();
  return object.properties.flatMap((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return [property.name.text];
    const name = property.name ? propertyName(property.name) : undefined;
    return name ? [name] : [];
  });
}

function propertyName(name: TS.PropertyName): string | undefined {
  const ts = typescript();
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isPrivateIdentifier(name)) return name.text;
  return undefined;
}
