#!/usr/bin/env node
// Writes dist/bin/<command>.js for each command in brand.json's formerCommands, the commands from
// before a rename. Each runs the CLI as usual, after telling it which command was typed, so it can
// print a notice naming the current command. package.json's bin points them here (npm run brand).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..');
const brand = JSON.parse(readFileSync(join(cli, 'brand.json'), 'utf8'));
const dir = join(cli, 'dist', 'bin');
rmSync(dir, { recursive: true, force: true });
const former = (brand.formerCommands ?? []).filter((c) => !brand.commands.includes(c));
if (former.length > 0) mkdirSync(dir, { recursive: true });
for (const command of former) {
  writeFileSync(
    join(dir, `${command}.js`),
    `#!/usr/bin/env node\n// The former command ${command}, written by scripts/write-bins.mjs from brand.json.\nprocess.env.DS_SCANNER_INVOKED_AS = ${JSON.stringify(command)};\nawait import('../cli.js');\n`,
    { mode: 0o755 },
  );
}
