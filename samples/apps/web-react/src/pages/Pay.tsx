import { Button as DSButton, TextField } from '@failte/ds-react';
import { PayButton } from '../components/PayButton';
import { PrimaryButton } from '../components/PrimaryButton';
import { motion } from 'framer-motion';
import { CloseIcon } from '@failte/ds-react/icons';
export function Pay() {
  return (
    <section>
      <TextField label="Amount" />{/* expect: ds TextField props={"label":"Amount"} */}
      <TextField label="Memo" />{/* expect: ds TextField props={"label":"Memo"} */}
      <PrimaryButton>Pay now</PrimaryButton>{/* expect: local PrimaryButton wraps=Button */}
      <PayButton amount="$20" />{/* expect: local PayButton wraps=Button */}
      <DSButton variant="secondary">Cancel</DSButton>{/* expect: ds Button props={"variant":"secondary"} alias=DSButton */}
      <CloseIcon label="Close" />{/* expect: ds CloseIcon props={"label":"Close"} */}
    </section>
  );
}

// A lowercase tag with a dot is a component, as React treats it.
export const FadeIn = () => <motion.div animate={{ opacity: 1 }} />; // expect: third-party motion.div parent=motion package=framer-motion
