import { readFileSync } from 'node:fs';

/** Product name, command names and URLs. Read from brand.json so a rename touches one file. */
export interface Brand {
  name: string;
  commands: string[];
  /** Commands from before a rename. They keep working, with a notice naming the current command. */
  formerCommands: string[];
  npmPackage: string;
  npmScope: string;
  /** The extension package the CLI uses when it's installed, in a scope of its own. */
  proPackage: string;
  /** The extension package's own config file, beside the CLI's. Product-neutral, like the CLI's, so a rename never breaks a repo. */
  proConfigFile: string;
  configSchemaUrl: string;
  /** Where the docs website is published, ending in a slash. */
  docsUrl: string;
  /** Where the marketing page is published, ending in a slash. */
  homeUrl: string;
  /** The repo on GitHub, with no slash at the end. Its owner and name are kept through a rename. */
  repoUrl: string;
}

// brand.json sits next to src/ and dist/, so the same relative path works in both.
export const brand: Brand = JSON.parse(readFileSync(new URL('../brand.json', import.meta.url), 'utf8'));

/** The command users type, for help text and hints. */
export const command = brand.commands[0] ?? brand.npmPackage;
