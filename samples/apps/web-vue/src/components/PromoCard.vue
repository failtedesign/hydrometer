<script setup lang="ts">
import { FailteCard } from '@failte/ds-vue';
</script>

<template>
  <section>
    <p>Spring offer
    <FailteCard title="Promo" /> <!-- expect: ds FailteCard props={"title":"Promo"} case=pascal recovered=true -->
  </section>
</template>
