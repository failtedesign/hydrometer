import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError } from '../errors.js';
import { SchemaSet } from './validate.js';

/** The contract version this core implements; a test checks it against packages/contract/contract.json. */
export const CONTRACT_VERSION = '1.10.0';

// vendor/ sits next to src/ and dist/, so the same relative path works in both.
const VENDORED = fileURLToPath(new URL('../../vendor/contract/v1/', import.meta.url));

let schemas: SchemaSet | undefined;

/** The contract's schemas, bundled with the CLI, by file name. */
export function contractSchemas(): SchemaSet {
  if (!schemas) {
    if (!existsSync(VENDORED)) throw new Error(`The bundled contract schemas are missing: ${VENDORED}. Run npm run build.`);
    const files = Object.fromEntries(
      readdirSync(VENDORED)
        .filter((f) => f.endsWith('.json'))
        .map((f) => [f, JSON.parse(readFileSync(join(VENDORED, f), 'utf8')) as Record<string, unknown>]),
    );
    schemas = new SchemaSet(files);
  }
  return schemas;
}

/** An adapter the core won't run. It stops the scan: every repo would give wrong numbers. */
export class AdapterRefusedError extends UsageError {
  override name = 'AdapterRefusedError';
}

export interface VersionCheck {
  /** Whether the core runs the adapter. */
  accepted: boolean;
  /** Why not, or a warning when it runs anyway. */
  message?: string;
  /** The adapter was written for a newer minor version, so its events may have fields this core doesn't know. */
  newerMinor: boolean;
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Compares an adapter's contract version with the core's. A different major version, or one that
 * isn't semver, is refused. A newer minor version runs, with a warning.
 */
export function checkContractVersion(adapter: string, version: unknown, core = CONTRACT_VERSION): VersionCheck {
  const [, coreMajor = '', coreMinor = ''] = SEMVER.exec(core) ?? [];
  const match = typeof version === 'string' ? SEMVER.exec(version) : null;
  if (!match) {
    return {
      accepted: false,
      newerMinor: false,
      message: `The ${adapter} adapter's contract version, ${JSON.stringify(version)}, isn't a version like ${core}, so it can't be checked. This version of the scanner implements contract ${core}.`,
    };
  }
  const [, major = '', minor = ''] = match;
  if (major !== coreMajor) {
    const fix = Number(major) > Number(coreMajor) ? 'Upgrade the scanner, or use a version of the adapter' : 'Use a version of the adapter';
    return {
      accepted: false,
      newerMinor: false,
      message: `The ${adapter} adapter was written for contract ${version as string}, and this version of the scanner implements contract ${core}. Their major versions differ, so its results can't be trusted. ${fix} written for contract ${coreMajor}.x.`,
    };
  }
  if (Number(minor) > Number(coreMinor)) {
    return {
      accepted: true,
      newerMinor: true,
      message: `The ${adapter} adapter was written for contract ${version as string}, newer than this version of the scanner's ${core}. It runs, and fields this version doesn't know are kept as they are. Upgrade the scanner to check them.`,
    };
  }
  return { accepted: true, newerMinor: false };
}
