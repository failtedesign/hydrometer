import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { brand } from '../src/brand.js';
import { buildRepos } from '../../../samples/scripts/build-repos.mjs';
import { firstDifference, guideEnv, normalize, parseGuide, runGuide } from './guide-runner.js';

// The audit guide shows real commands and their output. Each block it marks is run here, in
// order, in one temporary folder holding the five sample repos, and what's printed must match what
// the guide shows, once the parts that change on every run are replaced. See guide-runner.ts for the markers.
//
// To refresh the guide's output after a change to what the CLI prints, run
//   AUDIT_GUIDE_UPDATE=1 npx vitest run packages/cli/test/audit-guide.test.ts
// and review the diff.

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const GUIDE = join(REPO, 'docs/audit-guide.md');

/**
 * The folder the guide runs in: the five sample repos side by side, as a consultant would clone a
 * client's repos. web-react is fresh, as init finds a repo: without init's files, and with its
 * dependencies installed, which here means the sample design system packages copied into
 * node_modules, ignored by git as an install would be.
 */
function setUp() {
  const tmp = mkdtempSync(join(tmpdir(), 'audit-guide-'));
  buildRepos(tmp);
  const app = join(tmp, 'web-react');
  for (const file of ['ds-scanner.config.json', 'ds-components.json']) rmSync(join(app, file));
  for (const pkg of ['ds-react', 'ds-wc']) cpSync(join(REPO, 'samples/packages', pkg), join(app, 'node_modules/@failte', pkg), { recursive: true });
  appendFileSync(join(app, '.git/info/exclude'), 'node_modules/\n');
  const { env, bin } = guideEnv();
  const cleanUp = () => {
    rmSync(tmp, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  };
  return { tmp, env, cleanUp };
}

describe('parseGuide', () => {
  it('reads run blocks, with each command and its output, and write blocks', () => {
    const md = ['Intro', '<!-- audit-guide: run -->', '```console', '$ tool a', 'one', '', '$ tool b', '```', '<!-- audit-guide: write x/y.json -->', '```json', '{}', '```'].join('\n');
    expect(parseGuide(md)).toEqual([
      { kind: 'run', line: 4, command: 'tool a', output: ['one', ''] },
      { kind: 'run', line: 7, command: 'tool b', output: [] },
      { kind: 'write', line: 11, path: 'x/y.json', content: '{}\n' },
    ]);
  });

  it('refuses a marker without a console block after it', () => {
    expect(() => parseGuide('<!-- audit-guide: run -->\ntext')).toThrow('must be followed by a code block');
    expect(() => parseGuide('<!-- audit-guide: run -->\n```bash\n$ a\n```')).toThrow('must be a console block');
  });
});

describe('normalize and firstDifference', () => {
  it('replaces times, durations, sizes, commits and the temporary folder', () => {
    expect(normalize(['Wrote 6 reports of the scan of 17 Dec 2026, 01:38 UTC:  ', '  scan-results/reports/2026-12-17T013806Z.html (49 KB)', 'match commit 91959b06baa5.', 'in /tmp/x/web-react, 1.2s', '', ''], '/tmp/x')).toEqual([
      'Wrote 6 reports of the scan of <time>:',
      '  scan-results/reports/<time>.html (<size>)',
      'match commit <commit>.',
      'in <tmp>/web-react, <duration>',
    ]);
  });

  it('names the first line that differs', () => {
    expect(firstDifference(['a', 'b'], ['a', 'b'])).toBeNull();
    expect(firstDifference(['a', 'b'], ['a', 'c'])).toBe('output line 2: the guide shows "b", the command printed "c"');
    expect(firstDifference(['a'], ['a', 'c'])).toBe('output line 2: the guide shows "(nothing)", the command printed "c"');
  });
});

describe('the audit guide', () => {
  const steps = runGuide(GUIDE, setUp);

  it('runs init, a scan of one repo, a scan of each of the others, and their reports', () => {
    const commands = steps.flatMap((s) => (s.kind === 'run' ? [s.command] : []));
    const cli = brand.commands[0]!;
    expect(commands.some((c) => c.startsWith(`${cli} init `))).toBe(true);
    expect(commands.some((c) => c.startsWith(`${cli} scan web-react `))).toBe(true);
    // The free CLI scans one repo at a time, so the others are scanned in a loop, each into its own folder.
    expect(commands.some((c) => c.startsWith('for repo in ') && c.includes(`${cli} scan $repo --out results/$repo`))).toBe(true);
    expect(commands.some((c) => c.includes(`${cli} report `))).toBe(true);
  });
});
