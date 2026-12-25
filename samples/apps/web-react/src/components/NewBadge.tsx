// A wrapper of a web component: its root is the design system's failte-badge tag.
export function NewBadge() {
  return <failte-badge tone="success">New</failte-badge>; // expect: ds failte-badge props={"tone":"success"} platform=web-components
}
