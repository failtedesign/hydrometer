import { rmSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stopGit } from './git.js';

/**
 * Temporary folders for clones. Each is removed when its repo is done; anything left when
 * the process is interrupted is removed by `removeAllSync`, which the signal handler calls.
 */
export class TempDirs {
  private readonly dirs = new Set<string>();

  async create(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ds-scan-'));
    this.dirs.add(dir);
    return dir;
  }

  async remove(dir: string): Promise<void> {
    await rm(dir, { recursive: true, force: true });
    this.dirs.delete(dir);
  }

  /** Synchronous, because a signal handler can't wait for promises before the process exits. */
  removeAllSync(): void {
    for (const dir of this.dirs) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best effort: the operating system clears its temporary folder eventually.
      }
    }
    this.dirs.clear();
  }

  get size(): number {
    return this.dirs.size;
  }
}

const SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/**
 * Removes the temporary folders if the process is interrupted, then exits the way an
 * interrupted process should (128 + the signal number). Returns a function that uninstalls it.
 */
export function cleanUpOnSignal(temp: TempDirs): () => void {
  const handlers = SIGNALS.map((signal) => {
    const handler = () => {
      // Stop clones first, so none writes into a folder after it has been removed.
      stopGit();
      temp.removeAllSync();
      process.exit(signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 129);
    };
    process.once(signal, handler);
    return () => process.removeListener(signal, handler);
  });
  return () => handlers.forEach((remove) => remove());
}
