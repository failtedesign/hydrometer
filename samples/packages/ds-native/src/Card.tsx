import type { ReactNode } from 'react';
import { View } from 'react-native';

export function Card({ children }: { children?: ReactNode }) {
  return <View style={{ padding: 16, borderRadius: 8 }}>{children}</View>;
}
