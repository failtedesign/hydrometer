import { createApp } from 'vue';
import { FailteButton } from '@failte/ds-vue';
import App from './App.vue';

// Global registration: FailteButton works in any template without an import.
// The scanner finds this call. Components a plugin registers, as with app.use(), go in
// platforms.vue.globalComponents in the config instead.
createApp(App).component('FailteButton', FailteButton).mount('#app');
