import type { ReactNode } from 'react';

export interface AlertProps {
  tone?: 'info' | 'success' | 'warning' | 'error';
  /** @deprecated Use `tone` instead. Removed in 6.0. */
  kind?: 'info' | 'success' | 'warning' | 'error';
  children?: ReactNode;
}

export function Alert({ tone, kind, children }: AlertProps) {
  return <div role="alert" className={`failte-alert failte-alert--${tone ?? kind ?? 'info'}`}>{children}</div>;
}
