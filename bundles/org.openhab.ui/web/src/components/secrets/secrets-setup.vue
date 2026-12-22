<template>
  <f7-popup opened :close-by-backdrop-click="false" @popup:closed="emit('closed')">
    <f7-page class="secrets-setup">
      <f7-navbar title="Set up secrets">
        <f7-nav-right>
          <f7-link popup-close>Close</f7-link>
        </f7-nav-right>
      </f7-navbar>

      <f7-block v-if="step === 'protection' && !status" class="text-align-center">
        <template v-if="error">
          <p class="text-color-red" role="alert">{{ error }}</p>
          <f7-button large fill color="theme-alt" text="Try again" @click="setup.load(provider)" />
        </template>
        <f7-preloader v-else />
      </f7-block>

      <template v-else-if="step === 'protection'">
        <f7-block-title medium>What protects your secrets</f7-block-title>
        <template v-if="status?.platformBackend">
          <f7-block v-if="status.platformBackend === 'software'">
            <strong class="text-color-red">NOT SECURE.</strong> A software key protects the secrets on this host. Anyone with a copy of the
            user data or of a backup can read every secret.
          </f7-block>
          <f7-block v-else>
            Hardware of this host protects the keys: {{ backendName }}. A copy of the user data is useless on another computer.
          </f7-block>
          <f7-block>
            <f7-button large fill color="theme-alt" text="Next" @click="step = 'choice'" />
          </f7-block>
        </template>
        <template v-else>
          <f7-block>
            openHAB found no TPM, Secure Enclave or USB token that it can use on this host. Try one of these, and then check again:
          </f7-block>
          <f7-list media-list>
            <f7-list-item
              title="A TPM"
              footer="Turn it on in the firmware settings of the computer. Many PCs have one that is turned off." />
            <f7-list-item
              title="A USB token"
              footer="For example a YubiKey. Enter its settings in the platform settings of the Secrets page." />
          </f7-list>
          <f7-block>
            <f7-button large fill color="theme-alt" text="Check again" @click="setup.load(provider)" />
          </f7-block>
          <f7-block-title medium>Without hardware</f7-block-title>
          <f7-block>
            <strong class="text-color-red">NOT SECURE.</strong> A file in the user data of openHAB can hold the key. Anyone with a copy of
            the user data or of a backup can then read every secret.
          </f7-block>
          <f7-block>
            <f7-button large color="red" text="Use a software key" @click="useSoftwareKey" />
          </f7-block>
        </template>
      </template>

      <template v-else-if="step === 'choice'">
        <f7-block-title medium>Choose how openHAB keeps your secrets</f7-block-title>
        <f7-list media-list>
          <f7-list-item
            v-for="choice in CHOICES"
            :key="choice.provider"
            radio
            name="secrets-provider"
            :value="choice.provider"
            :checked="provider === choice.provider"
            :title="choice.title"
            :footer="choice.footer"
            @change="provider = choice.provider" />
        </f7-list>
        <f7-block>
          <f7-button large fill color="theme-alt" text="Set up" @click="start" />
          <f7-button large color="theme-alt" class="margin-top" text="Back" @click="step = 'protection'" />
          <f7-block-footer>The setup never replaces a key that exists already.</f7-block-footer>
        </f7-block>
      </template>

      <template v-else>
        <f7-block-title medium>{{ title }}</f7-block-title>
        <f7-block v-if="running" class="text-align-center" role="status">
          <f7-preloader />
          <p>{{ progress }}</p>
        </f7-block>

        <template v-else-if="error || !stage || !['commands', 'recovery-key', 'ready'].includes(stage)">
          <f7-block>
            <p class="text-color-red" role="alert">{{ error || key?.problem || 'It is still not ready. The log viewer can say why.' }}</p>
          </f7-block>
          <f7-block>
            <f7-button large fill color="theme-alt" text="Try again" @click="setup.run(provider)" />
            <f7-button large color="theme-alt" class="margin-top" text="Back" @click="step = 'choice'" />
          </f7-block>
        </template>

        <template v-else-if="stage === 'commands'">
          <f7-block>
            Only an administrator of this host can create this key. Run these commands in a terminal on the host. They restart openHAB, and
            then you can check again.
          </f7-block>
          <f7-block strong>
            <pre class="setup-command">{{ key?.setupCommand }}</pre>
            <f7-link @click="copyCommands">Copy the commands</f7-link>
          </f7-block>
          <f7-block>
            <f7-button large fill color="theme-alt" text="Check again" @click="setup.run(provider)" />
            <f7-button large color="theme-alt" class="margin-top" text="Back" @click="step = 'choice'" />
          </f7-block>
        </template>

        <template v-else-if="stage === 'recovery-key'">
          <f7-block>
            <strong>{{ t('setupwizard.secrets.notSaved') }}</strong>
          </f7-block>
          <f7-block>
            <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.save')" @click="setup.save(provider)" />
            <f7-button large color="theme-alt" class="margin-top" text="Later" popup-close />
          </f7-block>
        </template>

        <template v-else>
          <f7-block>
            <p>New passwords are encrypted from now on.</p>
            <p>To encrypt a password, open a Thing, enter the password and save. Do this also for the passwords that you saved before.</p>
          </f7-block>
          <f7-block>
            <f7-button large fill color="theme-alt" text="Done" popup-close />
          </f7-block>
        </template>
      </template>
    </f7-page>
  </f7-popup>
</template>

<style lang="stylus">
.secrets-setup
  .item-footer, .item-title
    white-space normal
  .setup-command
    overflow-x auto
    font-size 12px
</style>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import copyToClipboard from '@/js/clipboard'
import { showToast } from '@/js/dialog-promises'
import { loadLocaleMessages } from '@/js/i18n'
import { getBackendName } from '@/js/secrets'
import { showErrorDialog, showSoftwareKeyDialog } from '@/js/secrets-dialogs'
import { enableSoftwareKey, LOCAL, OPENBAO, useSecretsSetup } from '@/js/secrets-setup'

/**
 * The setup wizard of the Secrets page.
 */
const CHOICES = [
  {
    provider: OPENBAO,
    title: 'OpenBao',
    footer: 'Stores secrets and encrypts passwords, with logins and an audit log. openHAB runs an OpenBao server on this host.'
  },
  {
    provider: LOCAL,
    title: 'Local Encryption',
    footer: 'Encrypts passwords on this host. It runs no server and stores no secrets.'
  }
]

const emit = defineEmits<{ closed: [] }>()

const { t, mergeLocaleMessage } = useI18n({ useScope: 'local' })
void loadLocaleMessages('setup-wizard', mergeLocaleMessage)

const setup = useSecretsSetup((key) => t(key))
const { status, stage, running, error } = setup
const step = ref<'protection' | 'choice' | 'setup'>('protection')
const provider = ref(OPENBAO)

const key = computed(() => status.value?.encryptionKeys.find((k) => k.provider === provider.value))
const backendName = computed(() => getBackendName(status.value?.platformBackend ?? ''))
const name = computed(() => CHOICES.find((choice) => choice.provider === provider.value)!.title)
const progress = computed(() => {
  if (stage.value === 'missing') return `Installing ${name.value}`
  if (stage.value === 'starting' && provider.value === OPENBAO) return t('setupwizard.secrets.starting')
  return `Setting up ${name.value}`
})
const title = computed(() => {
  if (running.value) return `Setting up ${name.value}`
  if (error.value) return `${name.value} is not ready`
  if (stage.value === 'recovery-key') return 'Save the recovery key'
  if (stage.value === 'commands') return 'One step for an administrator'
  return stage.value === 'ready' ? `${name.value} is ready` : `${name.value} is not ready`
})

async function start() {
  step.value = 'setup'
  await setup.run(provider.value)
}

async function useSoftwareKey() {
  if (!(await showSoftwareKeyDialog())) return
  try {
    await enableSoftwareKey()
  } catch (err) {
    await showErrorDialog(err, 'The software key is not in use')
  }
  await setup.load(provider.value)
}

function copyCommands() {
  copyToClipboard(key.value?.setupCommand ?? '', { onSuccess: () => void showToast('Copied') })
}

onMounted(async () => {
  await setup.load(provider.value)
  // the user runs the setup again to complete or change an earlier choice
  const current = status.value?.defaultEncryptionProvider
  if (current && CHOICES.some((choice) => choice.provider === current)) provider.value = current
})
</script>
