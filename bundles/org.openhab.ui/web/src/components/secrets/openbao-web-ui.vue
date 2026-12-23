<template>
  <f7-block v-if="url || unsaved" class="block-narrow openbao-web-ui">
    <f7-col>
      <f7-list media-list>
        <f7-list-item v-if="unsaved" title="OpenBao web UI" footer="Save the settings to start it. The link is then here.">
          <template #media>
            <f7-icon f7="info_circle" color="gray" />
          </template>
        </f7-list-item>
        <f7-list-item v-else-if="external" :link="url" external target="_blank" title="Open the OpenBao web UI" :footer="url">
          <template #media>
            <f7-icon f7="arrow_up_right_square" color="blue" />
          </template>
        </f7-list-item>
        <f7-list-item v-else-if="!running" title="The OpenBao web UI is not running" :footer="notRunning">
          <template #media>
            <f7-icon f7="exclamationmark_triangle" color="orange" />
          </template>
        </f7-list-item>
        <template v-else>
          <f7-list-item
            v-if="tunnel"
            title="First open an SSH tunnel, because the web UI answers only on the openHAB host"
            :footer="tunnel">
            <template #media>
              <f7-icon f7="lock_shield" color="orange" />
            </template>
            <template #after>
              <f7-link @click="copyTunnel(tunnel)">Copy</f7-link>
            </template>
          </f7-list-item>
          <f7-list-item :link="url" external target="_blank" title="Open the OpenBao web UI" :footer="url">
            <template #media>
              <f7-icon f7="arrow_up_right_square" color="blue" />
            </template>
          </f7-list-item>
          <f7-list-item
            v-if="isPrivate"
            link
            no-chevron
            title="Add a login"
            footer="Creates a user for the web UI, or changes the password of a user"
            @click="addLogin">
            <template #media>
              <f7-icon f7="person_badge_plus" color="blue" />
            </template>
          </f7-list-item>
          <f7-list-item v-else title="Adding a login needs HTTPS" footer="Others on your network could read the password.">
            <template #media>
              <f7-icon f7="exclamationmark_shield" color="orange" />
            </template>
            <template v-if="httpsUrl" #after>
              <f7-link external :href="httpsUrl">Open with HTTPS</f7-link>
            </template>
          </f7-list-item>
        </template>
      </f7-list>
      <f7-block-footer v-if="!unsaved && !external && running" class="padding-horizontal">
        Your browser warns about the certificate, because openHAB creates it. Compare its SHA-256 fingerprint with the one in the log of
        openHAB. In the web UI, select the method Userpass.
      </f7-block-footer>
    </f7-col>
  </f7-block>
</template>

<style lang="stylus">
.openbao-web-ui
  .item-footer, .item-title
    white-space normal
</style>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import * as api from '@/api'
import copyToClipboard from '@/js/clipboard'
import { showToast } from '@/js/dialog-promises'
import { getTunnelCommand, getWebUiUrl, hasEmbeddedWebUi } from '@/js/openbao-settings'
import { showOpenBaoLoginDialog } from '@/js/secrets-dialogs'
import { getHttpsUrl, getSetupStage, isPrivateConnection, OPENBAO, OPENBAO_SERVICE } from '@/js/secrets-setup'

/**
 * Leads from the settings of the OpenBao add-on to the web UI of OpenBao.
 */
const props = defineProps<{
  /** The settings that OpenBao runs with */
  saved: Record<string, unknown>
  /** The settings on the page */
  edited: Record<string, unknown>
}>()

const POLL_INTERVAL = 2000

const status = ref<api.SecretsStatusDto | null>(null)
let timer: ReturnType<typeof setTimeout> | undefined
let generation = 0

const url = computed(() => getWebUiUrl(props.saved) ?? undefined)
const external = computed(() => props.saved.mode === 'external')
const unsaved = computed(() => hasEmbeddedWebUi(props.edited) && !hasEmbeddedWebUi(props.saved))
const stage = computed(() => (status.value ? getSetupStage(status.value, OPENBAO) : 'starting'))
const isPrivate = computed(() => !!status.value && isPrivateConnection(status.value))
const httpsUrl = computed(() => status.value && getHttpsUrl(status.value, `/settings/services/${OPENBAO_SERVICE}`))
const running = computed(() => stage.value === 'ready' || stage.value === 'recovery-key')
const notRunning = computed(() =>
  stage.value === 'starting' ? 'OpenBao is starting.' : 'OpenBao does not run. Settings → Secrets says why.'
)
const tunnel = computed(() => getTunnelCommand(props.saved, window.location.hostname))

function copyTunnel(command: string) {
  copyToClipboard(command, {
    onSuccess: () => {
      void showToast('Command copied')
    }
  })
}

async function addLogin() {
  const userName = await showOpenBaoLoginDialog(async ({ userName, password, newPassword }) => {
    await api.setSecretStoreUserPassword({ provider: OPENBAO, userName, secretStoreUserRequestDto: { password, newPassword } })
  })
  if (userName) void showToast(`Saved the login ${userName}`)
}

async function load() {
  const mine = ++generation
  clearTimeout(timer)
  if (!hasEmbeddedWebUi(props.saved)) return
  let next: api.SecretsStatusDto | null = null
  try {
    next = (await api.getSecretsStatus())!
  } catch (err) {
    console.debug('Cannot load the state of OpenBao: ', err)
  }
  if (mine !== generation) return
  status.value = next
  if (stage.value === 'starting') timer = setTimeout(() => void load(), POLL_INTERVAL)
}

watch(() => props.saved, load, { immediate: true })
onBeforeUnmount(() => {
  generation++
  clearTimeout(timer)
})
</script>
