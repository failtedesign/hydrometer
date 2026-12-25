import { join } from 'node:path';
import { readText } from '../parse/typescript.js';

/**
 * The custom element tags a Custom Elements Manifest defines, in order, once each: each declaration's
 * `tagName`, and each `custom-element-definition` export's name.
 */
export function manifestTags(manifest: unknown): string[] {
  const tags: string[] = [];
  const add = (tag: unknown) => {
    if (typeof tag === 'string' && tag && !tags.includes(tag)) tags.push(tag);
  };
  const modules = (manifest as { modules?: unknown } | null)?.modules;
  for (const mod of Array.isArray(modules) ? modules : []) {
    const declarations = (mod as { declarations?: unknown } | null)?.declarations;
    for (const declaration of Array.isArray(declarations) ? declarations : []) add((declaration as { tagName?: unknown } | null)?.tagName);
    const exports = (mod as { exports?: unknown } | null)?.exports;
    for (const exported of Array.isArray(exports) ? exports : []) {
      const { kind, name } = (exported ?? {}) as { kind?: unknown; name?: unknown };
      if (kind === 'custom-element-definition') add(name);
    }
  }
  return tags;
}

/** The manifests an entry's `manifest` names, as written: one path or a list. */
export function manifestPaths(manifest: unknown): string[] {
  if (typeof manifest === 'string') return [manifest];
  return Array.isArray(manifest) ? manifest.filter((m): m is string => typeof m === 'string') : [];
}

/**
 * Reads the manifests an entry names, relative to the repo root, for the tags they define. A
 * manifest that can't be read, isn't valid JSON or defines no tags gives a problem instead, and
 * the others are still read.
 */
export function readManifests(root: string, manifest: unknown): { tags: string[]; problems: { file: string; message: string }[] } {
  const tags: string[] = [];
  const problems: { file: string; message: string }[] = [];
  for (const written of manifestPaths(manifest)) {
    const file = written.replace(/^\.\//, '');
    const text = readText(join(root, file));
    if (typeof text !== 'string') {
      problems.push({ file, message: `${file}: ${text.unreadable}, so the Custom Elements Manifest isn't used.` });
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      problems.push({ file, message: `${file} isn't valid JSON (${(error as Error).message}), so the Custom Elements Manifest isn't used.` });
      continue;
    }
    const found = manifestTags(json);
    if (found.length === 0) problems.push({ file, message: `${file} defines no custom element tags.` });
    for (const tag of found) if (!tags.includes(tag)) tags.push(tag);
  }
  return { tags, problems };
}
