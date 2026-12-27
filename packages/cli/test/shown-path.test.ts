import { describe, expect, it } from 'vitest';
import { shownPath } from '../src/shown-path.js';

describe('shownPath', () => {
  it('joins with one kind of separator on Windows, so a typed folder and the names inside it match', () => {
    expect(shownPath('samples-results\\reports', ['2026-12-27T021852Z.html'], 'win32')).toBe('samples-results\\reports\\2026-12-27T021852Z.html');
    expect(shownPath('repos\\samples', ['ds-scanner.config.json'], 'win32')).toBe('repos\\samples\\ds-scanner.config.json');
    expect(shownPath('repos/samples/', ['ds-components.json'], 'win32')).toBe('repos\\samples\\ds-components.json');
    expect(shownPath('C:\\results', ['repo', 'snapshot.json'], 'win32')).toBe('C:\\results\\repo\\snapshot.json');
    expect(shownPath('repos\\app', ['tokens/colors.json'], 'win32')).toBe('repos\\app\\tokens\\colors.json');
  });

  it('keeps the folder as typed elsewhere', () => {
    expect(shownPath('samples-results/reports', ['a.html'], 'darwin')).toBe('samples-results/reports/a.html');
    expect(shownPath('../my repos/app/', ['ds-components.json'], 'linux')).toBe('../my repos/app/ds-components.json');
    expect(shownPath('results', ['repo', 'snapshot.json'], 'linux')).toBe('results/repo/snapshot.json');
    expect(shownPath('repos/app', ['tokens/colors.json'], 'darwin')).toBe('repos/app/tokens/colors.json');
  });

  it('adds nothing for the current folder', () => {
    for (const platform of ['win32', 'darwin'] as const) {
      expect(shownPath('.', ['ds-components.json'], platform)).toBe('ds-components.json');
      expect(shownPath('', ['ds-components.json'], platform)).toBe('ds-components.json');
    }
  });
});
