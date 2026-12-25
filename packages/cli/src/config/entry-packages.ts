import { join } from 'node:path';
import { manifestPackage } from '../catalog/draft.js';
import { manifestPaths } from '../catalog/manifest.js';
import { entryAdapter, type ScanConfig } from './config.js';

/** An entry's design system packages: its `packages`, and for web components the package each manifest belongs to. */
export function entryPackages(root: string, entry: string, settings: ScanConfig['platforms'][string]): string[] {
  const packages = [...(settings.packages ?? [])];
  if (entryAdapter(entry, settings) === 'web-components') {
    for (const manifest of manifestPaths(settings.manifest)) packages.push(manifestPackage(root, join(root, manifest.replace(/^\.\//, ''))));
  }
  return packages;
}
