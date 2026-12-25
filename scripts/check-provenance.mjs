#!/usr/bin/env node
// Checks that a published version has provenance: installs it in an empty project and runs
// `npm audit signatures`, which verifies the registry's signatures and the version's provenance
// attestation. The release workflow runs it after publishing, and fails if it fails.
//
// Usage: node scripts/check-provenance.mjs <package>@<version>

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Whether `npm audit signatures` output says every package with provenance has a verified attestation, and this one has one. */
export function hasProvenance(output) {
  return /\bverified attestations?\b/.test(output) && !/\bmissing\b|\binvalid\b/i.test(output);
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export async function checkProvenance(spec, { attempts = 10, wait = 30_000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'provenance-'));
  try {
    writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: 'provenance-check', private: true }, null, 2)}\n`);
    // A version just published can take a minute or two to reach every registry mirror.
    for (let attempt = 1; ; attempt++) {
      try {
        execFileSync('npm', ['install', spec, '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: dir, stdio: 'pipe' });
        break;
      } catch (error) {
        if (attempt >= attempts) throw new Error(`${spec} couldn't be installed from npm:\n${error.stderr ?? error.message}`);
        await sleep(wait);
      }
    }
    let output;
    try {
      output = execFileSync('npm', ['audit', 'signatures'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      throw new Error(`npm audit signatures failed for ${spec}:\n${error.stdout ?? ''}${error.stderr ?? error.message}`);
    }
    if (!hasProvenance(output)) throw new Error(`${spec} has no verified provenance. npm audit signatures said:\n${output}`);
    return output;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const spec = process.argv[2];
  if (!spec || !/.+@\d/.test(spec)) {
    process.stderr.write('Usage: node scripts/check-provenance.mjs <package>@<version>\n');
    process.exit(1);
  }
  checkProvenance(spec).then(
    (output) => process.stdout.write(`${spec} has verified provenance.\n${output}`),
    (error) => {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    },
  );
}
