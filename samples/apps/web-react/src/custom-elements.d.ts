// Lets TypeScript accept the design system's web component tags inside JSX.
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

declare global {
  namespace JSX {
    interface IntrinsicElements {
      'failte-badge': DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { tone?: string }; // expect: none
    }
  }
}
