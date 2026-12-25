import { View } from 'react-native';
import { Button, Heading } from '@failte/ds-native';

export function Profile() {
  return (
    <View>
      <Heading>Profile</Heading>{/* expect: ds Heading props={} filePlatform=ios */}
      <Button label="Use Face ID" />{/* expect: ds Button props={"label":"Use\u0020Face\u0020ID"} filePlatform=ios */}
    </View>
  );
}
