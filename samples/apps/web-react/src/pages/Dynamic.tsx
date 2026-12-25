import React, { createElement } from 'react';
import { Alert, Card } from '@failte/ds-react';
import { AccountSummary } from '../components/AccountSummary';
// The rendered component is chosen at runtime, so a static scanner cannot know which one it is.
export function Dynamic({ flag }: { flag: boolean }) {
  const Comp = flag ? Card : Alert;
  return createElement(Comp, null, 'Dynamic content'); // expect: unresolved syntax=createElement
}

// The same call through React's default export.
export function Summary() {
  return React.createElement(AccountSummary); // expect: local AccountSummary syntax=createElement
}
