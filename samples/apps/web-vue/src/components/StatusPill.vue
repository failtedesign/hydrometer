<!-- A status pill, styled with a style attribute and a scoped SCSS block, and a :style binding. -->
<template>
  <span class="pill" style="color: #c62828; padding: 4px 8px"><!-- expect-style: hardcoded color exact=color.feedback.danger expect-style: hardcoded spacing exact=space.1 expect-style: hardcoded spacing exact=space.2 -->
    <slot />
    <i :style="{ color: color.text.muted, fontSize: size, margin: gap }">●</i><!-- expect-style: token color expect-style: unresolved type -->
  </span>
</template>

<script setup lang="ts">
import { color } from '@failte/tokens';

defineProps<{ size?: string }>();
const gap = '4px'; // expect-style: hardcoded spacing exact=space.1
</script>

<style scoped lang="scss">
.pill {
  display: inline-flex;
  border-radius: $failte-radius-full; // expect-style: token radius
  font-weight: $failte-font-weight-medium; // expect-style: token type
  background: var(--failte-color-surface-subtle); // expect-style: token color
  font-size: v-bind(size); // expect-style: unresolved type
}
</style>
