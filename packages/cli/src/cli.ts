#!/usr/bin/env node
import { processIo } from './io.js';
import { main } from './main.js';

// A former command's entry file, from before a rename, says which command was typed. It's read
// once and removed, so processes the CLI starts, such as adapters, don't see it.
const invokedAs = process.env.DS_SCANNER_INVOKED_AS;
delete process.env.DS_SCANNER_INVOKED_AS;

process.exitCode = await main(process.argv.slice(2), processIo(), invokedAs);
