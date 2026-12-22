<template>
  <div class="parameter-password">
    <ul v-if="reference">
      <f7-list-item :title="configDescription.label" :footer="referenceFooter">
        <template #media>
          <f7-icon :f7="reference.type === 'encrypted' ? 'lock_fill' : 'tray_full_fill'" color="green" size="22" />
        </template>
        <template #after>
          <span class="reference-label">{{ reference.type === 'encrypted' ? 'Encrypted' : 'Stored secret' }}</span>
          <f7-link v-if="!readOnly && !configDescription.readOnly" @click="replace">Replace</f7-link>
        </template>
      </f7-list-item>
    </ul>
    <template v-else>
      <parameter-text v-bind="$props" @input="(value) => $emit('input', value)" />
      <ul v-if="previousReference || offersEncryption || missesEncryption">
        <f7-list-item v-if="previousReference">
          <template #title>
            <f7-link @click="keepPrevious">Keep the current password</f7-link>
          </template>
        </f7-list-item>
        <f7-list-item v-if="offersEncryption" title="Encrypt when I save" :footer="encryptionFooter">
          <template #after>
            <f7-toggle :checked="encrypts" @toggle:change="(on) => passwordEncryption.setEncrypts(configDescription.name, on)" />
          </template>
        </f7-list-item>
        <f7-list-item v-if="missesEncryption" title="Save without encryption" :footer="missingFooter">
          <template #after>
            <f7-toggle
              color="red"
              :checked="passwordEncryption.savesPlaintext(configDescription.name)"
              @toggle:change="(on) => passwordEncryption.setSavesPlaintext(configDescription.name, on)" />
          </template>
        </f7-list-item>
      </ul>
    </template>
  </div>
</template>

<style lang="stylus">
.parameter-password
  .reference-label
    margin-right 12px
  .item-footer
    white-space normal
</style>

<script>
import { parseReference, isPlaintext } from '@/js/secrets'
import ParameterText from './parameter-text.vue'

/**
 * A password of a Thing or channel. It never shows a reference as if it were a password.
 * The config sheet provides `passwordEncryption` and encrypts the value when the page saves it.
 */
export default {
  components: {
    ParameterText
  },
  props: {
    readOnly: Boolean,
    configDescription: Object,
    value: [String, Array]
  },
  emits: ['input'],
  inheritAttrs: false,
  inject: ['passwordEncryption'],
  data() {
    return {
      previousReference: null
    }
  },
  computed: {
    reference() {
      return parseReference(this.value)
    },
    referenceFooter() {
      return this.reference.type === 'encrypted' ? 'openHAB does not show it again' : this.reference.name
    },
    offersEncryption() {
      return !this.readOnly && !this.configDescription.readOnly && isPlaintext(this.value) && this.passwordEncryption.isAvailable()
    },
    missesEncryption() {
      return !this.readOnly && !this.configDescription.readOnly && this.passwordEncryption.isMissing(this.configDescription.name)
    },
    missingFooter() {
      return 'openHAB cannot encrypt now. Settings → Secrets shows why. Without encryption, anyone who can read the configuration or a backup can read this password.'
    },
    encrypts() {
      return this.passwordEncryption.encrypts(this.configDescription.name)
    },
    encryptionFooter() {
      if (!this.encrypts) return 'Anyone who can read the configuration can read this password'
      if (this.passwordEncryption.isSaved(this.configDescription.name)) {
        return 'Older backups of openHAB still contain this password. A new password on the device or service makes them harmless.'
      }
      return undefined
    }
  },
  watch: {
    reference(reference) {
      if (reference) this.previousReference = null
    }
  },
  methods: {
    replace() {
      this.previousReference = this.value
      this.$emit('input', '')
    },
    keepPrevious() {
      this.$emit('input', this.previousReference)
    }
  }
}
</script>
