#!/usr/bin/env node
// Writes the CLI package's npm name and commands from packages/cli/brand.json, the only place the
// product name and commands are kept. npm needs them in package.json, so they're copied there, and
// into package-lock.json, rather than typed in by hand. A test fails when they differ.
//
// Usage: npm run brand  (or node scripts/apply-brand.mjs)
// Commands in `commands` run dist/cli.js. Commands in `formerCommands`, from before a rename, run
// dist/bin/<command>.js, which the build writes, and print a notice naming the current command.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

/** The `bin` a brand gives the CLI package. */
export function binFor(brand) {
  return Object.fromEntries([
    ...brand.commands.map((c) => [c, 'dist/cli.js']),
    ...(brand.formerCommands ?? []).filter((c) => !brand.commands.includes(c)).map((c) => [c, `dist/bin/${c}.js`]),
  ]);
}

/** Writes the brand's name and commands into the CLI's package.json and the lockfile. Returns whether anything changed. */
export function applyBrand(repo = REPO) {
  const brand = readJson(join(repo, 'packages/cli/brand.json'));
  const bin = binFor(brand);
  let changed = false;

  const manifestPath = join(repo, 'packages/cli/package.json');
  const manifest = readJson(manifestPath);
  const oldName = manifest.name;
  if (manifest.name !== brand.npmPackage || JSON.stringify(manifest.bin) !== JSON.stringify(bin)) {
    // Keep the keys in their places: replace the values, not the object's order.
    writeJson(manifestPath, Object.fromEntries(Object.entries(manifest).map(([k, v]) => [k, k === 'name' ? brand.npmPackage : k === 'bin' ? bin : v])));
    changed = true;
  }

  const lockPath = join(repo, 'package-lock.json');
  const lock = readJson(lockPath);
  const entry = lock.packages?.['packages/cli'];
  // npm keeps a lockfile's bin sorted by command.
  const lockBin = Object.fromEntries(Object.entries(bin).sort(([a], [b]) => (a < b ? -1 : 1)));
  if (entry && (entry.name !== brand.npmPackage || JSON.stringify(entry.bin) !== JSON.stringify(lockBin))) {
    entry.name = brand.npmPackage;
    entry.bin = lockBin;
    // The workspace's link in node_modules is named after the package.
    lock.packages = Object.fromEntries(
      Object.entries(lock.packages).map(([key, value]) => [key === `node_modules/${oldName}` ? `node_modules/${brand.npmPackage}` : key, value]),
    );
    writeJson(lockPath, lock);
    changed = true;
  }
  return changed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(applyBrand() ? 'Wrote the name and commands from brand.json into packages/cli/package.json and package-lock.json.\n' : 'packages/cli/package.json and package-lock.json already match brand.json.\n');
}
