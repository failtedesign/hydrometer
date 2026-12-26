import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CATALOG_FILE } from '../constants.js';
import type { CatalogComponentInfo } from 'ds-scanner-contract';
import { componentName } from './selector.js';

/**
 * The names a catalog gives each config entry's components, keyed by entry name, as written: an
 * Angular component's can be its whole selector, such as `ftng-badge, ftng-label`.
 */
export type CatalogNames = Record<string, string[]>;

/** Each config entry's catalog components, with their canonical names and classes, for adapters. */
export type CatalogComponentsByEntry = Record<string, CatalogComponentInfo[]>;

/**
 * A catalog component: its canonical name, its name in each config entry, and its subcomponents.
 * Each name is the one instances go by: for an Angular selector list, its first element name.
 */
export interface CatalogComponent {
  canonical: string;
  platforms: Record<string, string>;
  subcomponents: string[];
  /** The class of each config entry's component, from the catalog's optional `classes`: Angular's `FtngCloseIconComponent`. */
  classes?: Record<string, string>;
}

/**
 * Reads the catalog beside a config, for the names each entry's design system components go by,
 * such as Angular's `ftng-card`. No catalog gives no names. A catalog that can't be read gives a
 * warning instead, and the scan goes on without it.
 */
export interface LoadedCatalog {
  names: CatalogNames;
  components: CatalogComponent[];
  /** The components of each entry, for the adapters' `catalogComponents`. */
  byEntry: CatalogComponentsByEntry;
  missing?: true;
  warning?: string;
}

export function loadCatalogNames(dir: string, shownDir: string): LoadedCatalog {
  const path = join(dir, CATALOG_FILE);
  if (!existsSync(path)) return { names: {}, components: [], byEntry: {}, missing: true };
  const shown = shownDir === '.' || shownDir === '' ? CATALOG_FILE : `${shownDir.replace(/\/$/, '')}/${CATALOG_FILE}`;
  let catalog: unknown;
  try {
    catalog = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    return { names: {}, components: [], byEntry: {}, warning: `${shown} isn't valid JSON (${(error as Error).message}), so it isn't used.` };
  }
  const components = (catalog as { components?: unknown })?.components;
  if (!Array.isArray(components)) return { names: {}, components: [], byEntry: {}, warning: `${shown} has no "components" list, so it isn't used.` };
  const names: CatalogNames = {};
  const list: CatalogComponent[] = [];
  for (const component of components) {
    const platforms = (component as { platforms?: unknown })?.platforms;
    if (!platforms || typeof platforms !== 'object') continue;
    const named: Record<string, string> = {};
    for (const [entry, name] of Object.entries(platforms)) {
      if (typeof name !== 'string' || !name) continue;
      (names[entry] ??= []).push(name);
      named[entry] = componentName(name);
    }
    const { canonical, subcomponents, classes } = component as { canonical?: unknown; subcomponents?: unknown; classes?: unknown };
    if (typeof canonical === 'string' && canonical) {
      const subs = Array.isArray(subcomponents) ? subcomponents.filter((s): s is string => typeof s === 'string') : [];
      const classOf: Record<string, string> = {};
      if (classes && typeof classes === 'object' && !Array.isArray(classes)) {
        for (const [entry, name] of Object.entries(classes)) if (typeof name === 'string' && name && named[entry]) classOf[entry] = name;
      }
      list.push({ canonical, platforms: named, subcomponents: subs, ...(Object.keys(classOf).length > 0 ? { classes: classOf } : {}) });
    }
  }
  const byEntry: CatalogComponentsByEntry = {};
  for (const c of list) {
    for (const [entry, name] of Object.entries(c.platforms)) {
      (byEntry[entry] ??= []).push({ name, canonical: c.canonical, ...(c.classes?.[entry] ? { class: c.classes[entry] } : {}) });
    }
  }
  return { names, components: list, byEntry };
}

