import { FailteButton } from '@failte/ds-vue';

// Vue supports JSX too, in .tsx files and <script lang="tsx"> blocks.
export const Hero = () => <FailteButton variant="primary">Start</FailteButton>; // expect: ds FailteButton props={"variant":"primary"} syntax=jsx
