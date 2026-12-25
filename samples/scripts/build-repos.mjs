// Builds one repo per sample app from samples/, for testing multi-repo scans and reach.
//
//   node samples/scripts/build-repos.mjs <dir>
//
// Writes <dir>/web-react, <dir>/mobile-rn, <dir>/web-vue, <dir>/web-angular, <dir>/web-components,
// <dir>/web-tailwind and <dir>/web-tailwind3.
// Each holds its app's files at the root, and the files init would write if the design system were
// installed: a config with an entry for each design system package in the app's package.json, and
// the catalog for those entries. Another script can add files of its own to each. The design tokens are
// installed in node_modules/@failte/tokens, as they would be, and the config names them. Each is a git repo with one
// commit, made with a fixed author and date, so the commit is the same on every build.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const APPS = ['web-react', 'mobile-rn', 'web-vue', 'web-angular', 'web-components', 'web-tailwind', 'web-tailwind3'];
/** The five apps of the audit guide and the site's sample report, one per platform. The Tailwind apps are for token coverage. */
export const GUIDE_APPS = APPS.slice(0, 5);

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

/** The monorepo's entries, each with the design system packages it counts. */
function monorepoEntries(config) {
  return Object.entries(config.platforms).map(([name, settings]) => {
    const { paths: _paths, manifest, ...rest } = settings;
    // An entry with a manifest counts the package the manifest belongs to.
    const packages = settings.packages ?? (manifest ? [readJson(join(root, dirname(manifest), 'package.json')).name] : []);
    return { name, settings: { packages, ...rest } };
  });
}

/** Writes one app's repo to `dir`. */
function buildRepo(app, dir, monorepo, catalog, addFiles) {
  if (existsSync(dir)) throw new Error(`${dir} already exists. Choose an empty folder.`);
  mkdirSync(dir, { recursive: true });
  cpSync(join(root, 'apps', app), dir, { recursive: true });

  const dependencies = Object.keys(readJson(join(dir, 'package.json')).dependencies ?? {});
  const entries = monorepoEntries(monorepo).filter((e) => e.settings.packages.some((p) => dependencies.includes(p)));
  const packages = entries.flatMap((e) => e.settings.packages);

  writeJson(join(dir, 'ds-scanner.config.json'), {
    $schema: monorepo.$schema,
    designSystem: { components: 'ds-components.json' },
    platforms: Object.fromEntries(entries.map((e) => [e.name, e.settings])),
    tokens: { ...monorepo.tokens, files: ['node_modules/@failte/tokens/tokens.json'] },
    scan: monorepo.scan,
  });
  const tokensDir = join(dir, 'node_modules', '@failte', 'tokens');
  mkdirSync(tokensDir, { recursive: true });
  for (const file of ['package.json', 'tokens.json', 'tokens.css', 'tokens.js']) cpSync(join(root, 'packages', 'ds-tokens', file), join(tokensDir, file));

  const names = new Set(entries.map((e) => e.name));
  const components = catalog.components
    .map((c) => ({ ...c, platforms: Object.fromEntries(Object.entries(c.platforms).filter(([p]) => names.has(p))) }))
    .filter((c) => Object.keys(c.platforms).length > 0);
  writeJson(join(dir, 'ds-components.json'), { description: catalog.description, components });
  // Before the commit, so the repo is clean.
  addFiles?.({ app, dir, packages, entries: [...names], components });

  const git = (...args) =>
    execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], {
      cwd: dir,
      stdio: 'pipe',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Sample apps',
        GIT_AUTHOR_EMAIL: 'samples@example.invalid',
        GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
        GIT_COMMITTER_NAME: 'Sample apps',
        GIT_COMMITTER_EMAIL: 'samples@example.invalid',
        GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
      },
    });
  git('init', '--quiet');
  git('add', '--all');
  git('commit', '--quiet', '--no-verify', '-m', `Sample ${app} app`);
}

/**
 * Builds every app's repo under `target`. `addFiles`, if given, writes more files into each repo
 * before its commit, given the app, its folder, its design system packages, its config entries and
 * its catalog components.
 */
export function buildRepos(target, addFiles) {
  const monorepo = readJson(join(root, 'ds-scanner.config.json'));
  const catalog = readJson(join(root, 'ds-components.json'));
  for (const app of APPS) buildRepo(app, join(target, app), monorepo, catalog, addFiles);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node samples/scripts/build-repos.mjs <dir>');
    process.exit(1);
  }
  try {
    buildRepos(resolve(target));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  console.log(`Built ${APPS.length} repos in ${target}: ${APPS.join(', ')}.`);
}
