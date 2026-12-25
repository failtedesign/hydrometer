// A hook, not a component. A scanner that reads exports must not list it as an unused component.
export function useTheme() {
  return { mode: 'light' as const };
}
