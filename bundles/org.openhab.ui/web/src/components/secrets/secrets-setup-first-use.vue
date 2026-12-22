<template>
  <f7-block class="padding secrets-setup-first-use">
    <div v-if="running" class="text-align-center" role="status">
      <f7-preloader />
      <p>{{ t(stage === 'missing' ? 'setupwizard.secrets.installing' : 'setupwizard.secrets.starting') }}</p>
    </div>
    <template v-else-if="error || (chosen && stage === 'problem')">
      <p class="text-color-red" role="alert">{{ t('setupwizard.secrets.failed') }}</p>
      <p>{{ error || problem }}</p>
      <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.retry')" @click="run" />
    </template>
    <div v-else-if="!stage" class="text-align-center">
      <f7-preloader />
    </div>
    <p v-else-if="stage === 'no-hardware'">{{ t('setupwizard.secrets.noHardware') }}</p>
    <p v-else-if="otherProvider">{{ t('setupwizard.secrets.otherProvider') }}</p>
    <p v-else-if="stage === 'commands'">{{ t('setupwizard.secrets.commands') }}</p>
    <template v-else-if="chosen && stage === 'recovery-key'">
      <p>
        <strong>{{ t('setupwizard.secrets.notSaved') }}</strong>
      </p>
      <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.save')" @click="setup.save(OPENBAO)" />
    </template>
    <p v-else-if="chosen && stage === 'ready'">{{ t('setupwizard.secrets.ready') }}</p>
    <f7-button v-else large fill color="theme-alt" :text="t('setupwizard.secrets.setup')" @click="run" />

    <f7-button
      v-if="finished"
      large
      :fill="stage !== 'recovery-key'"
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
import { computed, ref, watch } from 'vue'

import { selectEncryptionProvider } from '@/js/secrets'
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
/** The user tried the setup in this wizard */
const attempted = ref(false)
/** OpenBao can run without a choice of the user, for example when it is part of the installation. Then the wizard still asks. */
const chosen = computed(() => attempted.value || status.value?.defaultEncryptionProvider === OPENBAO)
const otherProvider = computed(() => {
  if (chosen.value || !status.value?.defaultEncryptionProvider) return false
  return !!selectEncryptionProvider(status.value)?.ready
})
const finished = computed(() => {
  if (running.value || error.value) return false
  return otherProvider.value || (chosen.value && (stage.value === 'ready' || stage.value === 'recovery-key'))
})

async function run() {
  attempted.value = true
  await setup.run(OPENBAO)
}

watch(
  () => props.active,
  (active) => {
    if (active) void setup.load(OPENBAO)
    else setup.cancel()
  },
  { immediate: true }
)
</script>
