import { Card } from '@failte/ds-react';

// Not a wrapper: its root element is a <div>, not a design system component.
export function AccountSummary() {
  return (
    <div className="account-summary">{/* expect: none */}
      <Card title="Summary">{/* expect: ds Card props={"title":"Summary"} */}
        <p>Balance: $1,204.10</p>
      </Card>
    </div>
  );
}
