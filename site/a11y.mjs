// Checks the built site's pages with axe-core, as the browser gets them before any script
// runs, so it also checks that every page reads without JavaScript.
//
//   node site/a11y.mjs [<dir>]     checks every page under site/dist (the marketing site and the docs), or <dir>
//
// jsdom lays nothing out, so axe can't measure color contrast here: the design system's token pairs
// are checked for contrast in both themes instead (see site/brand/). Every other rule runs.

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AXE = readFileSync(join(REPO, 'node_modules/axe-core/axe.min.js'), 'utf8');

/** Every page under `out`, the sample report's included, as paths from `out`. */
export function sitePages(out) {
  return readdirSync(out, { recursive: true })
    .map((f) => f.split(sep).join('/'))
    .filter((f) => f.endsWith('.html'))
    .sort();
}

/** The axe violations on one page, as "rule (n): what to fix, at selector". */
export async function violations(out, page) {
  const dom = new JSDOM(readFileSync(join(out, page), 'utf8'), { runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  try {
    dom.window.eval(AXE);
    const result = await dom.window.axe.run(dom.window.document, { resultTypes: ['violations'] });
    return result.violations.map((v) => `${v.id} (${v.nodes.length}): ${v.help}, at ${v.nodes[0].target.join(' ')}`);
  } finally {
    dom.window.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = resolve(process.argv[2] ?? join(REPO, 'site/dist'));
  let failed = 0;
  const pages = sitePages(out);
  for (const page of pages) {
    const found = await violations(out, page);
    if (found.length === 0) continue;
    failed++;
    console.log(`${page}:\n${found.map((f) => `  ${f}`).join('\n')}`);
  }
  console.log(failed === 0 ? `All ${pages.length} pages pass the accessibility check.` : `${failed} of ${pages.length} pages have accessibility problems.`);
  process.exit(failed === 0 ? 0 : 1);
}
