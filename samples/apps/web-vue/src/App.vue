<script setup lang="ts">
import { ref } from 'vue';
import { FailteCard, FailteModal } from '@failte/ds-vue';
import UserBadge from './components/UserBadge.vue';
import DynamicPanel from './components/DynamicPanel.vue';
import SaveButton from './components/SaveButton.vue';

const open = ref(false); const names = ['Rob'];
</script>

<template>
  <main>
    <FailteCard title="Accounts"> <!-- expect: ds FailteCard props={"title":"Accounts"} case=pascal -->
      <UserBadge v-for="name in names" :key="name" :name="name" /> <!-- expect: local UserBadge case=pascal -->
      <FailteButton @click="open = true">Open</FailteButton> <!-- expect: ds FailteButton props={"onClick":{"expression":true}} case=pascal registered=global -->
    </FailteCard>
    <failte-modal :open="open"> <!-- expect: ds FailteModal props={"open":{"expression":true}} case=kebab -->
      <p>Details</p>
    </failte-modal>
    <template v-if="open"><SaveButton>Save draft</SaveButton></template> <!-- expect: local SaveButton case=pascal wraps=FailteButton -->
    <DynamicPanel v-if="open" /> <!-- expect: local DynamicPanel case=pascal -->
    <failte-badge tone="success">New</failte-badge> <!-- expect: ds failte-badge props={"tone":"success"} platform=web-components -->
    <FailteCard title="Shortcuts"> <!-- expect: ds FailteCard props={"title":"Shortcuts"} case=pascal --> <FailteButton>Save</FailteButton> <!-- expect: ds FailteButton props={} case=pascal registered=global --> <FailteButton>Cancel</FailteButton> <!-- expect: ds FailteButton props={} case=pascal registered=global --> </FailteCard>
    <Transition><p v-if="open">Saved</p></Transition> <!-- expect: none -->
    <!-- <FailteButton>Old</FailteButton> --> <!-- expect: none -->
  </main>
</template>
