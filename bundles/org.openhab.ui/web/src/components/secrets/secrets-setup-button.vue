<template>
  <f7-block class="block-narrow">
    <f7-col>
      <f7-button large fill color="theme-alt" class="secrets-setup-button" text="Run the setup" @click="opened = true" />
      <f7-block-footer class="padding-horizontal">
        <f7-link href="/settings/secrets/">Settings → Secrets</f7-link> shows the state, the recovery key and what protects the keys.
      </f7-block-footer>
    </f7-col>
  </f7-block>
  <!-- not in the block, which would cut the popup off -->
  <secrets-setup v-if="opened" :provider="provider" @closed="onClosed" />
</template>

<style lang="stylus">
.secrets-setup-button
  @media (--media-MD-down)
    margin-left 16px
    margin-right 16px
</style>

<script setup lang="ts">
import { ref } from 'vue'

import SecretsSetup from '@/components/secrets/secrets-setup.vue'

/**
 * Opens the setup wizard from the settings page of a secrets add-on.
 */
defineProps<{ provider: string }>()
/** The setup can have changed the settings of the add-on, so the page must load them again */
const emit = defineEmits<{ closed: [] }>()

const opened = ref(false)

function onClosed() {
  opened.value = false
  emit('closed')
}
</script>
