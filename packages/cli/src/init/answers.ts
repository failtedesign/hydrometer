import { createInterface, type Interface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { Io } from '../io.js';

/**
 * One line reader per input for a whole command. A readline interface reads ahead, so a second
 * one on the same input would lose the answers the first had already read, as when answers are
 * piped in; every prompt shares this one, and the command closes it when it ends.
 */
const readers = new WeakMap<Readable, { rl: Interface; lines: AsyncIterator<string> }>();

/** The next line typed, or undefined when the input has ended. */
export async function readAnswer(io: Io): Promise<string | undefined> {
  let reader = readers.get(io.stdin);
  if (!reader) {
    const rl = createInterface({ input: io.stdin, terminal: false });
    reader = { rl, lines: rl[Symbol.asyncIterator]() };
    readers.set(io.stdin, reader);
  }
  const next = await reader.lines.next();
  return next.done ? undefined : String(next.value);
}

/** Closes the input's line reader, if a prompt opened one, so the process can end. */
export function closeAnswers(io: Io): void {
  const reader = readers.get(io.stdin);
  if (!reader) return;
  reader.rl.close();
  readers.delete(io.stdin);
}
