import { command } from '../brand.js';
import { serveAdapter } from '../contract/host.js';
import { checkContractVersion, CONTRACT_VERSION } from '../contract/version.js';
import { UsageError } from '../errors.js';
import type { Io } from '../io.js';
import { formatJson } from '../json.js';
import { PLATFORMS, type Platform } from '../platforms.js';
import { BUILT_IN_ADAPTERS } from '../scan/count.js';
import { VERSION } from '../version.js';

export const adaptersHelp = `Usage: ${command} adapters [options]

Lists the adapters this version can run: each one's name, platform, version, and the
contract version it was written for, and whether the core accepts it. The core runs
adapters written for the same major version of the contract as its own.

Options:
  --json       Print the list as JSON.
  -h, --help   Show this help.

Exit codes: 0 when every adapter is accepted, 1 when one isn't or for a usage error.
`;

export const adapterHostHelp = `Usage: ${command} adapter-host <adapter>

Serves a built-in adapter over the out-of-process protocol: messages from the core on
stdin, replies on stdout, one JSON object per line. For checking that an adapter gives
the same results in and out of process, and as a working example for adapter authors.

Adapters: ${PLATFORMS.join(', ')}.

Options:
  -h, --help   Show this help.

Exit codes: 0 after the core sends done, 1 when the core stops first or for a usage error.
`;

/** One line of `adapters`, and of its JSON. */
export interface AdapterListing {
  name: string;
  platform: string;
  version: string;
  contractVersion: string;
  builtIn: boolean;
  accepted: boolean;
  /** Why it isn't accepted, or a warning when it is. */
  message?: string;
}

/** What `adapters --json` prints. */
export interface AdaptersOutput {
  /** The contract version the core implements. */
  contractVersion: string;
  adapters: AdapterListing[];
}

/** The built-in adapters, in platform order, each with its version check. */
export function listAdapters(adapters: Partial<Record<Platform, { name: string; contractVersion: string }>> = BUILT_IN_ADAPTERS): AdaptersOutput {
  const listed: AdapterListing[] = [];
  for (const platform of PLATFORMS) {
    const adapter = adapters[platform];
    if (!adapter) continue;
    const check = checkContractVersion(adapter.name, adapter.contractVersion);
    listed.push({
      name: adapter.name,
      platform,
      version: VERSION,
      contractVersion: adapter.contractVersion,
      builtIn: true,
      accepted: check.accepted,
      ...(check.message ? { message: check.message } : {}),
    });
  }
  return { contractVersion: CONTRACT_VERSION, adapters: listed };
}

export async function runAdapters(args: string[], io: Io, adapters?: Parameters<typeof listAdapters>[0]): Promise<number> {
  let json = false;
  for (const arg of args) {
    if (arg === '-h' || arg === '--help') {
      io.stdout.write(adaptersHelp);
      return 0;
    }
    if (arg === '--json') json = true;
    else if (arg.startsWith('-')) throw new UsageError(`Unknown option for adapters: ${arg}\n\n${adaptersHelp}`);
    else throw new UsageError(`adapters takes no arguments, only options.\n\n${adaptersHelp}`);
  }
  const output = listAdapters(adapters);
  const refused = output.adapters.some((a) => !a.accepted);
  if (json) {
    io.stdout.write(formatJson(output));
    return refused ? 1 : 0;
  }
  const rows = [
    ['Adapter', 'Platform', 'Version', 'Contract', 'Status'],
    ...output.adapters.map((a) => [a.name, a.platform, a.version, a.contractVersion, a.accepted ? (a.message ? 'accepted, with a warning' : 'accepted') : 'refused']),
  ];
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => r[i]!.length)));
  const table = rows.map((r) => r.map((cell, i) => (i === r.length - 1 ? cell : cell.padEnd(widths[i]!))).join('  ')).join('\n');
  io.stdout.write(`This version of ${command} implements contract ${output.contractVersion}. Built-in adapters:\n\n${table}\n`);
  const notes = output.adapters.filter((a) => a.message);
  if (notes.length > 0) io.stdout.write(`\n${notes.map((a) => `${a.accepted ? 'Warning' : 'Refused'}: ${a.message}`).join('\n')}\n`);
  return refused ? 1 : 0;
}

export async function runAdapterHost(args: string[], io: Io): Promise<number> {
  if (args.includes('-h') || args.includes('--help')) {
    io.stdout.write(adapterHostHelp);
    return 0;
  }
  const unknown = args.find((a) => a.startsWith('-'));
  if (unknown) throw new UsageError(`Unknown option for adapter-host: ${unknown}\n\n${adapterHostHelp}`);
  if (args.length !== 1) throw new UsageError(`Name one adapter to serve.\n\n${adapterHostHelp}`);
  const name = args[0]!;
  const adapter = (PLATFORMS as readonly string[]).includes(name) ? BUILT_IN_ADAPTERS[name as Platform] : undefined;
  if (!adapter) throw new UsageError(`There's no built-in adapter named ${name}. The built-in adapters are ${PLATFORMS.join(', ')}.`);
  return serveAdapter(adapter, { version: VERSION, platform: name }, io.stdin, io.stdout, io.stderr);
}
