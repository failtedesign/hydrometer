import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

/**
 * Vendors the parsers and the contract's schemas, and copies the license, before the tests run, as the build does, and
 * builds the CLI, so tests can start `adapter-host` from dist/ as a separate process.
 */
export default function setup(): void {
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/vendor-parsers.mjs', import.meta.url))]);
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/vendor-contract.mjs', import.meta.url))]);
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/copy-license.mjs', import.meta.url))]);
  execFileSync(process.execPath, [join(dirname(require.resolve('typescript/package.json')), 'bin', 'tsc'), '-p', fileURLToPath(new URL('../tsconfig.json', import.meta.url))], { stdio: 'inherit' });
  execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/write-bins.mjs', import.meta.url))]);
}
