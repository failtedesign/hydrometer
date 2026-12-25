// Tailwind 3's theme: the preset's tokens, then the app's own values. `ink` and `pill` are
// tokens' values, so classes that use them are token uses; `slate` isn't.
module.exports = {
  presets: [require('./tailwind.preset')],
  content: ['./src/**/*.{vue,ts}'],
  theme: {
    extend: {
      colors: { ink: '#1d1a2b', slate: '#64748b' },
      borderRadius: { pill: '9999px' },
      fontSize: { body: ['1rem', { lineHeight: '1.5rem' }] },
    },
  },
};
