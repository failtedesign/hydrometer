import { View } from 'react-native';
import { Button, Heading } from '@failte/ds-native';

export function Profile() {
  return (
    <View>
      <Heading>Profile</Heading>{/* expect: ds Heading props={} filePlatform=android */}
      <Button label="Use fingerprint" />{/* expect: ds Button props={"label":"Use\u0020fingerprint"} filePlatform=android */}
    </View>
  );
}
