<script lang="ts">
// Options API with a local `components` option, instead of <script setup>.
import { defineComponent } from 'vue';
import { FailteButton } from '@failte/ds-vue';

export default defineComponent({
  name: 'UserBadge',
  components: { FailteButton },
  props: { name: { type: String, required: true } },
});
</script>

<template>
  <div class="user-badge"> <!-- expect: none -->
    <span>{{ name }}</span>
    <failte-button variant="secondary">Sign out</failte-button> <!-- expect: ds FailteButton props={"variant":"secondary"} case=kebab registered=components-option -->
  </div>
</template>
