<script setup lang="ts">
defineProps<{ open: boolean }>();
</script>

<template>
  <div v-if="open" role="dialog" class="failte-modal"><slot /></div>
</template>
