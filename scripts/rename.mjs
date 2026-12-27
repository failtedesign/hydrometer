#!/usr/bin/env node
// Renames the product: updates packages/cli/brand.json, writes the CLI's package.json and the
// lockfile from it, and replaces the name, commands, npm package and scope in the docs. The old
// commands move to formerCommands, so they keep working with a notice. See docs/rename.md.
//
// Usage: node scripts/rename.mjs --name <Name> --commands <a,b> --npm-package <package> --scope <@scope> [--pro-package <@scope-pro/name>]
// Each option can be left out to keep its current value. --dry-run says what would change.
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyBrand } from './apply-brand.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The files whose text names the product, relative to the repo: the docs, the security policy, the
 * issue templates, the CLI package's README and changelog, and the changesets not yet released,
 * which name the npm package.
 */
export function docFiles(repo) {
  const docs = readdirSync(join(repo, 'docs'))
    .filter((f) => f.endsWith('.md'))
    .map((f) => `docs/${f}`);
  const changesets = existsSync(join(repo, '.changeset'))
    ? readdirSync(join(repo, '.changeset')).filter((f) => f.endsWith('.md') && f !== 'README.md').map((f) => `.changeset/${f}`)
    : [];
  const templates = existsSync(join(repo, '.github/ISSUE_TEMPLATE'))
    ? readdirSync(join(repo, '.github/ISSUE_TEMPLATE')).filter((f) => f.endsWith('.yml')).map((f) => `.github/ISSUE_TEMPLATE/${f}`)
    : [];
  return [...docs.sort(), 'README.md', 'CONTRIBUTING.md', 'SECURITY.md', ...templates.sort(), 'samples/README.md', 'samples/BACKLOG.md', 'packages/cli/README.md', 'packages/cli/CHANGELOG.md', ...changesets.sort()].filter((f) => existsSync(join(repo, f)));
}

const COMMAND = /^[a-z][a-z0-9-]*$/;
const PACKAGE = /^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const SCOPE = /^@[a-z0-9][a-z0-9._-]*$/;

/** The new brand, from the old one and the options given. Throws with a message for a bad value. */
export function renamed(old, options) {
  const next = {
    ...old,
    name: options.name ?? old.name,
    commands: options.commands ?? old.commands,
    npmPackage: options.npmPackage ?? old.npmPackage,
    npmScope: options.scope ?? old.npmScope,
  };
  if (!next.name.trim()) throw new Error('--name must not be empty.');
  if (next.commands.length === 0 || !next.commands.every((c) => COMMAND.test(c))) {
    throw new Error(`--commands must be one or more lowercase names, separated by commas, such as gauge,gg. Got ${next.commands.join(',') || 'nothing'}.`);
  }
  if (!PACKAGE.test(next.npmPackage)) throw new Error(`--npm-package must be a lowercase npm package name, such as gauge or @gauge/gauge. Got ${next.npmPackage}.`);
  if (!SCOPE.test(next.npmScope)) throw new Error(`--scope must start with @, such as @gauge. Got ${next.npmScope}.`);
  // The extension package's scope follows the CLI's, as @scope-pro does @scope, unless it's given.
  if (old.proPackage) {
    next.proPackage = options.proPackage ?? (old.proPackage.startsWith(`${old.npmScope}-`) ? `${next.npmScope}${old.proPackage.slice(old.npmScope.length)}` : old.proPackage);
    if (!PACKAGE.test(next.proPackage) || !next.proPackage.startsWith('@')) throw new Error(`--pro-package must be a scoped npm package name, such as @gauge-pro/extension. Got ${next.proPackage}.`);
  }
  // The old commands keep working: they become former commands, unless they're still current.
  next.formerCommands = [...new Set([...(old.formerCommands ?? []), ...old.commands])].filter((c) => !next.commands.includes(c));
  return next;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Replaces the old brand with the new one in a document's text, and counts the replacements. A
 * scoped package, such as @scope/name, goes first, as it holds the scope, also in a registry URL;
 * then a package in the scope named after a command; then the scope. A word
 * that's both an unscoped npm package and a command is the package after npx or npm install and
 * in a node_modules path, and a command everywhere else.
 */
export function replaceBrand(text, old, next) {
  let count = 0;
  const swap = (pattern, to) => {
    text = text.replace(pattern, (...m) => {
      count++;
      return typeof to === 'function' ? to(...m) : to;
    });
  };
  // Hyphens may join it to other words, as in a heading's anchor (#set-up-a-repo-with-<command>-init).
  // A full stop may end the sentence after it, but not start a file extension, apart from the
  // launchers npm installs on Windows, as in gauge.cmd and gauge.ps1.
  const word = (s) => `(?<![\\w@/.])${escape(s)}(?![\\w]|\\.(?!(?:cmd|ps1)\\b)\\w)`;
  // The extension package goes first, as it holds the scope with a suffix.
  if (old.proPackage && next.proPackage && old.proPackage !== next.proPackage) swap(new RegExp(`${escape(old.proPackage)}(?![\\w.-])`, 'g'), next.proPackage);
  const scoped = old.npmPackage.startsWith('@');
  if (old.npmPackage !== next.npmPackage && scoped) {
    swap(new RegExp(`${escape(old.npmPackage)}(?![\\w.-])`, 'g'), next.npmPackage);
    // In a registry URL, the slash is encoded: https://registry.npmjs.org/@scope%2fname.
    const [scope, name] = old.npmPackage.split('/');
    swap(new RegExp(`${escape(scope)}%2f${escape(name)}(?![\\w.-])`, 'gi'), next.npmPackage.replace('/', '%2f'));
  }
  // A package in the scope named after a command, such as one the package may move to, follows both.
  old.commands.forEach((command, i) => {
    const from = `${old.npmScope}/${command}`;
    const to = `${next.npmScope}/${next.commands[i] ?? next.commands[0]}`;
    if (from !== to && from !== old.npmPackage) swap(new RegExp(`${escape(from)}(?![\\w.-])`, 'g'), to);
  });
  if (old.npmScope !== next.npmScope) swap(new RegExp(`${escape(old.npmScope)}(?![\\w-])`, 'g'), next.npmScope);
  if (old.npmPackage !== next.npmPackage && !scoped) {
    swap(new RegExp(`\\b(npx|npm (?:install|i|view|info|publish|deprecate)(?: -g| --global)?) ${escape(old.npmPackage)}(?![\\w-])`, 'g'), (_m, before) => `${before} ${next.npmPackage}`);
    swap(new RegExp(`node_modules/${escape(old.npmPackage)}(?![\\w.-])`, 'g'), `node_modules/${next.npmPackage}`);
    swap(new RegExp(`registry\\.npmjs\\.org/${escape(old.npmPackage)}(?![\\w.-])`, 'g'), `registry.npmjs.org/${next.npmPackage}`);
    if (!old.commands.includes(old.npmPackage)) swap(new RegExp(word(old.npmPackage), 'g'), next.npmPackage);
  }
  old.commands.forEach((command, i) => {
    const to = next.commands[i] ?? next.commands[0];
    if (to !== command) swap(new RegExp(word(command), 'g'), to);
  });
  if (old.name !== next.name) swap(new RegExp(`\\b${escape(old.name)}\\b`, 'g'), next.name);
  return { text, count };
}

/** Renames the product in `repo`. Returns the files changed, with their counts. */
export function rename(options, repo = REPO) {
  const brandPath = join(repo, 'packages/cli/brand.json');
  const old = JSON.parse(readFileSync(brandPath, 'utf8'));
  const next = renamed(old, options);
  const changes = [];
  for (const file of docFiles(repo)) {
    const path = join(repo, file);
    const { text, count } = replaceBrand(readFileSync(path, 'utf8'), old, next);
    if (count === 0) continue;
    changes.push({ file, count });
    if (!options.dryRun) writeFileSync(path, text);
  }
  if (!options.dryRun) {
    writeFileSync(brandPath, `${JSON.stringify(next, null, 2)}\n`);
    applyBrand(repo);
  }
  return { old, next, changes };
}

/** Options from the command line. */
export function parseArgs(args) {
  const options = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const value = () => {
      const v = args[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${arg} needs a value.`);
      return v;
    };
    if (arg === '--name') options.name = value();
    else if (arg === '--commands') options.commands = value().split(',').map((c) => c.trim()).filter(Boolean);
    else if (arg === '--npm-package') options.npmPackage = value();
    else if (arg === '--scope') options.scope = value();
    else if (arg === '--pro-package') options.proPackage = value();
    else if (arg === '--dry-run') options.dryRun = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (Object.keys(options).filter((k) => k !== 'dryRun').length === 0) throw new Error('Give at least one of --name, --commands, --npm-package and --scope.');
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let result;
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
    result = rename(options);
  } catch (error) {
    process.stderr.write(`${error.message}\n\nUsage: node scripts/rename.mjs --name <Name> --commands <a,b> --npm-package <package> --scope <@scope> [--dry-run]\n`);
    process.exit(1);
  }
  const { old, next, changes } = result;
  const verb = options.dryRun ? 'Would rename' : 'Renamed';
  process.stdout.write(`${verb} ${old.name} to ${next.name}: commands ${next.commands.join(', ')}, npm package ${next.npmPackage}, scope ${next.npmScope}.\n`);
  if (next.formerCommands.length > 0) process.stdout.write(`Former commands, which keep working with a notice: ${next.formerCommands.join(', ')}.\n`);
  process.stdout.write(`\n${options.dryRun ? 'Would change' : 'Changed'} ${changes.length} file${changes.length === 1 ? '' : 's'}:\n${changes.map((c) => `  ${c.file} (${c.count})`).join('\n')}\n`);
  if (!options.dryRun) {
    process.stdout.write('  packages/cli/brand.json\n  packages/cli/package.json\n  package-lock.json\n\nNext: npm install, npm run build and npm test, then review the diff. See docs/rename.md.\n');
  }
}
