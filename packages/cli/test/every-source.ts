/**
 * Writes every instance to instances.jsonl, whatever its source, for the test file that imports this.
 * The CLI lists only design system and unresolved instances, but tells every source apart;
 * this test-only extension hands back the whole list, through the extension contract, so tests can see how each was matched.
 */
import type { Extension } from '../src/extension/contract.js';
import { EXTENSION_CONTRACT_VERSION } from '../src/extension/contract.js';
import { useExtension } from '../src/extension/load.js';

const everySource: Extension = {
  name: 'every-source',
  extensionContract: EXTENSION_CONTRACT_VERSION,
  scan: {
    severalRepos: true,
    begin: () => ({ run: { repo: (repo) => ({ instances: [...repo.instances] }) } }),
  },
};

useExtension(everySource);
