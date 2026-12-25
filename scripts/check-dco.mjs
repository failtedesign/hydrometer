#!/usr/bin/env node
// Checks that every commit in a range has a Developer Certificate of Origin sign-off: a
// `Signed-off-by: Name <email>` line in its message, as `git commit -s` adds. Merge commits are
// skipped. The DCO workflow runs it on pull requests from anyone but the repo owner.
//
// Usage: node scripts/check-dco.mjs <base> <head>
// Exits with 0 when every commit is signed off, 1 when one isn't, and 2 for a usage error.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SIGN_OFF = /^Signed-off-by: .+ <[^<>\s]+@[^<>\s]+>\s*$/m;

/** The commits in `base..head`, oldest first, without merges, as `{ sha, subject, signedOff }`. */
export function commits(base, head, cwd = process.cwd()) {
  const log = execFileSync('git', ['log', '--reverse', '--no-merges', '--format=%H%x00%s%x00%B%x1e', `${base}..${head}`], { cwd, encoding: 'utf8' });
  return log
    .split('\x1e')
    .map((record) => record.replace(/^\n/, ''))
    .filter(Boolean)
    .map((record) => {
      const [sha = '', subject = '', body = ''] = record.split('\x00');
      return { sha, subject, signedOff: SIGN_OFF.test(body) };
    });
}

/** What to print: the commits without a sign-off and how to add one, or that every commit has one. */
export function report(list) {
  const missing = list.filter((c) => !c.signedOff);
  if (missing.length === 0) return { ok: true, text: `All ${list.length} commit${list.length === 1 ? ' is' : 's are'} signed off.\n` };
  const lines = missing.map((c) => `  ${c.sha.slice(0, 12)} ${c.subject}`);
  return {
    ok: false,
    text:
      `${missing.length} of ${list.length} commit${list.length === 1 ? '' : 's'} ${missing.length === 1 ? "isn't" : "aren't"} signed off:\n${lines.join('\n')}\n\n` +
      'Each commit needs a Developer Certificate of Origin sign-off. To add one to the last commit:\n\n' +
      '  git commit --amend -s --no-edit\n  git push --force-with-lease\n\n' +
      'For several commits, sign off all of them since main:\n\n' +
      '  git rebase --signoff development\n  git push --force-with-lease\n\n' +
      'See CONTRIBUTING.md.\n',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, head] = process.argv.slice(2);
  if (!base || !head) {
    process.stderr.write('Usage: node scripts/check-dco.mjs <base> <head>\n');
    process.exit(2);
  }
  const { ok, text } = report(commits(base, head));
  (ok ? process.stdout : process.stderr).write(text);
  process.exit(ok ? 0 : 1);
}
