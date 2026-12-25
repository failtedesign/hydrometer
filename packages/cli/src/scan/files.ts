import { readdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import type { ScanConfig } from '../config/config.js';
import { globToRegExp, matchesAny } from './glob.js';

/** Folders never read, at any depth. */
const NEVER_READ = new Set(['node_modules', '.git']);

/** Left out of every scan: tests, stories and build output. `scan.ignore` adds to these. */
export const DEFAULT_IGNORE = ['**/*.test.*', '**/*.spec.*', '**/*.stories.*', '**/dist/'];

/** The files a scan reads, and the ones ignore patterns left out. */
export interface FileList {
  files: string[];
  /** Ignored files, and ignored folders that were not walked, which end in `/`. */
  ignored: string[];
}

export interface ListOptions {
  /** Absolute folders to leave out without recording them, such as the results folder. */
  skip?: string[];
  /** Patterns of files to leave out, as in `paths`. */
  ignore?: string[];
}

/** A file and the names of the config entries that cover it. */
export interface AssignedFile {
  file: string;
  entries: string[];
}

/**
 * Every file under root, as sorted paths from the root with forward slashes, less the ignored
 * ones. Symbolic links are not followed. A folder pattern, one ending in `/` or `/**`, also stops
 * the walk at the folders it matches, so a large `dist` folder is never listed.
 */
export async function listFiles(root: string, options: ListOptions = {}): Promise<FileList> {
  const files: string[] = [];
  const ignored: string[] = [];
  const skipped = new Set((options.skip ?? []).map((dir) => resolve(dir)));
  const ignore = options.ignore ?? [];
  const filePatterns = ignore.map(globToRegExp);
  const folderPatterns = ignore.filter((p) => p.endsWith('/') || p.endsWith('/**')).map(globToRegExp);
  const base = resolve(root);

  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const fromRoot = relative(base, path).split(sep).join('/');
      if (entry.isDirectory()) {
        if (NEVER_READ.has(entry.name) || skipped.has(path)) continue;
        if (matchesAny(fromRoot, folderPatterns)) ignored.push(`${fromRoot}/`);
        else await walk(path);
      } else if (entry.isFile()) {
        (matchesAny(fromRoot, filePatterns) ? ignored : files).push(fromRoot);
      }
    }
  }

  await walk(base);
  return { files: files.sort(), ignored: ignored.sort() };
}

/** Assigns each file to the entries whose `paths` match it. An entry without `paths` covers every file. */
export function assignFiles(files: string[], config: ScanConfig): AssignedFile[] {
  const entries = Object.entries(config.platforms).map(([name, entry]) => ({
    name,
    patterns: entry?.paths?.map(globToRegExp),
  }));
  const assigned: AssignedFile[] = [];
  for (const file of files) {
    const matching = entries.filter((e) => !e.patterns || matchesAny(file, e.patterns)).map((e) => e.name);
    if (matching.length > 0) assigned.push({ file, entries: matching });
  }
  return assigned;
}
