<template>
  <f7-page @page:afterin="load">
    <f7-navbar>
      <oh-nav-content title="Secrets" back-link="Settings" back-link-url="/settings/" :f7router />
    </f7-navbar>

    <f7-block v-if="error" class="block-narrow">
      <f7-col>
        <f7-list>
          <f7-list-item title="Cannot load the state of the secrets" :footer="error" />
          <f7-list-button color="theme-alt" title="Try again" @click="load" />
        </f7-list>
      </f7-col>
    </f7-block>

    <f7-block v-else-if="status" class="block-narrow secrets-page">
      <f7-col>
        <f7-block-title medium>Passwords</f7-block-title>
        <f7-list media-list>
          <f7-list-item title="Encrypt new passwords" :footer="policyFooter">
            <template #media>
              <f7-icon :f7="policy === 'on' ? 'lock_shield_fill' : 'lock_open'" :color="policy === 'on' ? 'green' : 'gray'" />
            </template>
            <template #after>
              <f7-toggle :key="toggleKey" :checked="policy === 'on'" @toggle:change="setPolicy" />
            </template>
          </f7-list-item>
          <f7-list-item link="/settings/services/org.openhab.secrets" title="Settings" :footer="providerFooter">
            <template #media>
              <f7-icon f7="gear" color="gray" />
            </template>
          </f7-list-item>
        </f7-list>

        <f7-block-footer v-if="canEncrypt" class="padding-horizontal">
          To encrypt a password, open a Thing, enter the password and save. Do this also for the passwords that you saved before.
        </f7-block-footer>

        <f7-list v-if="status.encryptionKeys.length && !isPrivate" media-list>
          <f7-list-item
            title="Recovery key, restore and reset need HTTPS"
            :footer="
              httpsUrl
                ? 'Others on your network could read this connection. Your browser may warn about the certificate of openHAB.'
                : 'Others on your network could read this connection. Open openHAB over HTTPS, or in a browser on the openHAB host.'
            ">
            <template #media>
              <f7-icon f7="exclamationmark_shield" color="orange" />
            </template>
            <template v-if="httpsUrl" #after>
              <f7-link external :href="httpsUrl">Open with HTTPS</f7-link>
            </template>
          </f7-list-item>
        </f7-list>

        <template v-for="key in keys" :key="key.provider">
          <f7-block-title medium>{{ getProviderName(key.provider) }}</f7-block-title>
          <f7-list media-list>
            <f7-list-item :title="keyState(key).title" :footer="keyState(key).footer">
              <template #media>
                <f7-icon :f7="keyState(key).icon" :color="keyState(key).color" />
              </template>
            </f7-list-item>
            <f7-list-item v-if="key.warning" title="Your last change is not complete" :footer="key.warning">
              <template #media>
                <f7-icon f7="exclamationmark_triangle_fill" color="orange" />
              </template>
            </f7-list-item>
            <f7-list-item
              v-if="key.exposed"
              title="An older copy can still open this key"
              footer="A file in the user data protected it before. If someone else can have a copy of that file, make a new key, and give your devices new passwords, because the copy also opens the old ones.">
              <template #media>
                <f7-icon f7="exclamationmark_triangle_fill" color="orange" />
              </template>
            </f7-list-item>
            <f7-list-item
              v-if="key.protection"
              :link="
                key.provider === BUILT_IN ? '/settings/services/org.openhab.secrets' : '/settings/services/org.openhab.secrets.platform'
              "
              title="Protected by"
              :footer="getProtectionName(key.protection)">
              <template #media>
                <f7-icon
                  :f7="key.protection === 'software' ? 'exclamationmark_triangle_fill' : 'checkmark_shield'"
                  :color="key.protection === 'software' ? 'red' : 'gray'" />
              </template>
            </f7-list-item>
            <f7-list-item
              v-if="key.provider === OPENBAO"
              :link="`/settings/services/${OPENBAO_SERVICE}`"
              title="Settings of the connection"
              footer="Embedded or external server, address, port and the names of the engines">
              <template #media>
                <f7-icon f7="gear" color="gray" />
              </template>
            </f7-list-item>
            <template v-if="isPrivate">
              <f7-list-item
                v-if="key.keyId && !key.recoveryKeyShown"
                link
                no-chevron
                title="Show the recovery key once"
                footer="You need it when this host fails or when you move to another host"
                @click="takeRecoveryKey(key)">
                <template #media>
                  <f7-icon f7="eye" color="orange" />
                </template>
              </f7-list-item>
              <template v-if="key.writable">
                <f7-list-item
                  link
                  no-chevron
                  title="Restore a recovery key"
                  footer="Makes the encrypted passwords of another host or of a backup work here"
                  @click="restoreKey(key)">
                  <template #media>
                    <f7-icon f7="arrow_counterclockwise" color="gray" />
                  </template>
                </f7-list-item>
                <f7-list-item
                  v-if="key.keyId || key.problem"
                  link
                  no-chevron
                  title="Make a new key"
                  :footer="
                    key.exposed
                      ? 'Older backups then cannot open passwords that you encrypt later. Every encrypted password stops working'
                      : 'Only when the recovery key is lost. Every encrypted password stops working'
                  "
                  @click="resetKey(key)">
                  <template #media>
                    <f7-icon f7="trash" color="red" />
                  </template>
                </f7-list-item>
              </template>
            </template>
          </f7-list>
          <template v-if="key.setupCommand">
            <f7-block>
              Only an administrator of this host can do this step. Run these commands in a terminal on the host. They restart openHAB.
            </f7-block>
            <f7-block strong>
              <pre class="setup-command">{{ key.setupCommand }}</pre>
              <f7-link @click="copyCommand(key.setupCommand)">Copy the commands</f7-link>
            </f7-block>
          </template>
        </template>

        <f7-block-title medium>Hardware</f7-block-title>
        <f7-list media-list>
          <f7-list-item :title="protection.title" :footer="protection.footer">
            <template #media>
              <f7-icon :f7="protection.icon" :color="protection.color" />
            </template>
          </f7-list-item>
          <f7-list-item
            v-if="!status.platformBackend"
            link="/developer/log-viewer/"
            title="Log viewer"
            footer="The messages of PlatformSecureStorageManager say why">
            <template #media>
              <f7-icon f7="doc_text_search" color="gray" />
            </template>
          </f7-list-item>
          <f7-list-item
            link="/settings/services/org.openhab.secrets.platform"
            title="Hardware settings"
            footer="Choose a TPM, or set up a USB security key, such as a YubiKey">
            <template #media>
              <f7-icon f7="gear" color="gray" />
            </template>
          </f7-list-item>
        </f7-list>

        <f7-block-title medium>Setup of OpenBao</f7-block-title>
        <f7-list>
          <f7-list-button
            color="theme-alt"
            :title="hasOpenBao ? 'Run the setup of OpenBao again' : 'Set up OpenBao'"
            @click="setupOpened = true" />
          <f7-list-button v-if="!status.platformBackend" color="red" title="Use a software key: NOT SECURE" @click="useSoftwareKey" />
        </f7-list>
        <f7-block-footer class="padding-horizontal">
          For advanced users. OpenBao is a server that encrypts passwords and also stores secrets. openHAB can run it on this host, or use
          your own server.
        </f7-block-footer>
      </f7-col>
    </f7-block>

    <f7-block v-else class="text-align-center">
      <f7-preloader />
    </f7-block>

    <secrets-setup v-if="setupOpened" @closed="onSetupClosed" />
  </f7-page>
</template>

<style lang="stylus">
.secrets-page
  .item-footer, .item-title
    white-space normal
  .setup-command
    overflow-x auto
    font-size 12px
</style>

<script>
import { useI18n } from 'vue-i18n'

import * as api from '@/api'
import copyToClipboard from '@/js/clipboard'
import { showAlertDialog, showToast } from '@/js/dialog-promises'
import { loadLocaleMessages } from '@/js/i18n'
import {
  getBackendName,
  getEncryptionPolicy,
  getHardwareOffer,
  getProtectionName,
  getServerErrorMessage,
  BUILT_IN,
  savePasswordEncryption,
  selectEncryptionProvider
} from '@/js/secrets'
import { ApiError } from '@/js/hey-api'
import { showErrorDialog, showKeyActionDialog, showSoftwareKeyDialog } from '@/js/secrets-dialogs'
import { enableSoftwareKey, getHttpsUrl, isPrivateConnection, OPENBAO, OPENBAO_SERVICE, saveRecoveryKey } from '@/js/secrets-setup'
import SecretsSetup from '@/components/secrets/secrets-setup.vue'

export default {
  components: { SecretsSetup },
  props: {
    f7router: Object
  },
  setup() {
    // the recovery key dialog shares its texts with the first-use wizard
    const { t, mergeLocaleMessage } = useI18n({ useScope: 'local' })
    loadLocaleMessages('setup-wizard', mergeLocaleMessage)
    return { t, getProtectionName, BUILT_IN, OPENBAO, OPENBAO_SERVICE }
  },
  data() {
    return {
      status: null,
      error: null,
      httpsUrl: null,
      setupOpened: false,
      toggleKey: 0
    }
  },
  computed: {
    isPrivate() {
      return isPrivateConnection(this.status)
    },
    policy() {
      return getEncryptionPolicy(this.status)
    },
    policyFooter() {
      if (this.policy === 'on') return 'openHAB encrypts the passwords of Things and channels when you save them'
      if (this.policy === 'ask') return 'openHAB asks you when you save the first password of a Thing or channel'
      return 'Anyone who can read the configuration can read new passwords'
    },
    providerFooter() {
      const provider = this.status.defaultEncryptionProvider
      return provider ? `Encrypted by: ${this.getProviderName(provider)}` : 'Choose what encrypts new passwords'
    },
    /** The built-in encryption comes first */
    keys() {
      return [...this.status.encryptionKeys].sort((a, b) => Number(b.provider === BUILT_IN) - Number(a.provider === BUILT_IN))
    },
    hasOpenBao() {
      return this.status.encryptionKeys.some((key) => key.provider === OPENBAO && key.keyId && key.recoveryKeyShown)
    },
    canEncrypt() {
      return selectEncryptionProvider(this.status) !== null
    },
    protection() {
      const backend = this.status.platformBackend
      if (!backend) {
        return {
          title: 'No hardware found',
          footer:
            'openHAB found no TPM or Secure Enclave that it can use. A USB security key needs its settings first. OpenBao needs hardware, and the built-in encryption works without it.',
          icon: 'shield_slash',
          color: 'orange'
        }
      }
      if (backend === 'software') {
        return {
          title: 'NOT SECURE: a software key',
          footer: 'Anyone with a copy of the user data or of a backup can read every secret',
          icon: 'exclamationmark_triangle_fill',
          color: 'red'
        }
      }
      return {
        title: getBackendName(backend),
        footer: getHardwareOffer(this.status)
          ? 'Can also protect the built-in encryption. Choose it there under “Protected by”.'
          : 'Can protect the keys of OpenBao and of the built-in encryption',
        icon: 'checkmark_shield_fill',
        color: 'green'
      }
    }
  },
  methods: {
    async load() {
      try {
        this.status = await api.getSecretsStatus()
        this.error = null
        this.httpsUrl = getHttpsUrl(this.status)
      } catch (err) {
        this.error = await getServerErrorMessage(err)
      }
    },
    onSetupClosed() {
      this.setupOpened = false
      void this.load()
    },
    getProviderName(provider) {
      return { [BUILT_IN]: 'Built-in encryption', [OPENBAO]: 'OpenBao' }[provider] ?? provider
    },
    /**
     * Turns the encryption of new passwords on or off. With the built-in encryption, the user also gets the recovery key right away.
     */
    async setPolicy(on) {
      if (on === (this.policy === 'on')) return
      await this.run('Nothing was changed', async () => {
        await savePasswordEncryption(on)
        const key = this.status.encryptionKeys.find((k) => k.provider === BUILT_IN)
        if (!on || this.status.defaultEncryptionProvider !== BUILT_IN || !key?.writable || key.keyId || key.problem) return
        await api.createEncryptionKey({ provider: BUILT_IN })
        await saveRecoveryKey(BUILT_IN, this.status, this.t)
      })
      // the toggle moved already, and must show the real state also after an error
      this.toggleKey++
    },
    keyState(key) {
      if (key.problem) return { title: 'There is a problem', footer: key.problem, icon: 'exclamationmark_triangle_fill', color: 'red' }
      if (key.starting) {
        return {
          title: 'Starting',
          footer: 'This can take a few minutes. Open this page again to see the result',
          icon: 'hourglass',
          color: 'gray'
        }
      }
      if (key.keyId) return { title: 'Ready', footer: `Key ${key.keyId}`, icon: 'lock_fill', color: 'green' }
      if (key.writable) {
        return {
          title: 'No key yet',
          footer: 'openHAB creates it when it encrypts the first password',
          icon: 'lock_open',
          color: 'gray'
        }
      }
      return { title: 'No key', footer: 'openHAB cannot create a key with this backend', icon: 'lock_open', color: 'orange' }
    },
    /**
     * Runs an action and then shows the new state. It reports an error to the user.
     */
    async run(title, action) {
      try {
        await action()
      } catch (err) {
        await showErrorDialog(err, title)
      }
      await this.load()
    },
    async takeRecoveryKey({ provider }) {
      await saveRecoveryKey(provider, this.status, this.t)
      await this.load()
    },
    async restoreKey({ provider, keyId }) {
      const answers = await showKeyActionDialog({
        title: 'Restore a recovery key',
        text: keyId
          ? 'This host already has a key. Passwords that were encrypted with it stop working when you replace it.'
          : 'Enter the recovery key of the host that encrypted your passwords.',
        button: 'Restore',
        recoveryKey: true,
        word: keyId ? 'REPLACE' : undefined
      })
      if (!answers) return
      const restore = async (replace) => {
        await api.restoreEncryptionKey({ provider, encryptionKeyRequestDto: { ...answers, replace } })
        void showToast('Key restored. Things with its encrypted passwords start now.', 5)
      }
      await this.run('Nothing was restored', async () => {
        try {
          await restore(!!keyId)
        } catch (err) {
          // the recovery key belongs to another key than the one that openHAB cannot open now
          if (keyId || !(err instanceof ApiError) || err.response.status !== 409) throw err
          const confirmed = await showKeyActionDialog({
            title: 'This is the recovery key of another key',
            text: 'openHAB has a key that it cannot open now, and this recovery key does not belong to it. If you replace that key, the passwords that were encrypted with it stop working.',
            button: 'Replace',
            word: 'REPLACE'
          })
          if (!confirmed) return
          answers.password = confirmed.password
          await restore(true)
        }
      })
    },
    async resetKey({ provider }) {
      const answers = await showKeyActionDialog({
        title: 'Make a new key',
        text: 'You cannot undo this. Every encrypted password stops working, and you must enter each of them again. If you still have the recovery key, restore it instead.',
        button: 'Make a new key',
        word: 'RESET'
      })
      if (!answers) return
      await this.run('The key was not changed', async () => {
        await api.resetEncryptionKey({ provider, encryptionKeyRequestDto: { password: answers.password } })
        await showAlertDialog(
          'Show the new recovery key now and keep it offline. Then enter the passwords of your Things again: a Thing keeps its old password only until it restarts.',
          'Made a new key'
        )
      })
    },
    async useSoftwareKey() {
      if (await showSoftwareKeyDialog()) await this.run('The software key is not in use', enableSoftwareKey)
    },
    copyCommand(command) {
      copyToClipboard(command, { onSuccess: () => showToast('Copied') })
    }
  }
}
</script>
