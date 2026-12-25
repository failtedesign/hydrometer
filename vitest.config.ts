import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    globalSetup: ['packages/cli/test/global-setup.ts'],
    // The tests run the CLI on its own, even where an extension is installed on the machine.
    env: { DS_SCANNER_EXTENSIONS: 'off' },
    // The usual terminal output, plus an HTML page of every test in test-results/report.html.
    reporters: ['default', './packages/cli/test/html-reporter.ts'],
  },
});
