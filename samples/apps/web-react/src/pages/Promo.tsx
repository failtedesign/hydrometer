import { Alert } from '@failte/ds-react';

// A half-finished edit left a syntax error on the next line. The parser recovers, so the Alert
// after it is still counted, marked recovered because the error may have changed how it was read.
const discount = 10 +;

export function Promo() {
  return <Alert tone="info">Save {discount}% this month.</Alert>; // expect: ds Alert props={"tone":"info"} recovered=true
}
