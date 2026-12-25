#!/usr/bin/env node
// Copies the parsers the CLI reads code with, and their licenses, into vendor/, which ships with
// the CLI. The CLI has no runtime dependencies: the parsers are part of the package, not installed.
//   - TypeScript 6, for JavaScript and TypeScript.
//   - Vue's template parser (@vue/compiler-dom), as its self-contained development build, which reports syntax errors, for .vue files.
//   - Angular's compiler (@angular/compiler), for its HTML parser, for Angular templates. It's an ES module
//     in two files, copied as they are; it has no other imports.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor');
mkdirSync(target, { recursive: true });

const typescript = dirname(require.resolve('typescript6/package.json'));
copyFileSync(join(typescript, 'lib', 'typescript.js'), join(target, 'typescript.cjs'));
copyFileSync(join(typescript, 'LICENSE.txt'), join(target, 'typescript-LICENSE.txt'));
copyFileSync(join(typescript, 'ThirdPartyNoticeText.txt'), join(target, 'typescript-ThirdPartyNoticeText.txt'));

const vue = dirname(require.resolve('@vue/compiler-dom/package.json'));
copyFileSync(join(vue, 'dist', 'compiler-dom.global.js'), join(target, 'vue-compiler-dom.js'));
copyFileSync(join(vue, 'LICENSE'), join(target, 'vue-compiler-dom-LICENSE.txt'));

const angular = dirname(require.resolve('@angular/compiler/package.json'));
mkdirSync(join(target, 'angular-compiler'), { recursive: true });
// The source maps aren't shipped, so their references are dropped.
for (const file of ['compiler.mjs', '_index-chunk.mjs']) {
  const code = readFileSync(join(angular, 'fesm2022', file), 'utf8').replace(/\n\/\/# sourceMappingURL=\S+\s*$/, '\n');
  writeFileSync(join(target, 'angular-compiler', file), code);
}
copyFileSync(join(angular, 'LICENSE'), join(target, 'angular-compiler', 'LICENSE.txt'));

// Tailwind's default themes, for token coverage with Tailwind: Tailwind 3's
// from its default config, and Tailwind 4's from its theme.css. Only the namespaces token coverage
// counts are kept, each a map from a utility's key to its CSS value; '' is the key of a bare utility,
// such as `rounded`, and Tailwind 4's spacing is its `--spacing` step.
const tw3 = dirname(require.resolve('tailwindcss3/package.json'));
const tw4 = dirname(require.resolve('tailwindcss4/package.json'));
const flatten = (object, prefix = '') =>
  Object.entries(object).flatMap(([key, value]) => {
    const name = key === 'DEFAULT' ? prefix.replace(/-$/, '') : `${prefix}${key}`;
    if (value && typeof value === 'object' && !Array.isArray(value)) return flatten(value, `${name}-`);
    return [[name, Array.isArray(value) ? (typeof value[1] === 'object' ? value[0] : value.join(', ')) : String(value)]];
  });
const v3 = require(join(tw3, 'lib', 'public', 'default-theme.js')).default;
const palette = require(join(tw3, 'lib', 'public', 'colors.js')).default;
const deprecated = new Set(['lightBlue', 'warmGray', 'trueGray', 'coolGray', 'blueGray']);
const colors3 = {};
for (const name of Object.keys(palette)) if (!deprecated.has(name)) colors3[name] = palette[name];
const themes = {
  3: {
    color: Object.fromEntries(flatten(colors3)),
    spacing: Object.fromEntries(flatten(v3.spacing)),
    text: Object.fromEntries(flatten(v3.fontSize)),
    font: Object.fromEntries(flatten(v3.fontFamily)),
    'font-weight': Object.fromEntries(flatten(v3.fontWeight)),
    leading: Object.fromEntries(flatten(v3.lineHeight)),
    tracking: Object.fromEntries(flatten(v3.letterSpacing)),
    radius: Object.fromEntries(flatten(v3.borderRadius)),
    shadow: Object.fromEntries(flatten(v3.boxShadow)),
  },
  4: { color: {}, spacing: {}, text: {}, font: {}, 'font-weight': {}, leading: {}, tracking: {}, radius: {}, shadow: {} },
};
const css = readFileSync(join(tw4, 'theme.css'), 'utf8');
for (const [, block] of css.matchAll(/@theme default[^{]*\{([^}]*)\}/g)) {
  for (const [, name, value] of block.matchAll(/--([\w.-]+):\s*([^;]+);/g)) {
    if (name.includes('--')) continue;
    const clean = value.replace(/\s+/g, ' ').trim();
    const namespace = ['font-weight', 'color', 'spacing', 'text', 'font', 'leading', 'tracking', 'radius', 'shadow'].find((n) => name === n || name.startsWith(`${n}-`));
    if (namespace) themes[4][namespace][name === namespace ? '' : name.slice(namespace.length + 1)] = clean;
  }
}
writeFileSync(join(target, 'tailwind-themes.json'), `${JSON.stringify(themes)}\n`);
copyFileSync(join(tw4, 'LICENSE'), join(target, 'tailwind-LICENSE.txt'));
