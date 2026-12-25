<script setup lang="ts">
import { FailteButton, FailteCard } from '@failte/ds-vue';

defineProps<{ urgent: boolean; size: string }>();
</script>

<!-- Tailwind's classes in a static class and a :class binding, each counted where it's written. -->
<template>
  <FailteCard> <!-- expect: ds FailteCard props={} case=pascal -->
    <p class="p-gutter text-ink text-body font-medium">Your card expires soon.</p> <!-- expect-style: token spacing expect-style: token color expect-style: token type expect-style: token type -->
    <p :class="[urgent ? 'text-danger' : 'text-slate', { 'mt-4 rounded-pill': urgent }, `gap-${size}`]">Renew it today.</p> <!-- expect-style: token color expect-style: hardcoded color none expect-style: token spacing expect-style: token radius expect-style: unresolved spacing -->
    <span class="bg-brand-primary-hover px-[7px] hover:bg-gray-100">New</span> <!-- expect-style: token color expect-style: hardcoded spacing nearest=space.2~-1 expect-style: hardcoded color nearest=color.surface.default~2.5 -->
    <FailteButton variant="primary">Renew</FailteButton> <!-- expect: ds FailteButton props={"variant":"primary"} case=pascal -->
  </FailteCard>
</template>
