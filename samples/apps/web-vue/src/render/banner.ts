import { h } from 'vue';
import { FailteCard } from '@failte/ds-vue';

// A render function instead of a template.
export const Banner = () => h(FailteCard, { title: 'Promo' }, () => 'Spring offer'); // expect: ds FailteCard props={"title":"Promo"} syntax=h

// h() with a tag name renders an HTML element, not a component.
export const Divider = () => h('hr'); // expect: none
