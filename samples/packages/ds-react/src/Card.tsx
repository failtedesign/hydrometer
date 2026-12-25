import type { ReactNode } from 'react';

export function Card({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <section className="failte-card">
      {title ? <h3 className="failte-card__title">{title}</h3> : null}
      {children}
    </section>
  );
}
