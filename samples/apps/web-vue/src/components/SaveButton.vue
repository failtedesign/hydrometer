<script setup lang="ts">
import { FailteButton } from '@failte/ds-vue';
</script>

<!-- A wrapper: its template's one root element is the design system FailteButton. -->
<template>
  <FailteButton variant="primary"><slot /></FailteButton> <!-- expect: ds FailteButton props={"variant":"primary"} case=pascal -->
</template>
