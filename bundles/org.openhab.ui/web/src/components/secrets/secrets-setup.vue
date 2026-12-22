<template>
  <f7-popup opened :close-by-backdrop-click="false" @popup:closed="emit('closed')">
    <f7-page class="secrets-setup">
      <f7-navbar :title="`Set up ${name}`">
        <f7-nav-right>
          <f7-link popup-close>Close</f7-link>
        </f7-nav-right>
      </f7-navbar>

      <f7-block v-if="step === 'protection' && !loaded" class="text-align-center">
        <template v-if="error">
          <p class="text-color-red" role="alert">{{ error }}</p>
          <f7-button large fill color="theme-alt" text="Try again" @click="load" />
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
          <f7-block v-if="provider === LOCAL">
            Local Encryption encrypts passwords on this host. It runs no server and stores no secrets.
            <template v-if="otherDefault">New passwords are then encrypted with it, and no longer with {{ otherDefault }}.</template>
          </f7-block>
          <f7-block>
            <f7-button v-if="provider === LOCAL" large fill color="theme-alt" text="Set up" @click="start" />
            <f7-button v-else large fill color="theme-alt" text="Next" @click="step = 'mode'" />
            <f7-block-footer v-if="provider === LOCAL">The setup never replaces a key that exists already.</f7-block-footer>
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
            <f7-button large fill color="theme-alt" text="Check again" @click="load" />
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

      <template v-else-if="step === 'mode'">
        <f7-block-title medium>Where does OpenBao run?</f7-block-title>
        <f7-list media-list>
          <f7-list-item
            v-for="choice in MODES"
            :key="choice.mode"
            radio
            name="openbao-mode"
            :value="choice.mode"
            :checked="mode === choice.mode"
            :title="choice.title"
            :footer="choice.footer"
            @change="mode = choice.mode" />
        </f7-list>
        <f7-block v-if="mode === 'embedded' && movesAway">
          <strong class="text-color-orange">Your secrets do not move.</strong> {{ MOVE_WARNING }}
        </f7-block>
        <f7-block>
          <f7-button v-if="mode === 'embedded'" large fill color="theme-alt" text="Set up" @click="start" />
          <f7-button v-else large fill color="theme-alt" text="Next" @click="step = 'server'" />
          <f7-button large color="theme-alt" class="margin-top" text="Back" @click="step = 'protection'" />
          <f7-block-footer v-if="mode === 'embedded'">The setup never replaces a key that exists already.</f7-block-footer>
        </f7-block>
      </template>

      <template v-else-if="step === 'server'">
        <f7-block-title medium>Your OpenBao server</f7-block-title>
        <f7-block>
          You manage this server yourself. Its administrator gives you these values. The README of the add-on lists the commands.
        </f7-block>
        <f7-list inline-labels no-hairlines-md>
          <f7-list-input
            v-model:value="server.url"
            label="Address"
            type="url"
            placeholder="https://openbao.example.org:8200"
            autocomplete="off"
            clear-button />
          <f7-list-input v-model:value="server.roleId" label="Role ID" type="text" autocomplete="off" clear-button />
          <f7-list-input
            v-if="!sealedByRoot && isPrivate"
            v-model:value="server.wrappingToken"
            label="Wrapping token"
            type="password"
            autocomplete="off"
            :info="
              canKeepLogin
                ? 'Leave this empty to keep the login that openHAB has'
                : 'A token that works once. openHAB exchanges it for its login, which the hardware then protects'
            "
            clear-button />
          <f7-list-input
            v-model:value="server.caCertificate"
            label="CA certificate"
            type="textarea"
            resizable
            placeholder="-----BEGIN CERTIFICATE-----"
            info="Only if a private CA signed the certificate of the server" />
          <f7-list-input
            v-model:value="server.namespace"
            label="Namespace"
            type="text"
            autocomplete="off"
            info="Only if the administrator gave you one"
            clear-button />
        </f7-list>
        <f7-block v-if="sealedByRoot"> Only an administrator of this host can store the login. The next step shows the commands. </f7-block>
        <f7-block v-else-if="!isPrivate">
          Others on your network could read a token that you enter here.
          <f7-link v-if="httpsUrl" external :href="httpsUrl">Open openHAB with HTTPS</f7-link>
          <template v-else>Open openHAB over HTTPS, or in a browser on the openHAB host.</template>
        </f7-block>
        <f7-block v-if="movesAway"> <strong class="text-color-orange">Your secrets do not move.</strong> {{ MOVE_WARNING }} </f7-block>
        <f7-block>
          <p v-if="formProblem" class="text-color-red" role="alert">{{ formProblem }}</p>
          <f7-button
            large
            fill
            color="theme-alt"
            text="Connect"
            :disabled="(!isPrivate && !sealedByRoot && !canKeepLogin) || undefined"
            @click="connect" />
          <f7-button large color="theme-alt" class="margin-top" text="Back" @click="step = 'mode'" />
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
          <template v-if="!error && key?.setupCommand">
            <f7-block>An administrator of this host can enter the login again. Run these commands in a terminal on the host.</f7-block>
            <f7-block strong>
              <pre class="setup-command">{{ key.setupCommand }}</pre>
              <f7-link @click="copyCommands">Copy the commands</f7-link>
            </f7-block>
          </template>
          <f7-block>
            <f7-button v-if="!external || !error" large fill color="theme-alt" text="Try again" @click="tryAgain" />
            <f7-button large :fill="external && !!error" color="theme-alt" class="margin-top" text="Back" @click="back" />
          </f7-block>
        </template>

        <template v-else-if="stage === 'commands'">
          <f7-block>
            <template v-if="external">
              Only an administrator of this host can store the login. Run these commands in a terminal on the host. They ask for the
              secret_id of the AppRole. They restart openHAB, and then you can check again.
            </template>
            <template v-else>
              Only an administrator of this host can create this key. Run these commands in a terminal on the host. They restart openHAB,
              and then you can check again.
            </template>
          </f7-block>
          <f7-block strong>
            <pre class="setup-command">{{ key?.setupCommand }}</pre>
            <f7-link @click="copyCommands">Copy the commands</f7-link>
          </f7-block>
          <f7-block>
            <f7-button large fill color="theme-alt" text="Check again" @click="checkAgain" />
            <f7-button large color="theme-alt" class="margin-top" text="Back" @click="back" />
          </f7-block>
        </template>

        <template v-else-if="stage === 'recovery-key'">
          <f7-block>
            <strong>{{ t('setupwizard.secrets.notSaved') }}</strong>
          </f7-block>
          <f7-block>
            <f7-button large fill color="theme-alt" :text="t('setupwizard.secrets.save')" @click="saveKey" />
            <f7-button large color="theme-alt" class="margin-top" text="Later" popup-close />
          </f7-block>
        </template>

        <template v-else>
          <f7-block>
            <p v-if="external">openHAB logged in to your server and encrypted a test value there.</p>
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
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import copyToClipboard from '@/js/clipboard'
import { showToast } from '@/js/dialog-promises'
import { loadLocaleMessages } from '@/js/i18n'
import { getBackendName, getServerErrorMessage } from '@/js/secrets'
import { showErrorDialog, showSoftwareKeyDialog } from '@/js/secrets-dialogs'
import {
  enableSoftwareKey,
  getHttpsUrl,
  getOpenBaoSettings,
  isOtherServer,
  isPrivateConnection,
  isSameServer,
  LOCAL,
  OPENBAO,
  type OpenBaoMode,
  type OpenBaoSettings,
  type OpenBaoTarget,
  useSecretsSetup
} from '@/js/secrets-setup'

/**
 * The setup wizard of a secrets add-on, for the Secrets page and for the settings page of the add-on.
 */
const MODES: { mode: OpenBaoMode; title: string; footer: string }[] = [
  {
    mode: 'embedded',
    title: 'On this openHAB host',
    footer: 'openHAB installs, starts and manages its own OpenBao server. Choose this if you do not have a server.'
  },
  {
    mode: 'external',
    title: 'On my own server',
    footer: 'You manage OpenBao outside openHAB, and openHAB only logs in.'
  }
]
const MOVE_WARNING =
  'Stored secrets and encrypted passwords stay on the OpenBao server that openHAB uses now. They do not work with the new one until you enter them again.'

const props = withDefaults(defineProps<{ provider?: string }>(), { provider: OPENBAO })
const emit = defineEmits<{ closed: [] }>()

const { t, mergeLocaleMessage } = useI18n({ useScope: 'local' })
void loadLocaleMessages('setup-wizard', mergeLocaleMessage)

const setup = useSecretsSetup((key) => t(key))
const { status, stage, running, error } = setup
const step = ref<'protection' | 'mode' | 'server' | 'setup'>('protection')
const mode = ref<OpenBaoMode>('embedded')
const server = reactive({ url: '', caCertificate: '', namespace: '', roleId: '', wrappingToken: '' })
/** The settings of the add-on before this setup */
const settings = ref<OpenBaoSettings | null>(null)
const formProblem = ref('')
const loaded = computed(() => !!status.value && (props.provider !== OPENBAO || !!settings.value))

const name = computed(() => (props.provider === LOCAL ? 'Local Encryption' : 'OpenBao'))
const external = computed(() => props.provider === OPENBAO && mode.value === 'external')
const key = computed(() => status.value?.encryptionKeys.find((k) => k.provider === props.provider))
const backendName = computed(() => getBackendName(status.value?.platformBackend ?? ''))
const otherDefault = computed(() => (status.value?.defaultEncryptionProvider === OPENBAO ? 'OpenBao' : null))
const isPrivate = computed(() => !!status.value && isPrivateConnection(status.value))
const httpsUrl = computed(() => (status.value ? getHttpsUrl(status.value) : null))
/** With this backend, only root can store the login */
const sealedByRoot = computed(() => status.value?.platformBackend === 'systemd-creds')
const canKeepLogin = computed(
  () =>
    settings.value?.mode === 'external' &&
    isSameServer(settings.value.url, server.url) &&
    !!settings.value.roleId &&
    settings.value.roleId === server.roleId.trim()
)
const target = computed<OpenBaoTarget>(() => (mode.value === 'external' ? { mode: 'external', ...server } : { mode: 'embedded' }))
const movesAway = computed(() => !!key.value?.keyId && !!settings.value && isOtherServer(settings.value, target.value))
const progress = computed(() => {
  if (stage.value === 'missing') return `Installing ${name.value}`
  if (external.value) return 'Connecting to your OpenBao server'
  if (stage.value === 'starting' && props.provider === OPENBAO) return t('setupwizard.secrets.starting')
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
  await setup.run(props.provider, props.provider === OPENBAO ? target.value : undefined)
  // the token works only once
  server.wrappingToken = ''
}

// the settings are saved already, so only the state is new
async function checkAgain() {
  await setup.run(props.provider)
}

async function tryAgain() {
  await (external.value ? checkAgain() : start())
}

async function saveKey() {
  await setup.save(props.provider)
}

async function connect() {
  formProblem.value = ''
  if (!server.url.trim()) formProblem.value = 'Enter the address of your server'
  else if (!server.roleId.trim()) formProblem.value = 'Enter the Role ID'
  else if (!sealedByRoot.value && !canKeepLogin.value && !server.wrappingToken.trim()) formProblem.value = 'Enter the wrapping token'
  if (!formProblem.value) await start()
}

async function back() {
  step.value = props.provider === LOCAL ? 'protection' : external.value ? 'server' : 'mode'
  // the setup can have changed the settings
  await load()
}

async function useSoftwareKey() {
  if (!(await showSoftwareKeyDialog())) return
  try {
    await enableSoftwareKey()
  } catch (err) {
    await showErrorDialog(err, 'The software key is not in use')
  }
  await setup.load(props.provider)
}

function copyCommands() {
  copyToClipboard(key.value?.setupCommand ?? '', { onSuccess: () => void showToast('Copied') })
}

async function load() {
  await setup.load(props.provider)
  if (props.provider !== OPENBAO || error.value) return
  try {
    const current = await getOpenBaoSettings()
    if (!settings.value) {
      // the user runs the setup again to complete or change an earlier choice
      mode.value = current.mode
      const { url, caCertificate, namespace, roleId } = current
      Object.assign(server, { url, caCertificate, namespace, roleId })
    }
    settings.value = current
  } catch (err) {
    error.value = await getServerErrorMessage(err)
  }
}

onMounted(load)
</script>
