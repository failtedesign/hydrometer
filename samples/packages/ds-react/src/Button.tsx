import type { ReactNode } from 'react';

export interface ButtonProps {
  variant?: 'primary' | 'secondary' | 'solid';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  onClick?: () => void;
  children?: ReactNode;
}

export function Button({ variant = 'solid', size = 'md', children, ...rest }: ButtonProps) {
  return (
    <button className={`failte-btn failte-btn--${variant} failte-btn--${size}`} {...rest}>
      {children}
    </button>
  );
}
