import { readFileSync } from 'node:fs';

/** The CLI's version, from its package.json. Results record it, so they can be traced to the scanner that wrote them. */
export const VERSION: string = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;

/** The version of the snapshot.json and summary.json formats. */
export const RESULTS_SCHEMA_VERSION = '1.6';
