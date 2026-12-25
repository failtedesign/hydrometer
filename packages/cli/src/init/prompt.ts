import type { Io } from '../io.js';
import { readAnswer } from './answers.js';
import type { Candidate } from './detect.js';

/** Most candidates listed; the rest can still be typed by name. */
const MAX_LISTED = 30;

export function formatCandidates(candidates: Candidate[]): string {
  const listed = candidates.slice(0, MAX_LISTED);
  const width = Math.max(...listed.map((c) => c.name.length));
  const lines = listed.map((c, i) => {
    const number = String(i + 1).padStart(String(listed.length).length);
    const marker = c.suggested ? '*' : ' ';
    const where = c.usedBy.map((dir) => dir || '(root)').join(', ');
    const local = c.local ? '  (in this repo)' : '';
    return `  ${marker} ${number}. ${c.name.padEnd(width)}  used by ${where}${local}`;
  });
  if (candidates.length > listed.length) {
    lines.push(`    ...and ${candidates.length - listed.length} more. Type a name to choose one not listed.`);
  }
  if (candidates.some((c) => c.suggested)) lines.push('  * looks like a design system package');
  return lines.join('\n');
}

/**
 * Asks which candidates are design system packages. Accepts numbers from the list or package
 * names, separated by commas or spaces. An empty answer takes the suggested ones.
 * `isKnown` says whether a typed name is a dependency in the repo.
 */
export async function askForPackages(
  io: Io,
  candidates: Candidate[],
  isKnown: (name: string) => boolean,
): Promise<string[]> {
  const listed = candidates.slice(0, MAX_LISTED);
  const suggested = listed.flatMap((c, i) => (c.suggested ? [i + 1] : []));
  const defaultHint = suggested.length > 0 ? ` [${suggested.join(',')}]` : '';

  io.stdout.write(`Candidate design system packages:\n${formatCandidates(candidates)}\n\n`);

  for (;;) {
      io.stdout.write(`Which are your design system packages? Numbers or names, separated by commas${defaultHint}: `);
      const line = await readAnswer(io);
      if (line === undefined) throw new Error('No answer given.');
      const answer = line.trim();

      if (answer === '') {
        if (suggested.length > 0) return suggested.map((n) => listed[n - 1]!.name);
        io.stdout.write('Choose at least one package.\n');
        continue;
      }

      const chosen: string[] = [];
      const problems: string[] = [];
      for (const token of answer.split(/[\s,]+/).filter(Boolean)) {
        if (/^\d+$/.test(token)) {
          const candidate = listed[Number(token) - 1];
          if (candidate) chosen.push(candidate.name);
          else problems.push(`${token} is not in the list`);
        } else if (isKnown(token)) {
          chosen.push(token);
        } else {
          problems.push(`${token} is not a dependency of any app in this repo`);
        }
      }
      if (problems.length === 0) return [...new Set(chosen)];
      io.stdout.write(`${problems.join('; ')}. Try again.\n`);
  }
}
