import type { ReactNode } from 'react';

function ModalRoot({ open, children }: { open: boolean; children?: ReactNode }) {
  return open ? <div role="dialog" className="failte-modal">{children}</div> : null;
}

function ModalHeader({ children }: { children?: ReactNode }) {
  return <header className="failte-modal__header">{children}</header>;
}

function ModalBody({ children }: { children?: ReactNode }) {
  return <div className="failte-modal__body">{children}</div>;
}

// Subcomponents are exposed as Modal.Header and Modal.Body.
export const Modal = Object.assign(ModalRoot, { Header: ModalHeader, Body: ModalBody });
