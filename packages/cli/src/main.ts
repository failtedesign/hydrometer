import { brand, command } from './brand.js';
import { UsageError } from './errors.js';
import type { Io } from './io.js';
import { runAdapterHost, runAdapters } from './commands/adapters.js';
import { runConfig } from './commands/config.js';
import { runInit } from './commands/init.js';
import { runReport } from './commands/report.js';
import { runScan } from './commands/scan.js';
import { loadExtension } from './extension/load.js';
import { VERSION } from './version.js';

const help = `${brand.name} measures design system usage in your code.

Usage: ${command} <command> [options]

Commands:
  init          Detect platforms and design system packages, and write a config.
  scan          Scan local folders and git repos.
  report        Write HTML reports of a scan's results, and keep a history of them.
  config        Check a config, and fix misspelled keys.
  adapters      List the adapters this version can run, and their contract versions.
  adapter-host  Serve a built-in adapter over the out-of-process protocol.

Options:
  -h, --help     Show help. Use "${command} <command> --help" for a command's options.
  -v, --version  Show the version.
`;

const commands: Record<string, (args: string[], io: Io) => Promise<number>> = {
  init: runInit,
  scan: (args, io) => runScan(args, io),
  report: (args, io) => runReport(args, io),
  config: runConfig,
  adapters: (args, io) => runAdapters(args, io),
  'adapter-host': runAdapterHost,
};

/** The notice a former command prints, from before a rename. */
export function formerCommandNotice(former: string): string {
  return `${former} is now ${command}. ${former} still works, but use ${command} from now on.\n`;
}

/**
 * Runs the CLI and returns the exit code.
 * @param invokedAs The command typed, when it's one of brand.json's former commands.
 */
export async function main(argv: string[], io: Io, invokedAs?: string): Promise<number> {
  if (invokedAs !== undefined && brand.formerCommands.includes(invokedAs) && !brand.commands.includes(invokedAs)) {
    io.stderr.write(formerCommandNotice(invokedAs));
  }
  const [first, ...rest] = argv;
  try {
    if (first === undefined || first === '-h' || first === '--help' || first === 'help') {
      io.stdout.write(help);
      return 0;
    }
    if (first === '-v' || first === '--version') {
      io.stdout.write(`${VERSION}\n`);
      return 0;
    }
    const run = commands[first];
    if (!run) throw new UsageError(`Unknown command: ${first}\n\n${help}`);
    await loadExtension(io);
    return await run(rest, io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr.write(`${error.message.trimEnd()}\n`);
    } else {
      io.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    }
    return 1;
  }
}
