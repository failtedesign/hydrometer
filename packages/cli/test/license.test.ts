import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { commits, report } from '../../../scripts/check-dco.mjs';
import { npm } from '../../../scripts/npm.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

describe('the license', () => {
  it('is MIT, held by Rob Berrones', () => {
    const license = read('LICENSE');
    expect(license.startsWith('MIT License\n\nCopyright (c) 2026 Rob Berrones\n')).toBe(true);
    expect(license).toContain('Permission is hereby granted, free of charge, to any person obtaining a copy');
  });

  it('is copied into the CLI package, as the same text', () => {
    expect(read('packages/cli/LICENSE')).toBe(read('LICENSE'));
  });

  it('is what every public package.json says', () => {
    const manifests = ['package.json', ...readdirSync(join(ROOT, 'packages')).map((p) => `packages/${p}/package.json`)];
    for (const manifest of manifests) expect((JSON.parse(read(manifest)) as { license?: string }).license, manifest).toBe('MIT');
  });

  it('is in the files the CLI publishes', () => {
    const output = npm(['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: join(ROOT, 'packages/cli'), encoding: 'utf8' });
    // npm 10 and 11 print a list of packages; npm 12 prints them by name.
    const parsed = JSON.parse(output) as { files: { path: string }[] }[] | Record<string, { files: { path: string }[] }>;
    const pack = Array.isArray(parsed) ? parsed[0]! : Object.values(parsed)[0]!;
    expect(pack.files.map((f) => f.path)).toContain('LICENSE');
  }, 30_000);
});

describe('the repo', () => {
  it('has no folder for code under another license', () => {
    expect(readdirSync(ROOT)).not.toContain('ee');
  });
});

describe('the README and CONTRIBUTING.md', () => {
  it('have a License section with the MIT license, the DCO, and the promise about free features', () => {
    const readme = read('README.md');
    const section = readme.slice(readme.indexOf('## License'));
    expect(section).toContain('MIT');
    expect(section).toContain('Developer Certificate of Origin');
    expect(section).toContain('Every feature in the CLI when it launches stays free');
  });

  it('explain how to sign off a commit and fix a missing sign-off', () => {
    const contributing = read('CONTRIBUTING.md');
    expect(contributing).toContain('git commit -s');
    expect(contributing).toContain('git commit --amend -s --no-edit');
    expect(contributing).toContain('git rebase --signoff development');
  });
});

describe('the DCO check', () => {
  let repo: string;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
  const commit = async (file: string, message: string) => {
    await writeFile(join(repo, file), file);
    git('add', file);
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };

  beforeEach(async () => {
    repo = await mkdtemp(join(tmpdir(), 'dco-test-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Jane Smith');
    git('config', 'user.email', 'jane@example.com');
    git('config', 'commit.gpgsign', 'false');
    await commit('base.txt', 'Start');
  });
  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('passes when every commit is signed off', async () => {
    const base = git('rev-parse', 'HEAD');
    await commit('a.txt', 'Add a\n\nSigned-off-by: Jane Smith <jane@example.com>');
    const head = await commit('b.txt', 'Add b\n\nSigned-off-by: Jane Smith <jane@example.com>');
    expect(report(commits(base, head, repo))).toEqual({ ok: true, text: 'All 2 commits are signed off.\n' });
  });

  it('names each commit without a sign-off, and says how to add one', async () => {
    const base = git('rev-parse', 'HEAD');
    await commit('a.txt', 'Add a\n\nSigned-off-by: Jane Smith <jane@example.com>');
    const unsigned = await commit('b.txt', 'Add b');
    const result = report(commits(base, unsigned, repo));
    expect(result.ok).toBe(false);
    expect(result.text).toContain(`1 of 2 commits isn't signed off:\n  ${unsigned.slice(0, 12)} Add b\n`);
    expect(result.text).toContain('git commit --amend -s --no-edit');
  });

  it('accepts what git commit -s writes, and refuses a sign-off without an email', async () => {
    const base = git('rev-parse', 'HEAD');
    await writeFile(join(repo, 'c.txt'), 'c');
    git('add', 'c.txt');
    git('commit', '-q', '-s', '-m', 'Add c');
    const signed = git('rev-parse', 'HEAD');
    const head = await commit('d.txt', 'Add d\n\nSigned-off-by: Jane Smith');
    expect(commits(base, head, repo).map((c: { sha: string; signedOff: boolean }) => [c.sha, c.signedOff])).toEqual([
      [signed, true],
      [head, false],
    ]);
  });

  it('skips merge commits, which are made when main is merged into a branch', async () => {
    const base = git('rev-parse', 'HEAD');
    git('checkout', '-q', '-b', 'feature');
    await commit('a.txt', 'Add a\n\nSigned-off-by: Jane Smith <jane@example.com>');
    git('checkout', '-q', 'main');
    await commit('m.txt', 'Main moves on\n\nSigned-off-by: Jane Smith <jane@example.com>');
    git('checkout', '-q', 'feature');
    git('merge', '-q', '--no-edit', 'main');
    expect(report(commits(base, git('rev-parse', 'HEAD'), repo)).ok).toBe(true);
  });
});

describe('the DCO workflow', () => {
  it('runs the check on pull requests, and skips those the repo owner opens', () => {
    const workflow = read('.github/workflows/dco.yml');
    expect(workflow).toContain('github.event.pull_request.user.login != (vars.COPYRIGHT_HOLDER || github.repository_owner) &&');
    // The version workflow's pull requests, and only those, are skipped too.
    expect(workflow).toContain("!(github.event.pull_request.user.login == 'github-actions[bot]' && startsWith(github.event.pull_request.head.ref, 'changeset-release/'))");
    expect(workflow).toContain('run: node scripts/check-dco.mjs "$BASE" "$HEAD"');
  });
});
