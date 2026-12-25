// The theme given to ThemeProvider. styled-components and Emotion styles read it as
// props.theme, and its values are counted here, where they're set, once.
import { color } from '@failte/tokens';

export const theme = {
  colors: {
    primary: color.brand.primary, // expect-style: token color
    muted: '#5c5770', // expect-style: hardcoded color exact=color.text.muted
    unused: '#123456',
  },
};

// Used by the banner's styles, in another module.
export const gutter = 12; // expect-style: hardcoded spacing exact=space.3
