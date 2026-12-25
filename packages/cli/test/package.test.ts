import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brand } from '../src/brand.js';
import { checkFiles, checkPackage } from '../../../scripts/check-package.mjs';

// The CLI package as npm would publish it. CI also runs scripts/check-package.mjs on each
// supported Node version before a release.

const CLI = join(import.meta.dirname, '..');
const GOOD = ['LICENSE', 'brand.json', 'dist/cli.js', 'dist/main.d.ts', 'dist/main.js', 'package.json', 'schema/config.v1.json', 'vendor/contract/contract.json', 'vendor/typescript.cjs'];
const base = { ...brand, formerCommands: [] };

describe('the package files', () => {
  it('pass with the license, brand.json, schema, vendor and dist', () => {
    expect(checkFiles(GOOD, base)).toEqual([]);
  });

  it('must hold each file the CLI needs to run', () => {
    expect(checkFiles(GOOD.filter((f) => f !== 'schema/config.v1.json' && f !== 'LICENSE'), base)).toEqual(['missing LICENSE', 'missing schema/config.v1.json']);
  });

  it("must hold a former command's file", () => {
    expect(checkFiles(GOOD, { ...base, formerCommands: ['meter'] })).toEqual(['missing dist/bin/meter.js']);
    expect(checkFiles([...GOOD, 'dist/bin/meter.js'], { ...base, formerCommands: ['meter'] })).toEqual([]);
  });

  it("mustn't hold source, tests, source maps or build config", () => {
    expect(checkFiles([...GOOD, 'src/main.ts', 'test/scan.test.ts', 'dist/main.js.map', 'dist/x.test.js', 'tsconfig.json', 'dist/types.mts'], base)).toEqual([
      "shouldn't hold src/main.ts",
      "shouldn't hold test/scan.test.ts",
      "shouldn't hold dist/main.js.map",
      "shouldn't hold dist/x.test.js",
      "shouldn't hold tsconfig.json",
      "shouldn't hold dist/types.mts",
    ]);
  });

  it('are published to npm as a public package with provenance, from this repo', () => {
    const pkg = JSON.parse(readFileSync(join(CLI, 'package.json'), 'utf8'));
    expect(pkg.publishConfig).toEqual({ access: 'public', provenance: true });
    // Trusted publishing needs repository.url to match the GitHub repo exactly.
    expect(pkg.repository).toEqual({ type: 'git', url: 'git+https://github.com/failtedesign/hydrometer.git', directory: 'packages/cli' });
    expect(pkg.dependencies ?? {}).toEqual({});
  });
});

describe('the packed package', () => {
  it('installs into an empty folder and runs each command', () => {
    const { problems, commands } = checkPackage(CLI);
    expect(problems).toEqual([]);
    expect(commands).toEqual([...brand.commands, ...brand.formerCommands]);
  }, 60_000);
});

describe('the release plan', () => {
  // Read with Changesets' own reader, which needs no git history: CI checks out one commit, so
  // `changeset status` can't find where the branch left development.
  it('releases only the CLI, and keeps the contract package and the repo root private', async () => {
    const { readChangesets } = await import('@changesets/read');
    const changesets = await readChangesets(join(CLI, '../..'));
    for (const changeset of changesets) {
      expect(changeset.releases.map((r) => r.name), changeset.id).toEqual([brand.npmPackage]);
    }
  });

  it('publishes as public, and versions private packages not at all', () => {
    const config = JSON.parse(readFileSync(join(CLI, '../../.changeset/config.json'), 'utf8'));
    expect(config).toMatchObject({ access: 'public', baseBranch: 'development', privatePackages: { version: false, tag: false } });
  });
});

describe('the workflows', () => {
  const read = (file: string) => readFileSync(join(CLI, '../..', file), 'utf8');

  it('release with trusted publishing, and no npm token', () => {
    const workflow = read('.github/workflows/release.yml');
    expect(workflow).toContain('id-token: write');
    expect(workflow).toContain('uses: changesets/action@v2');
    expect(workflow).toContain('publish-script: npm run release');
    expect(workflow).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN/);
    // The package is checked before anything is published.
    expect(workflow.indexOf('node scripts/check-package.mjs')).toBeLessThan(workflow.indexOf('changesets/action'));
  });

  it('version in development, and publish only from main with no changesets left', () => {
    const version = read('.github/workflows/version-packages.yml');
    expect(version).toContain('branches: [development]');
    expect(version).not.toMatch(/publish-script|id-token/);
    const release = read('.github/workflows/release.yml');
    expect(release).toContain('branches: [main]');
    expect(release).toContain("if: github.repository == 'failtedesign/hydrometer' && github.ref == 'refs/heads/main'");
    expect(release).toContain("if: steps.changesets.outputs.pending != 'true'");
    // Forks don't release or publish.
    for (const file of ['version-packages.yml', 'publish-schema.yml', 'publish-site.yml']) {
      expect(read(`.github/workflows/${file}`), file).toContain("if: github.repository == 'failtedesign/hydrometer'");
    }
  });

  it('check that a published version has provenance, after publishing', () => {
    const release = read('.github/workflows/release.yml');
    expect(release).toContain("if: steps.publish.outputs.published == 'true'");
    expect(release).toContain('node scripts/check-provenance.mjs "$spec"');
    expect(release.indexOf('changesets/action')).toBeLessThan(release.indexOf('check-provenance'));
  });

  it('read npm audit signatures\' output for a verified attestation', async () => {
    const { hasProvenance } = await import('../../../scripts/check-provenance.mjs');
    expect(hasProvenance('audited 1 package in 1s\n\n1 package has a verified registry signature\n\n1 package has a verified attestation\n')).toBe(true);
    expect(hasProvenance('audited 1 package in 1s\n\n1 package has a verified registry signature\n')).toBe(false);
    expect(hasProvenance('audited 1 package in 1s\n\n1 package has a verified attestation\n\n1 package has a missing attestation\n')).toBe(false);
  });

  it('check the package on every Node version the CLI supports', () => {
    const workflow = read('.github/workflows/test.yml');
    expect(workflow).toContain('node: [22, 24]');
    expect(workflow).toContain('node scripts/check-package.mjs');
  });
});
