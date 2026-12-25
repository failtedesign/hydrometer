import { Button, type ButtonProps } from '@failte/ds-react';

// A wrapper: its root element is the design system Button, so every <PrimaryButton> counts toward component share.
export function PrimaryButton(props: Omit<ButtonProps, 'variant'>) {
  return <Button variant="primary" {...props} />; // expect: ds Button props={"variant":"primary","...":true}
}
