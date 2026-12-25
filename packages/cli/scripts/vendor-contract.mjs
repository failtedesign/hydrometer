#!/usr/bin/env node
// Copies the adapter contract's version and JSON Schemas into vendor/contract/, which ships with the
// CLI. The core checks what adapters in a separate process send against these schemas, and the
// contract package itself isn't published. Also copies the config schema to schema/, where the CLI
// reads it and editors can find it offline in the installed package.
// Run by the build and before the tests; both folders are generated, so they aren't committed.
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..');
const contract = join(cli, '..', 'contract');
const target = join(cli, 'vendor', 'contract');
rmSync(target, { recursive: true, force: true });
const schemaTarget = join(cli, 'schema');
rmSync(schemaTarget, { recursive: true, force: true });
mkdirSync(schemaTarget, { recursive: true });

mkdirSync(target, { recursive: true });
copyFileSync(join(contract, 'contract.json'), join(target, 'contract.json'));
for (const entry of readdirSync(join(contract, 'schema'), { withFileTypes: true })) {
  if (entry.isFile()) {
    if (/^config\.v\d+\.json$/.test(entry.name)) copyFileSync(join(contract, 'schema', entry.name), join(schemaTarget, entry.name));
    continue;
  }
  const version = entry.name;
  mkdirSync(join(target, version), { recursive: true });
  for (const file of readdirSync(join(contract, 'schema', version)).filter((f) => f.endsWith('.json'))) {
    copyFileSync(join(contract, 'schema', version, file), join(target, version, file));
  }
}
