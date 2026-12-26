export interface IconProps {
  /** What a screen reader says. Without it, the icon is hidden from screen readers. */
  label?: string;
  size?: 'small' | 'medium';
}

// Turns a path into an icon component, as icon sets made from a list of shapes do.
export function createIcon(name: string, path: string) {
  const Icon = ({ label, size = 'medium' }: IconProps) => (
    <svg className={`failte-icon failte-icon--${size}`} viewBox="0 0 24 24" aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={path} />
    </svg>
  );
  Icon.displayName = name;
  return Icon;
}
