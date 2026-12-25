#!/usr/bin/env node
// Copies the design system the reports use into vendor/report/, which ships with the CLI: its
// tokens, its Light and Dark wordmarks, and its fonts with their licenses. A report embeds them, so it
// stays one file that works offline. They come from the website's brand files, site/brand/, so the
// reports and the site look the same; replacing those files rebrands both (see docs/rename.md).
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(cli, '..', '..');
const target = join(cli, 'vendor', 'report');
rmSync(target, { recursive: true, force: true });
mkdirSync(join(target, 'fonts'), { recursive: true });

const site = JSON.parse(readFileSync(join(root, 'site', 'brand', 'site.json'), 'utf8'));
copyFileSync(join(root, 'site', 'brand', 'tokens.json'), join(target, 'tokens.json'));
copyFileSync(join(root, 'docs', site.wordmarkLight), join(target, 'logo-light.svg'));
copyFileSync(join(root, 'docs', site.wordmarkDark), join(target, 'logo-dark.svg'));

/** The fonts a report embeds: the website's, less JetBrains Mono's 500 weight, which a report doesn't use. */
const FONTS = [
  { family: 'Inter', pkg: '@fontsource-variable/inter', file: 'inter-latin-wght-normal.woff2', weight: '100 900' },
  { family: 'Bricolage Grotesque', pkg: '@fontsource-variable/bricolage-grotesque', file: 'bricolage-grotesque-latin-wght-normal.woff2', weight: '200 800' },
  { family: 'JetBrains Mono', pkg: '@fontsource/jetbrains-mono', file: 'jetbrains-mono-latin-400-normal.woff2', weight: '400' },
];
for (const font of FONTS) {
  const dir = join(root, 'node_modules', font.pkg);
  copyFileSync(join(dir, 'files', font.file), join(target, 'fonts', font.file));
  copyFileSync(join(dir, 'LICENSE'), join(target, 'fonts', `${font.family.replace(/\s/g, '')}-LICENSE.txt`));
}
writeFileSync(join(target, 'fonts.json'), `${JSON.stringify(FONTS.map(({ family, file, weight }) => ({ family, file, weight })), null, 2)}\n`);
