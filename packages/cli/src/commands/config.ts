import { existsSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { command } from '../brand.js';
import { ConfigError, checkConfig, fixHint, readSource, type KeyFix, type LoadedConfig } from '../config/config.js';
import { CONFIG_FILE } from '../constants.js';
import { UsageError } from '../errors.js';
import type { Io } from '../io.js';
import { shownPath } from '../shown-path.js';

export const configHelp = `Usage: ${command} config [file | folder] [options]

Checks a config file, as scan does, and reports each mistake with its line and column.
Defaults to ${CONFIG_FILE} in the current folder. In a terminal, it asks whether to
replace each unknown key that has a suggestion, or keep it as typed.

Options:
  --fix       Replace every key that has a suggestion, without asking.
  --strict    Count unknown keys as problems.
  -h, --help  Show this help.

Exit codes: 0 when the config can be used, 1 when it has problems or for a usage error.
`;

export interface ConfigOptions {
  target: string;
  fix: boolean;
  strict: boolean;
  help: boolean;
}

export function parseConfigArgs(args: string[]): ConfigOptions {
  const options: ConfigOptions = { target: '.', fix: false, strict: false, help: false };
  let targets = 0;
  for (const arg of args) {
    if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--fix') options.fix = true;
    else if (arg === '--strict') options.strict = true;
    else if (arg.startsWith('-')) throw new UsageError(`Unknown option for config: ${arg}\n\n${configHelp}`);
    else {
      if (++targets > 1) throw new UsageError(`config checks one file at a time.\n\n${configHelp}`);
      options.target = arg;
    }
  }
  return options;
}

export async function runConfig(args: string[], io: Io): Promise<number> {
  const options = parseConfigArgs(args);
  if (options.help) {
    io.stdout.write(configHelp);
    return 0;
  }
  const isFolder = existsSync(options.target) && statSync(options.target).isDirectory();
  const shownAs = isFolder ? shownPath(options.target, [CONFIG_FILE]) : options.target;
  if (!existsSync(shownAs)) {
    throw new UsageError(
      isFolder ? `No ${CONFIG_FILE} in ${options.target === '.' ? 'this folder' : options.target}. Run init to write one.` : `${shownAs}: not found.`,
    );
  }

  let text = await readFile(shownAs, 'utf8');
  const first = check(text, shownAs, options.strict);
  if ('syntax' in first) {
    io.stderr.write(`${first.syntax}\n`);
    return 1;
  }

  const fixes = distinct(first.fixes);
  const chosen = options.fix ? fixes : io.interactive ? await ask(io, fixes) : [];
  if (chosen.length > 0) {
    text = replaceKeys(text, chosen);
    await writeFile(shownAs, text);
    const changes = chosen.map((fix) => `${JSON.stringify(fix.from)} → ${JSON.stringify(fix.to)}`).join(', ');
    io.stdout.write(`Replaced ${chosen.length} key${chosen.length === 1 ? '' : 's'} in ${shownAs}: ${changes}.\n\n`);
  }

  const result = chosen.length > 0 ? check(text, shownAs, options.strict) : first;
  if ('syntax' in result) throw new Error(`Replacing keys broke ${shownAs}: ${result.syntax}`);
  // Offer the command only when nothing was asked: a person who kept a key chose to keep it.
  const hint = !options.fix && !io.interactive ? fixHint(result.fixes, shownAs) : '';
  if (result.error) {
    io.stderr.write(`${result.error.message}\n`);
    for (const warning of result.error.warnings) io.stderr.write(`Warning: ${warning}\n`);
    if (hint) io.stderr.write(`${hint}\n`);
    return 1;
  }
  for (const warning of result.loaded.warnings) io.stdout.write(`Warning: ${warning}\n`);
  if (hint) io.stdout.write(`${hint}\n`);
  const warnings = result.loaded.warnings.length;
  io.stdout.write(
    `${warnings > 0 ? '\n' : ''}${shownAs} can be used${warnings > 0 ? `, with ${warnings} warning${warnings === 1 ? '' : 's'}` : ''}.\n`,
  );
  return 0;
}

type Checked =
  | { syntax: string }
  | { error: ConfigError; fixes: KeyFix[]; loaded?: undefined }
  | { error?: undefined; loaded: LoadedConfig; fixes: KeyFix[] };

function check(text: string, shownAs: string, strict: boolean): Checked {
  let source;
  try {
    source = readSource(text, shownAs);
  } catch (error) {
    if (error instanceof ConfigError) return { syntax: error.message };
    throw error;
  }
  try {
    const loaded = checkConfig(undefined, shownAs, { source, strict });
    return { loaded, fixes: loaded.fixes };
  } catch (error) {
    if (error instanceof ConfigError) return { error, fixes: error.fixes };
    throw error;
  }
}

/** Fixes with a location, and only the first that would give one object the same key twice. */
function distinct(fixes: KeyFix[]): KeyFix[] {
  const seen = new Set<string>();
  return fixes.filter((fix) => {
    const id = JSON.stringify([...fix.parent, fix.to]);
    if (!fix.key || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

async function ask(io: Io, fixes: KeyFix[]): Promise<KeyFix[]> {
  if (fixes.length === 0) return [];
  const rl = createInterface({ input: io.stdin, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const chosen: KeyFix[] = [];
  try {
    for (const fix of fixes) {
      io.stdout.write(`${fix.message}\n`);
      for (;;) {
        io.stdout.write(`Replace ${JSON.stringify(fix.from)} with ${JSON.stringify(fix.to)}? [Y/n] `);
        const next = await lines.next();
        // No more input: keep the rest as typed.
        if (next.done) return chosen;
        const answer = String(next.value).trim().toLowerCase();
        if (answer === '' || answer === 'y' || answer === 'yes') chosen.push(fix);
        else if (answer !== 'n' && answer !== 'no') {
          io.stdout.write('Answer y to replace it, or n to keep it as typed.\n');
          continue;
        }
        io.stdout.write('\n');
        break;
      }
    }
    return chosen;
  } finally {
    rl.close();
  }
}

/** Replaces only the keys' text, so the rest of the file keeps its formatting. */
function replaceKeys(text: string, fixes: KeyFix[]): string {
  let result = text;
  for (const fix of [...fixes].sort((a, b) => b.key!.offset - a.key!.offset)) {
    const { offset, length } = fix.key!;
    result = result.slice(0, offset) + JSON.stringify(fix.to) + result.slice(offset + length);
  }
  return result;
}
