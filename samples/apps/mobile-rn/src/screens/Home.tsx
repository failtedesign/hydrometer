import { Pressable, Text, View } from 'react-native';
import { Button, Card, Heading } from '@failte/ds-native';
import { Box, StatCard } from '../components/StatCard';

export function Home() {
  return (
    <View>{/* expect: none */}
      <Heading>Welcome back</Heading>{/* expect: ds Heading props={} */}
      <StatCard label="Balance" value="$1,204.10" />{/* expect: local StatCard wraps=Card */}
      <Card>{/* expect: ds Card props={} */}
        <Text>Recent activity</Text>
        <Button label="See all" />{/* expect: ds Button props={"label":"See\u0020all"} */}
      </Card>
      <Pressable onPress={() => {}}>
        <Text>Contact support</Text>
      </Pressable>
      <Card>{/* expect: ds Card props={} */}<Button label="Save" />{/* expect: ds Button props={"label":"Save"} */}<Button label="Cancel" />{/* expect: ds Button props={"label":"Cancel"} */}</Card>
    </View>
  );
}

// React Native's components aren't counted, however they're imported.
import * as RN from 'react-native';
import { ActivityIndicator } from 'react-native/Libraries/Components/ActivityIndicator/ActivityIndicator';

export function Loading() {
  return (
    <Box>{/* expect: none */}
      <RN.Text>Loading</RN.Text>{/* expect: none */}
      <ActivityIndicator />{/* expect: none */}
    </Box>
  );
}
