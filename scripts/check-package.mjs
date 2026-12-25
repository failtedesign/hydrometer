#!/usr/bin/env node
// Checks the CLI package as npm would publish it: packs packages/cli, checks the files in
// the tarball, installs the tarball into an empty folder, and runs each of its commands there:
// --version, adapters, a scan of samples/ and a report of it. Run it after npm run build, on each Node version
// the CLI supports. CI runs it before every release.
//
// Usage: node scripts/check-package.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(REPO, 'packages/cli');

/** Packs the CLI into `folder`. Returns the tarball's path and the files in it. */
export function pack(folder, cli = CLI) {
  const out = execFileSync('npm', ['pack', '--json', '--pack-destination', folder], { cwd: cli, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const json = JSON.parse(out);
  // npm 10 and 11 print a list; npm 12 prints an object keyed by package name.
  const packed = Array.isArray(json) ? json[0] : Object.values(json)[0];
  return { tarball: join(folder, packed.filename), files: packed.files.map((f) => f.path).sort() };
}

/** What's wrong with a tarball's file list, if anything: files it must have, and files it mustn't. */
export function checkFiles(files, brand) {
  const problems = [];
  const required = [
    'LICENSE',
    'package.json',
    'brand.json',
    'schema/config.v1.json',
    'dist/cli.js',
    'vendor/contract/contract.json',
    ...(brand.formerCommands ?? []).map((c) => `dist/bin/${c}.js`),
  ];
  for (const file of required) if (!files.includes(file)) problems.push(`missing ${file}`);
  for (const file of files) {
    const source = /\.(m|c)?tsx?$/.test(file) && !/\.d\.(m|c)?ts$/.test(file);
    if (/^(src|test|scripts)\//.test(file) || source || /\.(test|spec)\./.test(file) || /\.map$/.test(file) || /(^|\/)tsconfig.*\.json$/.test(file)) {
      problems.push(`shouldn't hold ${file}`);
    }
  }
  return problems;
}

/** Installs a tarball into a new folder, as a user would, with nothing else. Returns the folder. */
export function install(tarball, parent) {
  const dir = join(parent, 'install');
  mkdirSync(dir);
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: 'check-package', private: true }, null, 2)}\n`);
  // The CLI has no dependencies, so nothing is fetched.
  execFileSync('npm', ['install', tarball, '--no-audit', '--no-fund', '--offline', '--ignore-scripts'], { cwd: dir, stdio: 'pipe' });
  return dir;
}

/** Runs one installed command, and returns its exit code and output. */
function run(dir, command, args) {
  const bin = join(dir, 'node_modules', '.bin', process.platform === 'win32' ? `${command}.cmd` : command);
  const result = spawnSync(bin, args, { cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });
  return { code: result.status, out: result.stdout ?? '', err: result.stderr ?? '' };
}

/** Runs each command of the installed package. Returns what went wrong, if anything. */
export function runCommands(dir, brand, version, samples = join(REPO, 'samples')) {
  const problems = [];
  for (const command of [...brand.commands, ...(brand.formerCommands ?? [])]) {
    const former = !brand.commands.includes(command);
    const v = run(dir, command, ['--version']);
    if (v.code !== 0 || v.out.trim() !== version) problems.push(`${command} --version gave ${JSON.stringify(v.out.trim())} (exit ${v.code}), not ${version}`);
    if (former && !v.err.includes(`${command} is now ${brand.commands[0]}.`)) problems.push(`${command} didn't say it's now ${brand.commands[0]}`);
    const a = run(dir, command, ['adapters']);
    if (a.code !== 0 || !a.out.includes('Built-in adapters')) problems.push(`${command} adapters failed (exit ${a.code}): ${a.err.trim()}`);
    const out = join(dir, `scan-${command}`);
    const s = run(dir, command, ['scan', samples, '--out', out]);
    if (s.code !== 0 || !existsSync(join(out, 'samples', 'snapshot.json'))) problems.push(`${command} scan samples failed (exit ${s.code}): ${s.err.trim()}`);
    const r = run(dir, command, ['report', out]);
    if (r.code !== 0) problems.push(`${command} report failed (exit ${r.code}): ${r.err.trim()}`);
  }
  return problems;
}

/** Packs, checks, installs and runs the package. Returns the problems, and what was checked. */
export function checkPackage(cli = CLI) {
  const brand = JSON.parse(readFileSync(join(cli, 'brand.json'), 'utf8'));
  const { version } = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8'));
  const tmp = mkdtempSync(join(tmpdir(), 'check-package-'));
  try {
    const { tarball, files } = pack(tmp, cli);
    const problems = checkFiles(files, brand);
    if (problems.length === 0) problems.push(...runCommands(install(tarball, tmp), brand, version));
    return { problems, files: files.length, commands: [...brand.commands, ...(brand.formerCommands ?? [])] };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!existsSync(join(CLI, 'dist', 'cli.js'))) {
    process.stderr.write('Build the CLI first: npm run build\n');
    process.exit(1);
  }
  const { problems, files, commands } = checkPackage();
  if (problems.length > 0) {
    process.stderr.write(`The package isn't ready to publish:\n${problems.map((p) => `  ${p}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`The package is ready to publish, on Node ${process.versions.node}: ${files} files; ${commands.join(' and ')} ran --version, adapters, a scan of samples/ and its report from the installed tarball.\n`);
}
