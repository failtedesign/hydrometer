/**
 * The helpers the CLI gives an extension when it loads it. An extension uses these rather
 * than importing the CLI, so it runs with whichever copy of the CLI loaded it. They're part of the
 * extension contract: removing or changing one is a major change.
 */
export { brand, command } from '../brand.js';
export { UsageError } from '../errors.js';
export { formatJson } from '../json.js';
export { VERSION } from '../version.js';

/** The helpers, as one object. */
export type Api = typeof import('./api.js');
