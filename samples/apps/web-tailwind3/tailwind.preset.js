// A preset the design system could publish: its tokens as Tailwind's theme.
const { color, space } = require('@failte/tokens');

module.exports = {
  theme: {
    extend: {
      colors: { brand: color.brand, danger: color.feedback.danger },
      spacing: { gutter: space[3] },
    },
  },
};
