import { readFile } from 'node:fs/promises';
import { command } from '../brand.js';
import { PLATFORMS, type Platform } from '../platforms.js';
import { JsonSyntaxError, parseJson, type JsonSource, type Location } from './json-source.js';
import { closest, findKeys } from './keys.js';

/** One entry under `platforms`: what to scan with one adapter. */
export interface ConfigEntry {
  /** The platform adapter to run. Defaults to the entry's name, which must then be a platform. */
  adapter?: Platform;
  packages?: string[];
  /** Patterns of files the entry covers, relative to the repo root. All files when left out. */
  paths?: string[];
  manifest?: string | string[];
  tagPrefix?: string;
  globalComponents?: string[];
}

/** The parts of the config a scan reads. Other keys are kept but not checked here. */
export interface ScanConfig {
  /** Entries by name. A name is a platform, or any valid name with an `adapter`. */
  platforms: Record<string, ConfigEntry>;
  designSystem?: { components?: string };
  scan?: { ignore?: string[] };
  /** The design system's tokens, for token coverage. */
  tokens?: TokensConfig;
}

export interface TokensConfig {
  /** DTCG JSON files, relative to the repo root. */
  files: string[];
  cssPrefix?: string;
  sassPrefix?: string;
  lessPrefix?: string;
  /** JavaScript modules the tokens are imported from, such as `@failte/tokens`. */
  modules?: string[];
}

/** A config that passed its checks, and anything worth telling the user about it. */
export interface LoadedConfig {
  config: ScanConfig;
  warnings: string[];
  /** Keys with a suggested replacement, which `config --fix` can apply. */
  fixes: KeyFix[];
}

/** A key, or an entry name, that most likely means another one. */
export interface KeyFix {
  /** Path of the object that holds the key. */
  parent: string[];
  from: string;
  to: string;
  /** The message that suggested it, with its location. */
  message: string;
  /** Where the key is in the file, when the config was read from text. */
  key?: Location['key'];
}

export interface CheckOptions {
  /** Report unknown keys as problems rather than warnings. */
  strict?: boolean;
  /** The parsed text, so messages can give the line and column. */
  source?: JsonSource;
}

/** A config that can't be used. `file` is the config's path as the user should see it. */
export class ConfigError extends Error {
  override name = 'ConfigError';
  constructor(
    readonly file: string,
    /** Each problem, starting with its location ("file:14:9: ", or "file: "). */
    readonly problems: string[],
    readonly fixes: KeyFix[] = [],
    /** Warnings found along with the problems, such as unknown keys. */
    readonly warnings: string[] = [],
  ) {
    super(
      problems.length === 1
        ? problems[0]!
        : `${file} has ${problems.length} problems:\n${problems.map((p) => `  - ${p.startsWith(`${file}: `) ? p.slice(file.length + 2) : p}`).join('\n')}`,
    );
  }
}

/** Lowercase letters, digits, hyphens and dots; starts with a letter, ends with a letter or digit; no "..". */
const ENTRY_NAME = /^[a-z](?:[a-z0-9.-]*[a-z0-9])?$/;

export function isValidEntryName(name: string): boolean {
  return ENTRY_NAME.test(name) && !name.includes('..');
}

/** A valid name close to an invalid one: "React Legacy" → "react-legacy". */
export function suggestEntryName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/-{2,}/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/[^a-z0-9]+$/, '');
  return cleaned || 'entry';
}

/** How messages name an entry: platforms.react, or platforms["react-v2.3.4"] when the name has a dot. */
export function entryPath(name: string): string {
  return name.includes('.') ? `platforms[${JSON.stringify(name)}]` : `platforms.${name}`;
}

function isPlatform(name: string): name is Platform {
  return (PLATFORMS as readonly string[]).includes(name);
}

/** The adapter an entry runs: its `adapter`, or its name. Only for checked configs. */
export function entryAdapter(name: string, entry: ConfigEntry): Platform {
  return entry.adapter ?? (name as Platform);
}

/** Reads and checks a config file. `shownAs` is how messages name the file. */
export async function loadConfig(path: string, shownAs: string, options: Omit<CheckOptions, 'source'> = {}): Promise<LoadedConfig> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new ConfigError(shownAs, [`${shownAs}: ${code === 'ENOENT' ? 'not found.' : `could not be read (${code}).`}`]);
  }
  return checkConfig(undefined, shownAs, { ...options, source: readSource(text, shownAs) });
}

/** Parses a config's text, turning a syntax error into a ConfigError with its line and column. */
export function readSource(text: string, shownAs: string): JsonSource {
  try {
    return parseJson(text);
  } catch (error) {
    if (!(error instanceof JsonSyntaxError)) throw error;
    const { line, column } = error.position;
    throw new ConfigError(shownAs, [`${shownAs}:${line}:${column}: is not valid JSON. ${error.message}`]);
  }
}

/** Where a message points: the key itself, or its value. */
type Anchor = { path: string[]; at: 'key' | 'value' };

/**
 * Checks what a scan needs from a parsed config, and reports every problem at once. Pass the
 * parsed object, or undefined with `options.source`.
 */
export function checkConfig(value: unknown, shownAs: string, options: CheckOptions = {}): LoadedConfig {
  const json = options.source ? options.source.value : value;
  const label = (anchor?: Anchor): string => {
    const location = anchor && options.source?.locate(anchor.path);
    const position = location && (anchor.at === 'key' ? (location.key ?? location.value) : location.value);
    return position ? `${shownAs}:${position.line}:${position.column}` : shownAs;
  };
  if (!isObject(json)) throw new ConfigError(shownAs, [`${label({ path: [], at: 'value' })}: must be a JSON object.`]);

  const problems: string[] = [];
  const warnings: string[] = [];
  const fixes: KeyFix[] = [];
  const problem = (message: string, anchor?: Anchor) => problems.push(`${label(anchor)}: ${message}`);

  const platforms = json.platforms;
  if (platforms === undefined) {
    problem('has no "platforms". Run init to write one.');
  } else if (!isObject(platforms)) {
    problem('"platforms" must be an object.', { path: ['platforms'], at: 'value' });
  } else if (Object.keys(platforms).length === 0) {
    problem('"platforms" has no entries.', { path: ['platforms'], at: 'value' });
  } else {
    const unused = PLATFORMS.filter((platform) => !Object.hasOwn(platforms, platform));
    for (const [name, entry] of Object.entries(platforms)) {
      for (const found of checkEntry(name, entry, unused)) {
        const anchor: Anchor = found.key
          ? { path: ['platforms', name, found.key], at: 'value' }
          : { path: ['platforms', name], at: 'key' };
        problem(found.message, anchor);
        if (found.rename) {
          fixes.push({ parent: ['platforms'], from: name, to: found.rename, message: `${label(anchor)}: ${found.message}` });
        }
      }
    }
  }

  const ignore = isObject(json.scan) ? json.scan.ignore : undefined;
  if (ignore !== undefined && !isStringArray(ignore)) {
    problem('scan.ignore must be a list of strings.', { path: ['scan', 'ignore'], at: 'value' });
  }

  if (json.tokens !== undefined) {
    const tokens = json.tokens;
    const at = (key?: string): Anchor => ({ path: key ? ['tokens', key] : ['tokens'], at: 'value' });
    if (!isObject(tokens)) problem('"tokens" must be an object with "files".', at());
    else {
      if (tokens.files === undefined) problem('tokens needs "files": the design tokens files, such as node_modules/@failte/tokens/tokens.json.', at());
      else if (!isStringArray(tokens.files) || tokens.files.length === 0) problem('tokens.files must be a list of paths to DTCG files.', at('files'));
      if (tokens.modules !== undefined && (!isStringArray(tokens.modules) || tokens.modules.length === 0)) {
        problem('tokens.modules must be a list of module names, such as ["@failte/tokens"].', at('modules'));
      }
      const prefixes = [
        ['cssPrefix', '--', '--failte-'],
        ['sassPrefix', '$', '$failte-'],
        ['lessPrefix', '@', '@failte-'],
      ] as const;
      for (const [key, sigil, example] of prefixes) {
        const value = tokens[key];
        if (value !== undefined && (typeof value !== 'string' || !value.startsWith(sigil))) {
          problem(`tokens.${key} must start with ${sigil}, such as ${JSON.stringify(example)}.`, at(key));
        }
      }
    }
  }

  const keys = findKeys(json);
  for (const unknown of keys.unknown) {
    const anchor: Anchor = { path: [...unknown.parent, unknown.key], at: 'key' };
    const owner = unknown.parent.length === 0 ? '' : `${keyPath(unknown.parent)} `;
    const suggestion = closest(unknown.key, unknown.candidates);
    const hint = suggestion ? ` Did you mean ${JSON.stringify(suggestion)}?` : '';
    const message = options.strict
      ? `${owner}has an unknown key ${JSON.stringify(unknown.key)}.${hint}`
      : `${owner}has an unknown key ${JSON.stringify(unknown.key)}, which is ignored.${hint}`;
    if (options.strict) problem(message, anchor);
    else warnings.push(`${label(anchor)}: ${message}`);
    if (suggestion) fixes.push({ parent: unknown.parent, from: unknown.key, to: suggestion, message: `${label(anchor)}: ${message}` });
  }

  for (const fix of fixes) {
    const key = options.source?.locate([...fix.parent, fix.from])?.key;
    if (key) fix.key = key;
  }
  if (problems.length > 0) throw new ConfigError(shownAs, problems, fixes, warnings);
  return { config: json as unknown as ScanConfig, warnings, fixes };
}

/** How to apply a config's suggestions, or '' when it has none. `file` is the path to pass. */
export function fixHint(fixes: KeyFix[], file: string): string {
  if (fixes.length === 0) return '';
  const arg = /^[\w./@-]+$/.test(file) ? file : JSON.stringify(file);
  return `To use the suggestion${fixes.length === 1 ? '' : 's'}, run: ${command} config ${arg} --fix`;
}

/** How messages name a place in the config: platforms.react.paths, or platforms["react-v2.3.4"].paths. */
export function keyPath(path: string[]): string {
  if (path[0] === 'platforms' && path[1] !== undefined) return [entryPath(path[1]), ...path.slice(2)].join('.');
  return path.join('.');
}

interface EntryProblem {
  message: string;
  /** The entry's key the problem is about; the entry's name when left out. */
  key?: string;
  /** A platform name the entry most likely meant. */
  rename?: string;
}

function checkEntry(name: string, entry: unknown, unusedPlatforms: Platform[]): EntryProblem[] {
  const at = entryPath(name);
  if (!isValidEntryName(name)) {
    return [
      {
        message:
          `${JSON.stringify(name)} isn't a valid entry name. Use lowercase letters, digits, hyphens and dots, ` +
          `starting with a letter, such as ${JSON.stringify(suggestEntryName(name))}.`,
      },
    ];
  }
  if (!isObject(entry)) return [{ message: `${at} must be an object.` }];

  const problems: EntryProblem[] = [];
  const adapter = entry.adapter;
  if (adapter !== undefined && (typeof adapter !== 'string' || !isPlatform(adapter))) {
    const meant = typeof adapter === 'string' ? closest(adapter, PLATFORMS) : undefined;
    problems.push({
      message: `${at}.adapter must be one of: ${PLATFORMS.join(', ')}.${meant ? ` Did you mean "${meant}"?` : ''}`,
      key: 'adapter',
    });
  } else if (isPlatform(name) && adapter !== undefined && adapter !== name) {
    problems.push({
      message:
        `${at} uses the ${adapter} adapter, but ${name} is a platform name. ` +
        `Give the entry another name, such as "${name}-${adapter}", or remove "adapter".`,
    });
  } else if (!isPlatform(name) && adapter === undefined) {
    const meant = closest(name, unusedPlatforms);
    problems.push(
      meant
        ? {
            message:
              `${at} needs an "adapter", because ${name} is not a platform. ` +
              `Did you mean "${meant}"? Otherwise, set "adapter" to one of: ${PLATFORMS.join(', ')}.`,
            rename: meant,
          }
        : { message: `${at} needs an "adapter", because ${name} is not a platform. Use one of: ${PLATFORMS.join(', ')}.` },
    );
  }

  for (const key of ['packages', 'paths', 'globalComponents'] as const) {
    if (entry[key] !== undefined && !isStringArray(entry[key])) problems.push({ message: `${at}.${key} must be a list of strings.`, key });
  }
  if (entry.manifest !== undefined && typeof entry.manifest !== 'string' && !isStringArray(entry.manifest)) {
    problems.push({ message: `${at}.manifest must be a path or a list of paths.`, key: 'manifest' });
  }
  if (entry.tagPrefix !== undefined && typeof entry.tagPrefix !== 'string') {
    problems.push({ message: `${at}.tagPrefix must be a string.`, key: 'tagPrefix' });
  }
  const hasPackages = isStringArray(entry.packages) && entry.packages.length > 0;
  if (!hasPackages && entry.manifest === undefined) {
    problems.push({ message: `${at} needs "packages" or "manifest".` });
  }
  return problems;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}
