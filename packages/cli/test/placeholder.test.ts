import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { brand } from '../src/brand.js';
import { writePlaceholder } from '../../../scripts/npm-placeholder.mjs';
import { npm } from '../../../scripts/npm.mjs';

// The placeholder holds an npm name until the CLI is published under it.

const SCRIPT = join(import.meta.dirname, '../../../scripts/npm-placeholder.mjs');

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'placeholder-'));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('the npm placeholder', () => {
  it('is a package.json and a README, with no code or commands', async () => {
    const dir = join(tmp, 'out');
    expect(writePlaceholder('gauge', dir)).toEqual(['package.json', 'README.md']);
    expect((await readdir(dir)).sort()).toEqual(['README.md', 'package.json']);
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    expect(pkg).toEqual({
      name: 'gauge',
      version: '0.0.0',
      description: `Placeholder for ${brand.name}, which measures design system usage. Not ready yet.`,
      license: 'MIT',
      files: ['README.md'],
    });
    const readme = await readFile(join(dir, 'README.md'), 'utf8');
    expect(readme).toMatch(new RegExp(`^# ${brand.name}\\n`));
    expect(readme).toContain("It isn't released yet.");
  });

  it('takes a scoped name', () => {
    writePlaceholder('@gauge/gauge', join(tmp, 'scoped'));
  });

  it('refuses a name npm would refuse, and a folder that already has files', async () => {
    expect(() => writePlaceholder('Gauge', join(tmp, 'a'))).toThrow(/isn't an npm package name/);
    await writeFile(join(tmp, 'file.txt'), 'x');
    expect(() => writePlaceholder('gauge', tmp)).toThrow(/isn't empty/);
  });

  it('packs into a tarball with only the two files', () => {
    const dir = join(tmp, 'pack');
    writePlaceholder('gauge', dir);
    type Packed = { files: { path: string }[] };
    const json = JSON.parse(npm(['pack', '--dry-run', '--json'], { cwd: dir, encoding: 'utf8' })) as Packed[] | Record<string, Packed>;
    // npm 10 and 11 print a list; npm 12 prints an object keyed by package name.
    const packed = Array.isArray(json) ? json[0] : json.gauge;
    expect(packed!.files.map((f) => f.path).sort()).toEqual(['README.md', 'package.json']);
  });

  it('prints how to publish it', () => {
    const dir = join(tmp, 'cli');
    const out = execFileSync(process.execPath, [SCRIPT, 'gauge', dir], { encoding: 'utf8' });
    expect(out).toBe(`Wrote the gauge placeholder to ${dir}: package.json, README.md.\n\nTo publish it:\n  cd ${dir}\n  npm publish --access public\n`);
  });

  it('keeps a scoped placeholder private', () => {
    const dir = join(tmp, 'scoped');
    const out = execFileSync(process.execPath, [SCRIPT, '@gauge/gauge', dir], { encoding: 'utf8' });
    expect(out).toContain('npm publish --access restricted\n');
    expect(out).not.toContain('public');
  });
});
