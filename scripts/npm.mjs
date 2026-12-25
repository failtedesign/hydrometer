// Runs npm and returns what it prints, on every system. On Windows npm is a .cmd file, which Node
// starts only through the shell, so the command is one line there, with arguments that hold a space
// or a shell character in double quotes.
import { execFileSync, execSync } from 'node:child_process';

/** Runs `npm <args>` with execFileSync's options, and returns its output. */
export function npm(args, options = {}) {
  if (process.platform !== 'win32') return execFileSync('npm', args, options);
  const line = ['npm', ...args.map((a) => (/^[\w.:\\/@=+-]+$/.test(a) ? a : `"${a}"`))].join(' ');
  return execSync(line, options);
}
