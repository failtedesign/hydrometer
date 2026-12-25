// Styles shared by the app's elements, in Lit's css template, read as CSS.
import { css, unsafeCSS } from 'lit';
import { color } from '@failte/tokens';

export const panel = css`
  :host { display: block; color: ${unsafeCSS(color.text.default)}; padding: 12px; } /* expect-style: token color expect-style: hardcoded spacing exact=space.3 */
`;
