<script setup lang="ts">
withDefaults(defineProps<{ label?: string; size?: 'small' | 'medium' }>(), { size: 'medium' });
</script>

<template>
  <svg :class="`failte-icon failte-icon--${size}`" viewBox="0 0 24 24" :aria-label="label" :aria-hidden="label ? undefined : true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
</template>
