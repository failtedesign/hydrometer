<!-- Intentionally unused by the sample app: tests the "unused components" metric. -->
<script setup lang="ts">
defineProps<{ labels: string[] }>();
</script>

<template>
  <div role="tablist"><button v-for="label in labels" :key="label" role="tab">{{ label }}</button></div>
</template>
