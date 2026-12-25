// The Failte design tokens as JavaScript, for styles written in code. Generated from tokens.json in
// a real design system; sample data for the scanner's tests here, not a real package.
export const color = {
  brand: { primary: '#5b2bd6', 'primary-hover': '#4a1fb8' },
  text: { default: '#1d1a2b', muted: '#5c5770', inverse: '#ffffff' },
  surface: { default: '#ffffff', subtle: '#f5f3fa' },
  border: { default: '#d9d5e3' },
  feedback: { danger: '#c62828', success: '#2e7d32' },
};

export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 6: 24, 8: 32 };

export const radius = { sm: 4, md: 8, lg: 16, full: 9999 };

export const font = {
  family: { sans: 'Inter, system-ui, sans-serif', mono: '"JetBrains Mono", monospace' },
  size: { sm: 14, md: 16, lg: 20, xl: 24 },
  weight: { regular: 400, medium: 500, bold: 700 },
  'line-height': { tight: 1.25, normal: 1.5 },
};

export const shadow = { sm: '0 1px 2px #1d1a2b1f', md: '0 4px 12px #1d1a2b29' };

// Flat names, as Style Dictionary's javascript/es6 format writes them.
export const ColorBrandPrimary = color.brand.primary;
export const ColorTextDefault = color.text.default;
export const ColorTextMuted = color.text.muted;
export const ColorSurfaceDefault = color.surface.default;
export const ColorFeedbackDanger = color.feedback.danger;
export const Space2 = space[2];
export const Space4 = space[4];
export const RadiusMd = radius.md;
