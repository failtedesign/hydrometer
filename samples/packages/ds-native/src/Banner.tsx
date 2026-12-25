// Intentionally unused by the sample app: tests the "unused components" metric.
import { Text, View } from 'react-native';

export function Banner({ message }: { message: string }) {
  return (
    <View>
      <Text>{message}</Text>
    </View>
  );
}
