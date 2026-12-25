import type { Readable, Writable } from 'node:stream';

/** The streams a command talks to. Injected so tests can drive commands without a terminal. */
export interface Io {
  stdin: Readable;
  stdout: Writable;
  stderr: Writable;
  /** True when a person can answer prompts. */
  interactive: boolean;
}

export function processIo(): Io {
  return {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  };
}
