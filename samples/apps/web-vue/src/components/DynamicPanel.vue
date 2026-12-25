<script setup lang="ts">
import { shallowRef } from 'vue';
import { FailteCard } from '@failte/ds-vue';

// The rendered component is chosen at runtime, so a static scanner cannot know which one it is.
const current = shallowRef(FailteCard);
</script>

<template>
  <component :is="current" /> <!-- expect: unresolved -->
</template>
