import { PrimaryButton } from './PrimaryButton';

// A wrapper of a wrapper: its root is PrimaryButton, whose root is the design system Button, so it wraps Button too.
export function PayButton({ amount }: { amount: string }) {
  return <PrimaryButton>Pay {amount}</PrimaryButton>; // expect: local PrimaryButton wraps=Button
}
