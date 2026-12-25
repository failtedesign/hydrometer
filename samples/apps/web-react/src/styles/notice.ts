// An Emotion style object, with flat token names and a value from a local variable.
import { css } from '@emotion/react';
import { ColorTextDefault, Space2 } from '@failte/tokens';

const inset = 7; // expect-style: hardcoded spacing nearest=space.2~-1

export const notice = css({
  color: ColorTextDefault, // expect-style: token color
  padding: Space2, // expect-style: token spacing
  margin: inset,
  fontSize: '0.875rem', // expect-style: hardcoded type exact=font.size.sm
  lineHeight: 1.5, // expect-style: hardcoded type exact=font.line-height.normal
  boxShadow: '0 1px 2px rgba(29, 26, 43, 0.12)', // expect-style: hardcoded shadow exact=shadow.sm
  '&:hover': { backgroundColor: '#f5f3fa' }, // expect-style: hardcoded color exact=color.surface.subtle
});
