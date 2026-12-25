import type { Diagnostic } from 'ds-scanner-contract';
import type { ParseError } from './typescript.js';

/** The end of every syntax-error warning, which is how the core recognizes them. */
const SYNTAX_ENDING = 'Instances in this file are counted but may be incomplete.';
const UNREADABLE_ENDING = ', so it was skipped.';
const MARKUP_ENDING = "This isn't a syntax error, but instances in this file may be misread.";

/**
 * The one warning for a file with syntax errors, at its earliest error:
 * `<file>:<line>:<column>: <parser message> (<n> syntax errors). Instances in this file are counted but may be incomplete.`
 */
export function syntaxErrorWarning(file: string, errors: readonly ParseError[]): Diagnostic {
  const first = errors[0]!;
  const count = `${errors.length} syntax error${errors.length === 1 ? '' : 's'}`;
  return {
    level: 'warning',
    message: `${file}:${first.line}:${first.column}: ${first.message} (${count}). ${SYNTAX_ENDING}`,
    file,
    line: first.line,
    column: first.column,
  };
}

/**
 * The one warning for a file with markup the framework accepts but the scanner may misread, at its
 * earliest problem:
 * `<file>:<line>:<column>: Element "div" is missing its end tag. (1 markup problem). This isn't a syntax error, but instances in this file may be misread.`
 */
export function markupWarning(file: string, problems: readonly ParseError[]): Diagnostic {
  const first = problems[0]!;
  const count = `${problems.length} markup problem${problems.length === 1 ? '' : 's'}`;
  return {
    level: 'warning',
    message: `${file}:${first.line}:${first.column}: ${first.message} (${count}). ${MARKUP_ENDING}`,
    file,
    line: first.line,
    column: first.column,
  };
}

/** A file's warnings for its errors: one for its syntax errors and one for its markup problems, each when it has any. */
export function parseErrorWarnings(file: string, errors: readonly ParseError[]): Diagnostic[] {
  const syntax = errors.filter((e) => !e.markup);
  const markup = errors.filter((e) => e.markup);
  return [...(syntax.length ? [syntaxErrorWarning(file, syntax)] : []), ...(markup.length ? [markupWarning(file, markup)] : [])];
}

export function isMarkupWarning(d: Diagnostic): boolean {
  return d.level === 'warning' && d.file !== undefined && d.message.endsWith(MARKUP_ENDING);
}

/** The warning for a file that can't be read: `<file>: <reason>, so it was skipped.` */
export function unreadableWarning(file: string, reason: string): Diagnostic {
  return { level: 'warning', message: `${file}: ${reason}${UNREADABLE_ENDING}`, file };
}

export function isSyntaxErrorWarning(d: Diagnostic): boolean {
  return d.level === 'warning' && d.file !== undefined && d.message.endsWith(SYNTAX_ENDING);
}

export function isUnreadableWarning(d: Diagnostic): boolean {
  return d.level === 'warning' && d.file !== undefined && d.line === undefined && d.message.endsWith(UNREADABLE_ENDING);
}

/**
 * The one warning for a Vue file whose template isn't read:
 * `<file>: the template is written in pug, so its tags aren't counted.` or
 * `<file>: the template is loaded from ./card.html, so its tags aren't counted.`
 */
export function templateNotReadWarning(file: string, notRead: { lang: string } | { src: string }): Diagnostic {
  const why = 'lang' in notRead ? `is written in ${notRead.lang}` : `is loaded from ${notRead.src || 'another file'}`;
  return { level: 'warning', message: `${file}: the template ${why}, so its tags aren't counted.`, file };
}

/**
 * The one warning for a Vue file with script blocks that aren't read:
 * `<file>: the script is written in coffee, so its imports aren't read.`
 */
export function scriptNotReadWarning(file: string, langs: readonly string[]): Diagnostic {
  const unique = [...new Set(langs)].join(' and ');
  const what = langs.length === 1 ? 'the script is' : `${langs.length} scripts are`;
  return { level: 'warning', message: `${file}: ${what} written in ${unique}, so ${langs.length === 1 ? 'its' : 'their'} imports aren't read.`, file };
}

/** The frameworks whose unmatched tags are counted as unresolved, with their wording and hint. */
const UNMATCHED = {
  vue: {
    reason: "isn't imported or registered",
    hint: "If it's a design system component registered by a plugin, add it to globalComponents.",
  },
  angular: {
    reason: "doesn't match a component",
    hint: "If it's a design system component, add it to ds-components.json for this entry.",
  },
  'web-components': {
    reason: "starts with the design system's tag prefix but isn't in its manifest",
    hint: "If it's a design system component, add it to the manifest or to ds-components.json for this entry.",
  },
} as const;
export type UnmatchedFramework = keyof typeof UNMATCHED;

const UNMATCHED_PATTERN = new RegExp(
  `^(.+?):(\\d+):(\\d+): <([^>]+)> (${Object.values(UNMATCHED).map((u) => u.reason).join('|')}), so its (\\d+) uses? (?:is|are) counted as unresolved\\.`,
);

/**
 * The warning for a component tag that matches nothing, at its first use, as in Vue:
 * `<file>:<line>:<column>: <RouterLink> isn't imported or registered, so its 12 uses are counted as unresolved. ...`
 * in Angular: `<file>:<line>:<column>: <x-chart> doesn't match a component, so its 1 use is counted as unresolved. ...`
 * or in web components: `<file>:<line>:<column>: <failte-buton> starts with the design system's tag prefix but isn't in its manifest, so ...`
 */
export function unmatchedTagWarning(
  framework: UnmatchedFramework,
  file: string,
  line: number,
  column: number,
  tag: string,
  uses: number,
): Diagnostic {
  const { reason, hint } = UNMATCHED[framework];
  const counted = uses === 1 ? 'its 1 use is' : `its ${uses} uses are`;
  return { level: 'warning', message: `${file}:${line}:${column}: <${tag}> ${reason}, so ${counted} counted as unresolved. ${hint}`, file, line, column };
}

/** The Vue warning: see `unmatchedTagWarning`. */
export function unregisteredTagWarning(file: string, line: number, column: number, tag: string, uses: number): Diagnostic {
  return unmatchedTagWarning('vue', file, line, column, tag, uses);
}

/** The framework, tag and number of uses an unmatched-tag warning gives, or undefined for any other diagnostic. */
export function unmatchedTag(d: Diagnostic): { framework: UnmatchedFramework; tag: string; uses: number } | undefined {
  const match = d.level === 'warning' ? UNMATCHED_PATTERN.exec(d.message) : null;
  if (!match) return undefined;
  const framework = (Object.keys(UNMATCHED) as UnmatchedFramework[]).find((f) => UNMATCHED[f].reason === match[5])!;
  return { framework, tag: match[4]!, uses: Number(match[6]) };
}

/** How a framework names a tag for counting it once: Vue by PascalCase, Angular and web components as written, in lowercase. */
export function tagKey(framework: UnmatchedFramework, tag: string): string {
  return framework === 'vue' ? pascalCase(tag) : tag.toLowerCase();
}

/** `failte-modal` and `FailteModal` → `FailteModal`; `DS.card` → `DS.Card`. How Vue matches a tag to a name. */
export function pascalCase(tag: string): string {
  return tag
    .split('.')
    .map((part) => part.replace(/-+(\w)/g, (_, c: string) => c.toUpperCase()).replace(/^\w/, (c) => c.toUpperCase()))
    .join('.');
}

/**
 * Merges the unmatched-tag warnings of each entry into one per tag, at its first use, with the
 * uses of every file added up. Every other diagnostic is kept as it is.
 */
export function mergeUnmatchedTagWarnings(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  const merged = new Map<string, { at: number; first: Diagnostic; framework: UnmatchedFramework; tag: string; uses: number }>();
  for (const d of diagnostics) {
    const found = unmatchedTag(d);
    if (!found) {
      out.push(d);
      continue;
    }
    const key = `${d.entry ?? ''}\0${found.framework}\0${tagKey(found.framework, found.tag)}`;
    const earlier = merged.get(key);
    if (!earlier) {
      merged.set(key, { at: out.length, first: d, ...found });
      out.push(d);
      continue;
    }
    earlier.uses += found.uses;
    if (comparePosition(d, earlier.first) < 0) {
      earlier.first = d;
      earlier.tag = found.tag;
    }
  }
  for (const { at, first, framework, tag, uses } of merged.values()) {
    const { message: _message, ...rest } = first;
    out[at] = { ...rest, ...unmatchedTagWarning(framework, first.file!, first.line!, first.column!, tag, uses) };
  }
  return out;
}

function comparePosition(a: Diagnostic, b: Diagnostic): number {
  const fa = a.file ?? '';
  const fb = b.file ?? '';
  return (fa < fb ? -1 : fa > fb ? 1 : 0) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0);
}

/**
 * The warning for an Angular component whose `template` or `templateUrl` isn't a plain string, at its decorator:
 * `<file>:<line>:<column>: the template of app-page isn't a plain string, so its tags aren't counted.`
 */
export function componentTemplateNotReadWarning(file: string, line: number, column: number, name: string): Diagnostic {
  return { level: 'warning', message: `${file}:${line}:${column}: the template of ${name} isn't a plain string, so its tags aren't counted.`, file, line, column };
}
