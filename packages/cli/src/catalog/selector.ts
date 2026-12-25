/**
 * Angular selectors in the catalog. The catalog keeps a component's whole selector, such
 * as `ftng-badge, ftng-label`, and the results name the component by one part of it.
 */

/** An element selector on its own: `ftng-card`, but not `button[ftngButton]` or `[ftngTooltip]`. */
const ELEMENT = /^[a-zA-Z][\w-]*$/;

/** The parts of a selector list, trimmed: `'a, b'` → `['a', 'b']`. */
export function selectorParts(selector: string): string[] {
  return selector
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** The element names a selector list matches, in lowercase: `app-a` and `app-b` in `'app-a, app-b'`. */
export function elementNames(selector: string | undefined): string[] {
  if (!selector) return [];
  return selectorParts(selector)
    .filter((part) => ELEMENT.test(part))
    .map((part) => part.toLowerCase());
}

/**
 * The one name a component goes by in the results: the first element name in its selector, or else
 * the selector's first part. A name that isn't a selector list, such as React's `Modal.Header`, is
 * returned as it is, so any catalog name can be passed.
 */
export function componentName(selector: string): string {
  const parts = selectorParts(selector);
  if (parts.length < 2) return selector.trim();
  return parts.find((part) => ELEMENT.test(part))?.toLowerCase() ?? parts[0]!;
}

/** A selector as the catalog writes it: its parts, trimmed, joined with `, `. */
export function normalSelector(selector: string): string {
  return selectorParts(selector).join(', ');
}

/** One part of a selector list, parsed: `button[ftngButton]:not([disabled])`. */
export interface ParsedSelector {
  /** The element name, in lowercase, or undefined when any element matches. */
  element?: string;
  /** Attributes the element must have, as written, with the value each must have, if any. */
  attributes: { name: string; value?: string }[];
  /** Classes the element must have. */
  classes: string[];
  /** Selectors none of which the element may match. */
  not: ParsedSelector[];
}

/** Parses one part of a selector list, or undefined when it isn't a selector this reads. */
export function parseSelector(part: string): ParsedSelector | undefined {
  const parsed: ParsedSelector = { attributes: [], classes: [], not: [] };
  let rest = part.trim();
  const element = /^[a-zA-Z][\w-]*/.exec(rest);
  if (element) {
    parsed.element = element[0].toLowerCase();
    rest = rest.slice(element[0].length);
  }
  while (rest) {
    const attribute = /^\[\s*([^\s=\]]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*)?\]/.exec(rest);
    const cls = /^\.([\w-]+)/.exec(rest);
    const not = /^:not\(/.exec(rest);
    if (attribute) {
      const value = attribute[2] ?? attribute[3] ?? attribute[4];
      parsed.attributes.push({ name: attribute[1]!, ...(value !== undefined ? { value } : {}) });
      rest = rest.slice(attribute[0].length);
    } else if (cls) {
      parsed.classes.push(cls[1]!);
      rest = rest.slice(cls[0].length);
    } else if (not) {
      // The inner selector runs to the matching parenthesis.
      let depth = 1;
      let i = not[0].length;
      for (; i < rest.length && depth > 0; i++) {
        if (rest[i] === '(') depth++;
        else if (rest[i] === ')') depth--;
      }
      if (depth > 0) return undefined;
      const inner = selectorParts(rest.slice(not[0].length, i - 1)).map(parseSelector);
      if (inner.some((s) => !s)) return undefined;
      parsed.not.push(...(inner as ParsedSelector[]));
      rest = rest.slice(i);
    } else {
      return undefined;
    }
  }
  if (!parsed.element && parsed.attributes.length === 0 && parsed.classes.length === 0) return undefined;
  return parsed;
}

/** What a selector is matched against: an element's tag, attribute names with their static values, and classes. */
export interface SelectorTarget {
  tag: string;
  /** Every attribute name a selector can match, static or bound, with its value when it's static. */
  attributes: Map<string, string | undefined>;
  classes: Set<string>;
}

/** Whether an element matches one parsed selector, as Angular matches a component's selector. */
export function matchesSelector(selector: ParsedSelector, target: SelectorTarget): boolean {
  if (selector.element && selector.element !== target.tag.toLowerCase()) return false;
  for (const { name, value } of selector.attributes) {
    if (!target.attributes.has(name)) return false;
    if (value !== undefined && target.attributes.get(name) !== value) return false;
  }
  for (const cls of selector.classes) if (!target.classes.has(cls)) return false;
  return !selector.not.some((inner) => matchesSelector(inner, target));
}

/** Whether a selector list has a part that names attributes, so an element is matched by more than its tag. */
export function hasAttributeSelector(selector: string): boolean {
  return selectorParts(selector).some((part) => {
    const parsed = parseSelector(part);
    return parsed !== undefined && (parsed.attributes.length > 0 || parsed.classes.length > 0);
  });
}

/**
 * A tag-like name for a selector, for working out canonical names: the element name, or else the
 * first attribute in kebab case, so `button[ftngButton]` gives `ftng-button`. An attribute without
 * a value names the component better than one with, so `input[type=radio][bitRadio]` gives `bit-radio`.
 */
export function tagLikeName(selector: string): string {
  const parsed = parseSelector(selectorParts(selector)[0] ?? '');
  const attribute = (parsed?.attributes.find((a) => a.value === undefined) ?? parsed?.attributes[0])?.name;
  if (parsed?.element && (parsed.element.includes('-') || !attribute)) return parsed.element;
  if (!attribute) return selector;
  return attribute.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}
