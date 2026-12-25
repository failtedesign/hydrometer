<script setup lang="ts">
defineProps<{ variant?: 'primary' | 'secondary' }>();
</script>

<template>
  <button :class="['failte-btn', `failte-btn--${variant ?? 'primary'}`]"><slot /></button>
</template>
