import { Text } from 'react-native';

export function Heading({ children }: { children: string }) {
  return <Text accessibilityRole="header">{children}</Text>;
}
