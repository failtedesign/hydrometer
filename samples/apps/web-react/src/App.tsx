import { StrictMode, useState, type ReactNode } from 'react';
import Select from 'react-select';
import { Button, Card, DatePicker, Modal } from '@failte/ds-react';
import '@failte/ds-wc';
import { AccountSummary } from './components/AccountSummary';
import { Reveal } from './components/Reveal';
import { NewBadge } from './components/NewBadge';
import { Pay } from './pages/Pay';
import { Settings } from './pages/Settings';

const regions = [{ value: 'us', label: 'United States' }];

export function App() {
  const [open, setOpen] = useState(false);
  return (
    <main>
      <Card title="Accounts">{/* expect: ds Card props={"title":"Accounts"} */}
        <AccountSummary />{/* expect: local AccountSummary */}
        <Button variant="primary" onClick={() => setOpen(true)}>Open details</Button>{/* expect: ds Button props={"variant":"primary","onClick":{"expression":true}} */}
        <Button variant="solid">Export</Button>{/* expect: ds Button props={"variant":"solid"} */}
      </Card>
      <Select options={regions} />{/* expect: third-party Select package=react-select */}
      <failte-badge tone="success">New</failte-badge>{/* expect: ds failte-badge props={"tone":"success"} platform=web-components */}
      <NewBadge />{/* expect: local NewBadge wraps=failte-badge */}
      <Modal open={open}>{/* expect: ds Modal props={"open":{"expression":true}} */}
        <Modal.Header>Details</Modal.Header>{/* expect: ds Modal.Header props={} parent=Modal */}
        <Modal.Body>{/* expect: ds Modal.Body props={} parent=Modal */}
          <Pay />{/* expect: local Pay */}
        </Modal.Body>
      </Modal>
      <Settings />{/* expect: local Settings */}
      <DatePicker label="Pay on" />{/* expect: ds DatePicker props={"label":"Pay\u0020on"} */}
      <Reveal>{/* expect: local Reveal builtOn=framer-motion */}
        <p>Payment scheduled.</p>{/* expect: none */}
      </Reveal>
      <Card title="Shortcuts">{/* expect: ds Card props={"title":"Shortcuts"} */}<Button>Save</Button>{/* expect: ds Button props={} */}<Button>Cancel</Button>{/* expect: ds Button props={} */}</Card>
    </main>
  );
}

// Fragments and React's own components aren't counted.
export function Shell({ children }: { children: ReactNode }) {
  return (
    <StrictMode>{/* expect: none */}
      <>{children}</>{/* expect: none */}
    </StrictMode>
  );
}
