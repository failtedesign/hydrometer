import { Platform, StyleSheet, Text } from 'react-native';
import { Card } from '@failte/ds-native';
import { space } from '@failte/tokens';

// React Native's styles: numbers are density-independent pixels, compared with tokens as pixels.
const styles = StyleSheet.create({
  label: {
    color: '#5c5770', // expect-style: hardcoded color exact=color.text.muted
    fontSize: Platform.select({ ios: 14, android: 13 }), // expect-style: hardcoded type exact=font.size.sm expect-style: hardcoded type nearest=font.size.sm~-1
    lineHeight: 20, // expect-style: hardcoded type none
  },
  value: {
    paddingHorizontal: space[4], // expect-style: token spacing
    marginVertical: 9, // expect-style: hardcoded spacing nearest=space.2~1
    fontWeight: '600', // expect-style: hardcoded type none
    borderRadius: 16, // expect-style: hardcoded radius exact=radius.lg
    shadowColor: '#1d1a2b', // expect-style: hardcoded color exact=color.text.default
    shadowOpacity: 0.2,
    elevation: 2,
  },
});

// A wrapper: its root element is the design system Card.
export function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card>{/* expect: ds Card props={} */}
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.value, { color: '#2e7d32' }]}>{value}</Text>{/* expect-style: hardcoded color exact=color.feedback.success */}
    </Card>
  );
}

// Re-exports a React Native component under another name.
export { View as Box } from 'react-native';
