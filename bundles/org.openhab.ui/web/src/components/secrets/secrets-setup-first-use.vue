<template>
  <f7-block class="padding secrets-setup-first-use">
    <div v-if="running" class="text-align-center" role="status">
      <f7-preloader />
      <p v-if="provider === OPENBAO">
        {{ t(stage === 'missing' ? 'setupwizard.secrets.installing' : 'setupwizard.secrets.starting') }}
      </p>
    </div>
    <template v-else-if="error || (chosen && stage === 'problem')">
      <p class="text-color-red" role="alert">{{ t('setupwizard.secrets.failed') }}</p>
      <p>{{ error || problem }}</p>
      <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.retry')" @click="run(provider)" />
      <f7-button
        v-if="provider === OPENBAO"
        large
        color="theme-alt"
        class="margin-top"
        :text="t('setupwizard.secrets.setup')"
        @click="run(BUILT_IN)" />
    </template>
    <div v-else-if="!stage" class="text-align-center">
      <f7-preloader />
    </div>
    <template v-else-if="chosen && stage === 'recovery-key'">
      <p>
        <strong>{{ t('setupwizard.secrets.notSaved') }}</strong>
      </p>
      <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.save')" @click="setup.save(provider)" />
    </template>
    <template v-else-if="chosen && stage === 'ready'">
      <p>{{ t('setupwizard.secrets.ready') }}</p>
      <template v-if="hardware.length">
        <p>{{ t('setupwizard.secrets.hardware.why') }}</p>
        <ul class="hardware">
          <li v-for="device in hardware" :key="device.type">
            {{ t(`setupwizard.secrets.hardware.${device.type}`) }}<template v-if="device.name"> ({{ device.name }})</template>:
            <strong>{{ t(`setupwizard.secrets.hardware.${device.missing === 'container' ? 'not-usable' : device.state}`) }}</strong>
          </li>
        </ul>
        <p>{{ t('setupwizard.secrets.hardware.later') }}</p>
      </template>
    </template>
    <template v-else>
      <p v-if="chosen && stage === 'commands'">{{ t('setupwizard.secrets.commands') }}</p>
      <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.setup')" @click="run(BUILT_IN)" />
      <template v-if="status?.platformBackend && !(chosen && stage === 'commands')">
        <f7-button large color="theme-alt" class="margin-top" :text="t('setupwizard.secrets.openbao')" @click="run(OPENBAO)" />
        <f7-block-footer>
          <small>{{ t('setupwizard.secrets.openbaoFooter') }}</small>
        </f7-block-footer>
      </template>
    </template>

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

import { getEncryptionPolicy, getHardwareOffer, BUILT_IN } from '@/js/secrets'
import { OPENBAO, type Translate, useSecretsSetup } from '@/js/secrets-setup'

/**
 * The step of the first-use wizard. It turns on the built-in encryption, or sets up the OpenBao server that openHAB runs. Every other
 * choice is on the Secrets page.
 */
const props = defineProps<{
  /** Whether the wizard shows this step. The setup must not open a dialog over another step. */
  active: boolean
  t: Translate
}>()
const emit = defineEmits<{ next: []; skip: [] }>()

const setup = useSecretsSetup((key) => props.t(key))
const { status, stage, running, error } = setup

/** The provider that the user chose here or earlier */
const provider = ref(BUILT_IN)
/** The user tried the setup in this wizard */
const attempted = ref(false)
/** An add-on can run without a choice of the user, for example when it is part of the installation. Then the wizard still asks. */
const chosen = computed(() => attempted.value || (!!status.value && getEncryptionPolicy(status.value) === 'on'))
const problem = computed(() => status.value?.encryptionKeys.find((key) => key.provider === provider.value)?.problem)
/** Hardware that the user can set up later for the built-in encryption. OpenBao uses it already. */
const hardware = computed(() => (provider.value === BUILT_IN && status.value ? getHardwareOffer(status.value) : []))
const finished = computed(
  () => !running.value && !error.value && chosen.value && (stage.value === 'ready' || stage.value === 'recovery-key')
)

async function run(choice: string) {
  provider.value = choice
  attempted.value = true
  await setup.run(choice)
}

async function load() {
  await setup.load(provider.value)
  const current = status.value?.defaultEncryptionProvider
  if (attempted.value || !current || current === provider.value) return
  provider.value = current
  await setup.load(current)
}

watch(
  () => props.active,
  (active) => {
    if (active) void load()
    else setup.cancel()
  },
  { immediate: true }
)
</script>

<style lang="stylus">
.secrets-setup-first-use
  .hardware
    padding-left 20px
</style>
