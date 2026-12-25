import { radius } from '@failte/tokens';

// Style props: a style object shared by two elements is counted once, where it's written.
const row = { gap: 12, color: 'var(--failte-color-text-default)' }; // expect-style: hardcoded spacing exact=space.3 expect-style: token color

export function Fees({ wide = false, weight }: { wide?: boolean; weight?: number }) {
  return (
    <section style={{ ...row, padding: wide ? 24 : 16, borderRadius: radius.md, fontWeight: weight }}>{/* expect-style: hardcoded spacing exact=space.6 expect-style: hardcoded spacing exact=space.4 expect-style: token radius expect-style: unresolved type */}
      <p css={(theme) => ({ color: theme.colors.muted })}>Payments clear in a day.</p>
      <footer style={row} />
    </section>
  );
}
