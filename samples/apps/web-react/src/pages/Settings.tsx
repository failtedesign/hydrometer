import { FailteCard, Alert } from '../ui';
import { Dynamic } from './Dynamic';

export function Settings() {
  return (
    <section>
      <FailteCard title="Notifications">{/* expect: ds Card props={"title":"Notifications"} alias=FailteCard via=apps/web-react/src/ui/index.ts */}
        <Alert kind="warning">Email is not verified.</Alert>{/* expect: ds Alert props={"kind":"warning"} via=apps/web-react/src/ui/index.ts */}
        <Alert tone="info">Changes save automatically.</Alert>{/* expect: ds Alert props={"tone":"info"} via=apps/web-react/src/ui/index.ts */}
      </FailteCard>
      <Dynamic flag fallback={FailteCard} />{/* expect: local Dynamic */}
    </section>
  );
}
