import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { brand } from '../brand.js';
import {
  PLATFORMS,
  frameworkPlatforms,
  sortPlatforms,
  type Platform,
} from '../platforms.js';
import type { TokensConfig } from '../config/config.js';
import { aliasedPackage, dependencySpec, findInstalledPackage, findPackages, usedDependencies, type PackageInfo } from './packages.js';
import { findDesignTokens } from './tokens.js';

/** A package that uses components: any package.json that no other package in the repo depends on. */
export interface App {
  pkg: PackageInfo;
  /** Platforms implied by the app's framework dependencies. */
  frameworks: Platform[];
}

/** A dependency that might be a design system package. */
export interface Candidate {
  name: string;
  /** Folders of the apps that depend on it. */
  usedBy: string[];
  /** The package's own package.json, from the repo or node_modules, when it can be found. */
  info?: PackageInfo;
  /** True when the package lives in this repo. */
  local: boolean;
  /** True when the package looks like a design system and is preselected in the prompt. */
  suggested: boolean;
}

export interface RepoAnalysis {
  root: string;
  apps: App[];
  /** Every dependency of every app, as candidates; `candidates` is the filtered, sorted subset. */
  dependencies: Map<string, Candidate>;
  candidates: Candidate[];
  warnings: string[];
}

/**
 * Dependencies that are frameworks or tooling, never a design system. Left out of the
 * candidate list but still accepted by --ds.
 */
const NOT_DS_EXACT = new Set([
  'react', 'react-dom', 'react-native', 'react-native-web', 'vue', 'lit', 'lit-html', 'lit-element',
  'typescript', 'tslib', 'rxjs', 'zone.js', 'expo', 'next', 'nuxt', 'vite', 'webpack', 'rollup',
  'esbuild', 'parcel', 'jest', 'vitest', 'karma', 'jasmine-core', 'prettier', 'eslint', 'storybook',
  'postcss', 'autoprefixer', 'sass', 'less', 'tailwindcss', 'core-js', 'regenerator-runtime',
]);
const NOT_DS_PREFIXES = [
  '@types/', '@angular/', '@angular-devkit/', '@babel/', '@vue/', '@vitejs/', '@nuxt/', '@next/',
  '@testing-library/', '@storybook/', '@react-native/', '@react-native-community/cli', '@lit/',
  '@typescript-eslint/', 'eslint-', '@eslint/', 'jest-', '@jest/', 'babel-', '@expo/', 'expo-',
];

/** Names that read like a design system package. */
const DS_NAME = /design-?system|(^|[@/-])ds([/-]|$)|ui-?kit|(^|[/-])ui([/-]|$)|components?$/i;

export function isFrameworkOrTooling(name: string): boolean {
  return NOT_DS_EXACT.has(name) || NOT_DS_PREFIXES.some((prefix) => name.startsWith(prefix));
}

export async function analyzeRepo(root: string): Promise<RepoAnalysis> {
  const { packages, warnings } = await findPackages(root);

  // A package another package in the repo depends on is a library (a design system, a
  // shared util), not an app. Everything else is an app if it has any dependencies.
  const localByName = new Map<string, PackageInfo>();
  for (const pkg of packages) if (pkg.name) localByName.set(pkg.name, pkg);
  // A dependency can name a package in the repo under another name, as pnpm's workspace aliases do.
  const localOf = (pkg: PackageInfo, name: string) => localByName.get(name) ?? localByName.get(aliasedPackage(dependencySpec(pkg, name)) ?? '');
  const dependedOn = new Set<string>();
  for (const pkg of packages) {
    for (const name of [...usedDependencies(pkg), ...Object.keys(pkg.peerDependencies)]) {
      const local = localOf(pkg, name);
      if (local?.name) dependedOn.add(local.name);
    }
  }
  const apps: App[] = packages
    .filter((pkg) => !(pkg.name && dependedOn.has(pkg.name)) && usedDependencies(pkg).length > 0)
    .map((pkg) => ({ pkg, frameworks: frameworkPlatforms(usedDependencies(pkg)) }));

  const dependencies = new Map<string, Candidate>();
  for (const app of apps) {
    for (const name of usedDependencies(app.pkg)) {
      let candidate = dependencies.get(name);
      if (!candidate) {
        const local = localOf(app.pkg, name);
        candidate = { name, usedBy: [], info: local, local: Boolean(local), suggested: false };
        dependencies.set(name, candidate);
      }
      candidate.usedBy.push(app.pkg.dir);
    }
  }

  const candidates = [...dependencies.values()].filter((c) => !isFrameworkOrTooling(c.name));
  for (const candidate of candidates) {
    candidate.info ??= await findInstalledPackage(root, candidate.usedBy[0] ?? '', candidate.name);
    candidate.suggested = candidate.local || DS_NAME.test(candidate.name);
  }
  candidates.sort(
    (a, b) =>
      Number(b.suggested) - Number(a.suggested) ||
      b.usedBy.length - a.usedBy.length ||
      a.name.localeCompare(b.name),
  );

  return { root, apps, dependencies, candidates, warnings };
}

/** A platform entry in the generated config. Key order here is the order written to the file. */
export interface PlatformEntry {
  packages: string[];
  manifest?: string | string[];
  tagPrefix?: string;
  paths?: string[];
}

export interface GeneratedConfig {
  $schema: string;
  platforms: Partial<Record<Platform, PlatformEntry>>;
  tokens?: TokensConfig;
}

export interface DetectedPlatform {
  platform: Platform;
  packages: string[];
  apps: string[];
}

export interface InitPlan {
  config: GeneratedConfig;
  detected: DetectedPlatform[];
  /** Things the user should know or check, printed after the config is written. */
  notes: string[];
  /** The design tokens found, for token coverage. */
  tokens?: { files: string[]; count: number; modules?: string[] };
}

/** Decides which platform a design system package belongs to. */
export function packagePlatforms(candidate: Candidate, apps: App[]): { platforms: Platform[]; guessed: boolean } {
  const info = candidate.info;
  if (info?.customElements) return { platforms: ['web-components'], guessed: false };
  if (info) {
    const own = frameworkPlatforms([
      ...Object.keys(info.peerDependencies),
      ...Object.keys(info.dependencies),
    ]);
    if (own.length > 0) return { platforms: own, guessed: false };
  }
  // Not installed or no framework dependency: fall back to the apps that use it.
  const fromApps = apps
    .filter((app) => candidate.usedBy.includes(app.pkg.dir))
    .flatMap((app) => app.frameworks);
  return { platforms: sortPlatforms(fromApps), guessed: true };
}

/** Builds the config for the chosen design system packages. */
export async function planConfig(analysis: RepoAnalysis, dsNames: string[]): Promise<InitPlan> {
  const notes: string[] = [];
  const byPlatform = new Map<Platform, Candidate[]>();

  for (const name of dsNames) {
    const candidate = analysis.dependencies.get(name);
    if (!candidate) continue; // Validated by the caller.
    candidate.info ??= await findInstalledPackage(analysis.root, candidate.usedBy[0] ?? '', name);
    const { platforms, guessed } = packagePlatforms(candidate, analysis.apps);
    if (platforms.length === 0) {
      notes.push(`Could not tell which platform ${name} is for; it is not in the config. Add it by hand.`);
      continue;
    }
    if (guessed) {
      notes.push(
        `${name} is not installed, so its platform (${platforms.join(', ')}) was guessed from the apps that use it.`,
      );
    }
    for (const platform of platforms) {
      byPlatform.set(platform, [...(byPlatform.get(platform) ?? []), candidate]);
    }
  }

  const platforms: GeneratedConfig['platforms'] = {};
  const detected: DetectedPlatform[] = [];
  const multiApp = analysis.apps.length > 1;

  for (const platform of PLATFORMS) {
    const packages = byPlatform.get(platform);
    if (!packages) continue;
    const appDirs = [...new Set(packages.flatMap((c) => c.usedBy))].sort();
    const entry: PlatformEntry = { packages: packages.map((c) => c.name) };

    if (platform === 'web-components') {
      const manifests = packages
        .filter((c) => c.info?.customElements)
        .map((c) => posix.join(c.info!.dir, c.info!.customElements!));
      if (manifests.length > 0) {
        entry.manifest = manifests.length === 1 ? manifests[0] : manifests;
        const prefix = commonTagPrefix(await readManifestTags(analysis.root, manifests));
        if (prefix) entry.tagPrefix = prefix;
      } else {
        notes.push('No Custom Elements Manifest found for the web component packages. Add "manifest" by hand.');
      }
    }

    // In a monorepo, scope each platform to its apps. An app at the repo root covers everything.
    if (multiApp && !appDirs.includes('')) entry.paths = appDirs.map((dir) => `${dir}/**`);

    platforms[platform] = entry;
    detected.push({ platform, packages: entry.packages, apps: appDirs });
  }

  // Apps on a known platform that use none of the chosen packages are worth a mention.
  const covered = new Set(detected.flatMap((d) => d.apps));
  for (const app of analysis.apps) {
    if (app.frameworks.length > 0 && !covered.has(app.pkg.dir)) {
      notes.push(`${app.pkg.dir || 'The repo root'} uses none of the design system packages and will not be scanned.`);
    }
  }

  // The design tokens, for token coverage, when the design system's packages have them.
  const tokens = detected.length > 0 ? await findDesignTokens(analysis, dsNames) : undefined;
  if (tokens) notes.push(...tokens.notes);

  // Key order is the order written: $schema, platforms, tokens.
  const config: GeneratedConfig = {
    $schema: brand.configSchemaUrl,
    platforms,
    ...(tokens && { tokens: tokens.config }),
  };
  return { config, detected, notes, ...(tokens && { tokens: { files: tokens.config.files, count: tokens.count, ...(tokens.config.modules ? { modules: tokens.config.modules } : {}) } }) };
}

async function readManifestTags(root: string, manifests: string[]): Promise<string[]> {
  const tags: string[] = [];
  for (const manifest of manifests) {
    try {
      const json = JSON.parse(await readFile(join(root, manifest), 'utf8')) as {
        modules?: { declarations?: { tagName?: unknown }[] }[];
      };
      for (const mod of json.modules ?? []) {
        for (const declaration of mod.declarations ?? []) {
          if (typeof declaration.tagName === 'string') tags.push(declaration.tagName);
        }
      }
    } catch {
      // Unreadable manifest: no prefix. The scan reports manifest problems itself.
    }
  }
  return tags;
}

/** The prefix shared by all tags, up to and including its last hyphen: "failte-" for failte-button and failte-card. */
export function commonTagPrefix(tags: string[]): string | undefined {
  const [first, ...rest] = tags;
  if (first === undefined) return undefined;
  let prefix = first;
  for (const tag of rest) {
    while (!tag.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  const hyphen = prefix.lastIndexOf('-');
  return hyphen > 0 ? prefix.slice(0, hyphen + 1) : undefined;
}
