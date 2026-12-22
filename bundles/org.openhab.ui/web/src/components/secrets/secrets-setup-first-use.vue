<template>
  <f7-block class="padding secrets-setup-first-use">
    <template v-if="error || (stage === 'problem' && !running)">
      <p class="text-color-red" role="alert">{{ t('setupwizard.secrets.failed') }}</p>
      <p>{{ error || problem }}</p>
      <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.retry')" @click="setup.run(OPENBAO)" />
    </template>
    <div v-else-if="running" class="text-align-center" role="status">
      <f7-preloader />
      <p>{{ t(stage === 'missing' ? 'setupwizard.secrets.installing' : 'setupwizard.secrets.starting') }}</p>
    </div>
    <div v-else-if="!stage" class="text-align-center">
      <f7-preloader />
    </div>
    <p v-else-if="stage === 'no-hardware'">{{ t('setupwizard.secrets.noHardware') }}</p>
    <p v-else-if="stage === 'commands'">{{ t('setupwizard.secrets.commands') }}</p>
    <template v-else-if="stage === 'recovery-key'">
      <p>
        <strong>{{ t('setupwizard.secrets.notSaved') }}</strong>
      </p>
      <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.save')" @click="setup.save(OPENBAO)" />
    </template>
    <p v-else-if="stage === 'ready'">{{ t('setupwizard.secrets.ready') }}</p>
    <f7-button v-else large fill color="theme-alt" :text="t('setupwizard.secrets.setup')" @click="setup.run(OPENBAO)" />

    <f7-button
      v-if="finished"
      large
      :fill="stage === 'ready'"
      color="theme-alt"
      class="margin-top"
      :text="t('setupwizard.next')"
      @click="emit('next')" />
    <template v-else>
      <f7-button large color="theme-alt" class="margin-top" :text="t('setupwizard.secrets.skip')" @click="emit('skip')" />
      <f7-block-footer>
        <small>{{ t('setupwizard.secrets.footer') }}</small>
      </f7-block-footer>
    </template>
  </f7-block>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'

import { OPENBAO, type Translate, useSecretsSetup } from '@/js/secrets-setup'

/**
 * The step of the first-use wizard. It offers only the built-in OpenBao. Every other choice is on the Secrets page.
 */
const props = defineProps<{
  /** Whether the wizard shows this step. The setup must not open a dialog over another step. */
  active: boolean
  t: Translate
}>()
const emit = defineEmits<{ next: []; skip: [] }>()

const setup = useSecretsSetup((key) => props.t(key))
const { status, stage, running, error } = setup

const problem = computed(() => status.value?.encryptionKeys.find((key) => key.provider === OPENBAO)?.problem)
const finished = computed(() => !running.value && !error.value && (stage.value === 'ready' || stage.value === 'recovery-key'))

watch(
  () => props.active,
  (active) => {
    if (active) void setup.load(OPENBAO)
    else setup.cancel()
  },
  { immediate: true }
)
</script>
