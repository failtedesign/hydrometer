import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brand } from '../brand.js';
import { UsageError } from '../errors.js';
import type { Io } from '../io.js';
import * as api from './api.js';
import { EXTENSION_CONTRACT_VERSION, type Extension, type ExtensionCommand, type ExtensionFactory, type ExtensionFlag, type FlagValues } from './contract.js';

/** Set to `off` to run without any extension installed, as tests of the free CLI do. */
export const EXTENSIONS_ENV = 'DS_SCANNER_EXTENSIONS';

/** An extension the CLI won't load, because its contract version doesn't match. */
export class ExtensionRefusedError extends UsageError {
  override name = 'ExtensionRefusedError';
}

let active: Extension | undefined;
let chosen = false;

/** The extension in use, if any. */
export function currentExtension(): Extension | undefined {
  return active;
}

/** Uses this extension, or none, from now on, instead of looking for one. For tests. */
export function useExtension(extension: Extension | undefined): void {
  active = extension;
  chosen = extension !== undefined;
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Compares an extension's contract version with the CLI's. A different major version, or one that
 * isn't semver, is refused, with what to install. A newer minor version runs, with a warning.
 */
export function checkExtensionVersion(name: string, version: unknown, cli = EXTENSION_CONTRACT_VERSION): { accepted: boolean; message?: string } {
  const [, cliMajor = '', cliMinor = ''] = SEMVER.exec(cli) ?? [];
  const match = typeof version === 'string' ? SEMVER.exec(version) : null;
  if (!match) {
    return {
      accepted: false,
      message: `${name}'s extension contract version, ${JSON.stringify(version)}, isn't a version like ${cli}, so it can't be checked. This version of ${brand.name} implements extension contract ${cli}.`,
    };
  }
  const [, major = '', minor = ''] = match;
  if (major !== cliMajor) {
    const fix =
      Number(major) > Number(cliMajor)
        ? `Upgrade ${brand.name} to a version that implements extension contract ${major}.x, or install a version of ${name} written for ${cliMajor}.x.`
        : `Install a version of ${name} written for extension contract ${cliMajor}.x.`;
    return {
      accepted: false,
      message: `${name} was written for extension contract ${version as string}, and this version of ${brand.name} implements ${cli}. ${fix}`,
    };
  }
  if (Number(minor) > Number(cliMinor)) {
    return {
      accepted: true,
      message: `${name} was written for extension contract ${version as string}, newer than this version of ${brand.name}'s ${cli}. It runs, but upgrade ${brand.name} to use all of it.`,
    };
  }
  return { accepted: true };
}

/** Checks an extension made from a factory, and returns it with any warning. Throws ExtensionRefusedError when its version doesn't match. */
export function activate(factory: ExtensionFactory, shownAs: string): { extension: Extension; warning?: string } {
  const extension = factory(api);
  const check = checkExtensionVersion(extension.name || shownAs, extension.extensionContract);
  if (!check.accepted) throw new ExtensionRefusedError(check.message!);
  return { extension, ...(check.message ? { warning: check.message } : {}) };
}

/**
 * Where the extension package is installed: beside the project, in the current folder or above it,
 * or beside the CLI, as a global install puts it. Undefined when it isn't installed. Never uses the network.
 */
export function findExtension(cwd = process.cwd(), cliFrom = import.meta.url): string | undefined {
  for (const from of [join(cwd, 'package.json'), cliFrom]) {
    try {
      return createRequire(from).resolve(brand.proPackage);
    } catch {
      // Not installed there.
    }
  }
  return undefined;
}

/**
 * Loads the installed extension, once, unless one was chosen with useExtension or extensions are
 * turned off. A warning about its version goes to stderr.
 */
export async function loadExtension(io: Io, env = process.env): Promise<Extension | undefined> {
  if (chosen) return active;
  chosen = true;
  if (env[EXTENSIONS_ENV] === 'off') return undefined;
  const path = findExtension();
  if (!path) return undefined;
  const loaded = (await import(pathToFileURL(path).href)) as { default?: unknown };
  if (typeof loaded.default !== 'function') {
    throw new ExtensionRefusedError(`${brand.proPackage} is installed, but it isn't an extension this version of ${brand.name} can load: its default export isn't a function. Reinstall it.`);
  }
  const { extension, warning } = activate(loaded.default as ExtensionFactory, brand.proPackage);
  if (warning) io.stderr.write(`Warning: ${warning}\n`);
  active = extension;
  return active;
}

/** The flags the extension in use adds to a command. */
export function extensionFlags(name: ExtensionCommand): ExtensionFlag[] {
  return active?.flags?.[name] ?? [];
}

/**
 * Reads one of the extension's flags for a command at args[i], as `--flag value` or `--flag=value`.
 * Returns the index of the last argument used, or undefined when args[i] isn't one of them.
 */
export function readExtensionFlag(name: ExtensionCommand, args: readonly string[], i: number, into: FlagValues, help = ''): number | undefined {
  const arg = args[i]!;
  for (const flag of extensionFlags(name)) {
    const key = flag.name.replace(/^-+/, '');
    const missing = () => new UsageError(`${flag.needs ?? `${flag.name} needs a value.`}${help ? `\n\n${help}` : ''}`);
    if (flag.value === undefined) {
      if (arg !== flag.name) continue;
      into[key] = true;
      return i;
    }
    if (arg === flag.name) {
      // The next flag isn't taken as the value.
      const value = args[i + 1];
      if (!value || value.startsWith('-')) throw missing();
      into[key] = value;
      return i + 1;
    }
    if (arg.startsWith(`${flag.name}=`)) {
      const value = arg.slice(flag.name.length + 1);
      if (!value) throw missing();
      into[key] = value;
      return i;
    }
  }
  return undefined;
}

/** The extension's flags for a command, as lines for its help, or '' when it adds none. */
export function extensionFlagHelp(name: ExtensionCommand, column: number): string {
  const flags = extensionFlags(name);
  if (flags.length === 0) return '';
  const shown = flags.map((f) => (f.value ? `${f.name} <${f.value}>` : f.name));
  // Aligned with the command's own options, whose help starts `column` characters after the indent.
  const width = Math.max(column, ...shown.map((s) => s.length + 1));
  return flags.map((f, i) => `  ${shown[i]!.padEnd(width)}${f.help}\n`).join('');
}
