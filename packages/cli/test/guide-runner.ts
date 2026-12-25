/**
 * Runs a guide's marked blocks: the free audit guide's test and the Pro one's use it.
 *
 * A guide marks two kinds of block, each with a comment on the line before it:
 *   <!-- audit-guide: run -->            a console block: "$ " lines are commands, the lines after
 *                                         each are what it prints, stdout and stderr together
 *   <!-- audit-guide: write <path> -->   a file the reader writes, such as an edited config
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { brand } from '../src/brand.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const CLI = join(REPO, 'packages/cli/dist/cli.js');
const UPDATE = process.env.AUDIT_GUIDE_UPDATE === '1';

export type Step =
  | { kind: 'run'; line: number; command: string; output: string[] }
  | { kind: 'write'; line: number; path: string; content: string };

const RUN = /^<!-- audit-guide: run -->$/;
const WRITE = /^<!-- audit-guide: write (\S+) -->$/;

/** The guide's marked blocks, in order. `line` is the 1-based line of the command, or of the file block's first line. */
export function parseGuide(markdown: string): Step[] {
  const lines = markdown.split('\n');
  const steps: Step[] = [];
  for (let i = 0; i < lines.length; i++) {
    const run = RUN.test(lines[i]!);
    const write = WRITE.exec(lines[i]!);
    if (!run && !write) continue;
    const open = lines[i + 1] ?? '';
    if (!open.startsWith('```')) throw new Error(`Line ${i + 1}: the marker must be followed by a code block.`);
    const end = lines.indexOf('```', i + 2);
    if (end < 0) throw new Error(`Line ${i + 2}: the code block isn't closed.`);
    const body = lines.slice(i + 2, end);
    if (write) {
      steps.push({ kind: 'write', line: i + 3, path: write[1]!, content: body.join('\n') + '\n' });
    } else {
      if (open !== '```console') throw new Error(`Line ${i + 2}: a run block must be a console block.`);
      if (!body[0]?.startsWith('$ ')) throw new Error(`Line ${i + 3}: a run block must start with a "$ " command.`);
      body.forEach((text, j) => {
        if (text.startsWith('$ ')) steps.push({ kind: 'run', line: i + 3 + j, command: text.slice(2), output: [] });
        else (steps.at(-1) as Extract<Step, { kind: 'run' }>).output.push(text);
      });
    }
    i = end;
  }
  return steps;
}

/** Replaces what changes from run to run, and trims trailing spaces and blank lines. */
export function normalize(lines: string[], tmp?: string): string[] {
  const out = lines.map((line) => {
    let text = line;
    if (tmp) text = text.split(tmp).join('<tmp>');
    return text
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, '<time>')
      .replace(/\d{4}-\d{2}-\d{2}T\d{6}Z/g, '<time>')
      .replace(/\d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC/g, '<time>')
      .replace(/\b\d+(\.\d+)? ?(ms|s)\b/g, '<duration>')
      .replace(/\b\d+(\.\d+)? (B|KB|MB|GB)\b/g, '<size>')
      .replace(/\b[0-9a-f]{12,40}\b/g, '<commit>')
      .trimEnd();
  });
  while (out.length > 0 && out.at(-1) === '') out.pop();
  return out;
}

/** The first line where the two differ, or null when they match. */
export function firstDifference(shown: string[], printed: string[]): string | null {
  for (let i = 0; i < Math.max(shown.length, printed.length); i++) {
    if (shown[i] !== printed[i]) {
      return `output line ${i + 1}: the guide shows ${JSON.stringify(shown[i] ?? '(nothing)')}, the command printed ${JSON.stringify(printed[i] ?? '(nothing)')}`;
    }
  }
  return null;
}


/**
 * The commands as npm links them, in a folder of their own, and an environment with it on the PATH.
 * The C locale makes `ls` sort the same on every system.
 */
export function guideEnv(extra: NodeJS.ProcessEnv = {}): { env: NodeJS.ProcessEnv; bin: string } {
  const bin = mkdtempSync(join(tmpdir(), 'audit-guide-bin-'));
  for (const command of brand.commands) {
    writeFileSync(join(bin, command), `#!/bin/sh\nexec "${process.execPath}" "${CLI}" "$@"\n`);
    chmodSync(join(bin, command), 0o755);
  }
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}:${process.env.PATH}`, NO_COLOR: '1', LC_ALL: 'C', ...extra };
  delete env.FORCE_COLOR;
  for (const [key, value] of Object.entries(extra)) if (value === undefined) delete env[key];
  return { env, bin };
}

/**
 * Defines a test for each of the guide's blocks, in order, run in `tmp`. Each command's output must match what the
 * guide shows, once the parts that change on every run are replaced. With AUDIT_GUIDE_UPDATE=1 the guide's
 * output is rewritten from what the commands printed instead.
 */
export function runGuide(guide: string, setUp: () => { tmp: string; env: NodeJS.ProcessEnv; cleanUp: () => void }): Step[] {
  const shown = guide.slice(REPO.length);
  const markdown = readFileSync(guide, 'utf8');
  const steps = parseGuide(markdown);
  const { tmp, env, cleanUp } = setUp();
  const printed = new Map<Step, string[]>();

  afterAll(() => {
    cleanUp();
    if (UPDATE) writeFileSync(guide, withOutput(markdown, printed));
  });

  describe(shown, () => {
    for (const step of steps) {
      if (step.kind === 'write') {
        it(`${shown}:${step.line}: writes ${step.path}`, () => {
          mkdirSync(dirname(join(tmp, step.path)), { recursive: true });
          writeFileSync(join(tmp, step.path), step.content);
        });
        continue;
      }
      it(`${shown}:${step.line}: $ ${step.command}`, () => {
        const result = spawnSync('sh', ['-c', `${step.command} 2>&1`], { cwd: tmp, env, encoding: 'utf8' });
        const lines = result.stdout.split('\n');
        printed.set(step, lines);
        if (UPDATE) return;
        // On Windows the CLI prints paths with backslashes, where the guide shows a forward slash.
        const printedLines = normalize(lines, tmp).map((line) => (process.platform === 'win32' ? line.replaceAll('\\', '/') : line));
        const difference = firstDifference(normalize(step.output), printedLines);
        if (difference) throw new Error(`${shown}:${step.line}: $ ${step.command}\n${difference}`);
      }, 60_000);
    }
  });
  return steps;
}

/** The guide with each run block's output replaced by what its command printed. */
function withOutput(markdown: string, printed: Map<Step, string[]>): string {
  const lines = markdown.split('\n');
  const runs = [...printed.entries()].filter(([s]) => s.kind === 'run') as [Extract<Step, { kind: 'run' }>, string[]][];
  // From the bottom up, so earlier line numbers stay right.
  for (const [step, output] of runs.sort((a, b) => b[0].line - a[0].line)) {
    const trimmed = output.map((l) => l.trimEnd());
    while (trimmed.length > 0 && trimmed.at(-1) === '') trimmed.pop();
    // Keep the blank line that separates this command's output from the next command.
    const next = lines[step.line + step.output.length];
    if (next?.startsWith('$ ')) trimmed.push('');
    lines.splice(step.line, step.output.length, ...trimmed);
  }
  return lines.join('\n');
}
