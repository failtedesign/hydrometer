#!/usr/bin/env node
// Writes a placeholder npm package that holds a package name until the real CLI is published
// under it. It has a package.json and a README, and no code or commands.
// It's written to a folder outside the repo and published from there, by hand: see
// docs/releasing.md. The product name comes from packages/cli/brand.json.
//
// Usage: node scripts/npm-placeholder.mjs <package> <folder>
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The placeholder's files, by name, for a package name and the brand. */
export function placeholderFiles(name, brand) {
  const pkg = {
    name,
    version: '0.0.0',
    description: `Placeholder for ${brand.name}, which measures design system usage. Not ready yet.`,
    license: 'MIT',
    files: ['README.md'],
  };
  const readme = [
    `# ${brand.name}`,
    '',
    `${brand.name} measures how design systems are used across React, React Native, Vue, Angular and web components.`,
    '',
    `It isn't released yet. This package holds the name until it is, and has no code: installing it gives you nothing to run.`,
    '',
  ].join('\n');
  return { 'package.json': `${JSON.stringify(pkg, null, 2)}\n`, 'README.md': readme };
}

/** Writes the placeholder into `folder`, which must be empty or not exist yet. Returns the files written. */
export function writePlaceholder(name, folder, repo = REPO) {
  if (!/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name)) {
    throw new Error(`${name} isn't an npm package name: use lowercase letters, digits, dots, hyphens and underscores, with an optional @scope/ in front.`);
  }
  if (existsSync(folder) && readdirSync(folder).length > 0) throw new Error(`${folder} isn't empty. Give a new folder.`);
  const brand = JSON.parse(readFileSync(join(repo, 'packages/cli/brand.json'), 'utf8'));
  const files = placeholderFiles(name, brand);
  mkdirSync(folder, { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text);
  return Object.keys(files);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [name, folder] = process.argv.slice(2);
  if (!name || !folder) {
    process.stderr.write('Usage: node scripts/npm-placeholder.mjs <package> <folder>\n');
    process.exit(1);
  }
  try {
    const dir = resolve(folder);
    const files = writePlaceholder(name, dir);
    // A scoped name is the private package, so its placeholder stays private; an unscoped name can only be public.
    const access = name.startsWith('@') ? 'restricted' : 'public';
    process.stdout.write(`Wrote the ${name} placeholder to ${dir}: ${files.join(', ')}.\n\nTo publish it:\n  cd ${dir}\n  npm publish --access ${access}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
