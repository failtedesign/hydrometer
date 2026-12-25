#!/usr/bin/env node
// Copies the repo's LICENSE into packages/cli/. npm puts a LICENSE into a package only from the
// package's own folder, so without this the published CLI would ship without its license.
import { copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = join(dirname(fileURLToPath(import.meta.url)), '..');
copyFileSync(join(cli, '..', '..', 'LICENSE'), join(cli, 'LICENSE'));
