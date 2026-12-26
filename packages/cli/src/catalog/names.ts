/**
 * Canonical names: the name a component goes by on every platform. Each package's prefix is
 * removed only when it is clear, so `FailteButton`, `ftng-button` and `failte-button` all
 * become `Button`. When it isn't clear, the whole name is kept and a note says so.
 */

export interface BareNames {
  /** Each component name, mapped to its name without the package's prefix, in PascalCase. */
  bare: Map<string, string>;
  /** Set when the prefix could not be told; the names were kept whole. */
  note?: string;
  /** The prefix that was removed from every name, such as `ftng-` or `Failte`, when there was one. */
  prefix?: string;
}

/** Words of the npm scope: ["failte"] for @failte/ds-vue. */
export function scopeWords(packageName: string): string[] {
  const match = /^@([^/]+)\//.exec(packageName);
  return match ? match[1]!.toLowerCase().split(/[-_.]/).filter((w) => w.length >= 2) : [];
}

/** "text-field" → "TextField". */
export function kebabToPascal(name: string): string {
  return name
    .split('-')
    .filter(Boolean)
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');
}

/** "FailteTextField" → ["Failte", "Text", "Field"]; "UIButton" → ["UI", "Button"]. */
export function pascalWords(name: string): string[] {
  return name.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
}

/** Bare names for custom element tags and Angular selectors, such as `ftng-button`. */
export function bareTagNames(packageName: string, tags: string[], known?: string): BareNames {
  const firstSegment = (tag: string) => tag.slice(0, tag.indexOf('-'));
  const scope = scopeWords(packageName);
  const segments = new Set(tags.map(firstSegment));
  const [only] = segments;

  let prefix: string | undefined;
  let note: string | undefined;
  if (known && tags.length > 0 && tags.every((tag) => tag.startsWith(known) && tag.length > known.length)) {
    // Another entry point of the package has this prefix, so these names have it too.
    prefix = known;
  } else if (tags.length >= 2 && segments.size === 1) {
    prefix = `${only}-`;
  } else if (tags.length === 1 && only && scope.includes(only.toLowerCase())) {
    prefix = `${only}-`;
  } else if (tags.length === 1) {
    note = `${packageName} has one component, ${tags[0]}, so its prefix can't be told; its canonical name keeps the whole tag.`;
  } else {
    note = `The tags in ${packageName} don't share a prefix, so their canonical names keep the whole tag.`;
  }

  const bare = new Map<string, string>();
  for (const tag of tags) {
    const rest = prefix && tag.startsWith(prefix) && tag.length > prefix.length ? tag.slice(prefix.length) : tag;
    bare.set(tag, kebabToPascal(rest));
  }
  return { bare, ...(note && { note }), ...(prefix && { prefix }) };
}

/** Bare names for PascalCase components, such as `FailteButton` or `Button`. */
export function barePascalNames(packageName: string, names: string[], known?: string): BareNames {
  const scope = scopeWords(packageName);
  const words = new Map(names.map((name) => [name, pascalWords(name)]));
  const bare = new Map<string, string>();
  let note: string | undefined;

  // A shared first word is a prefix when every name has more words after it and there are
  // enough names to be sure. Two names that share one could be a prefix or a coincidence.
  const firstWords = new Set(names.map((name) => words.get(name)![0]));
  const allMultiWord = names.every((name) => words.get(name)!.length > 1);
  const [shared] = firstWords;
  let commonPrefix: string | undefined;
  if (known && names.length > 0 && allMultiWord && firstWords.size === 1 && shared === known) {
    // Another entry point of the package has this prefix, so these names have it too.
    commonPrefix = known;
  } else if (firstWords.size === 1 && allMultiWord && shared) {
    if (names.length >= 3 || scope.includes(shared.toLowerCase())) {
      commonPrefix = shared;
    } else if (names.length === 2) {
      note = `${names.join(' and ')} in ${packageName} may share the prefix "${shared}"; their canonical names keep it.`;
    }
  }

  for (const name of names) {
    const parts = words.get(name)!;
    const first = parts[0]!;
    // The scope's name as a first word is a prefix on its own: FailteButton in @failte/ds-vue.
    const strip = parts.length > 1 && (first === commonPrefix || scope.includes(first.toLowerCase()));
    bare.set(name, strip ? parts.slice(1).join('') : name);
  }
  return { bare, ...(note && { note }), ...(commonPrefix && { prefix: commonPrefix }) };
}
