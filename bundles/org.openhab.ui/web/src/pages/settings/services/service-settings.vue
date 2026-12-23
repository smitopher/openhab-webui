<template>
  <f7-page ref="service-settings-page" @page:afterin="onPageAfterIn" @page:beforeout="onPageBeforeOut">
    <f7-navbar>
      <oh-nav-content
        :title="service.label + dirtyIndicator"
        back-link="Settings"
        back-link-url="/settings/"
        :save-link="`Save${$device.desktop ? ' (Ctrl-S)' : ''}`"
        @save="save()"
        :f7router />
    </f7-navbar>
    <secrets-setup-button v-if="serviceId === OPENBAO_SERVICE" :provider="OPENBAO" @closed="loadConfig" />
    <openbao-web-ui v-if="serviceId === OPENBAO_SERVICE && config" :saved="savedConfig" :edited="config" />
    <f7-block v-if="configDescriptions && config" form class="block-narrow">
      <f7-col>
        <config-sheet
          :parameter-groups="configDescriptions.parameterGroups"
          :parameters="parameters"
          :configuration="config"
          :set-empty-config-as-null="true" />
      </f7-col>
    </f7-block>
  </f7-page>
</template>

<script>
import { nextTick } from 'vue'
import { f7 } from 'framework7-vue'

import fastDeepEqual from 'fast-deep-equal/es6'
import cloneDeep from 'lodash/cloneDeep'

import ConfigSheet from '@/components/config/config-sheet.vue'
import OpenbaoWebUi from '@/components/secrets/openbao-web-ui.vue'
import SecretsSetupButton from '@/components/secrets/secrets-setup-button.vue'
import { showToast } from '@/js/dialog-promises'
import { getOpenBaoParameters, withoutUnusedToken } from '@/js/openbao-settings'
import { OPENBAO, OPENBAO_SERVICE } from '@/js/secrets-setup'
import { useDirty } from '@/pages/useDirty'

export default {
  components: {
    ConfigSheet,
    OpenbaoWebUi,
    SecretsSetupButton
  },
  props: {
    serviceId: String,
    f7router: Object
  },
  setup() {
    const { dirty, dirtyIndicator } = useDirty('service-settings-page')
    return { dirty, dirtyIndicator, OPENBAO, OPENBAO_SERVICE }
  },
  data() {
    return {
      service: {},
      configDescriptions: null,
      config: null,
      savedConfig: {},
      loading: true
    }
  },
  computed: {
    parameters() {
      const { parameters } = this.configDescriptions
      return this.serviceId === OPENBAO_SERVICE ? getOpenBaoParameters(parameters, this.config) : parameters
    }
  },
  watch: {
    config: {
      handler: function () {
        if (!this.loading) {
          this.dirty = !fastDeepEqual(this.config, this.savedConfig)
        }
      },
      deep: true
    }
  },
  methods: {
    save() {
      const config = this.serviceId === OPENBAO_SERVICE ? withoutUnusedToken(this.config) : this.config
      this.$oh.api.put('/rest/services/' + this.serviceId + '/config', config).then(() => {
        showToast('Saved')
      })
      if (this.serviceId === 'org.openhab.i18n') {
        f7.emit('sidebarRefresh', this.config.locale)
      }
      this.savedConfig = cloneDeep(this.config)
      this.dirty = false
      this.f7router.back()
    },
    loadConfig() {
      this.loading = true
      this.$oh.api.get('/rest/services/' + this.serviceId + '/config').then((data) => {
        this.config = data
        this.savedConfig = cloneDeep(this.config)
        this.dirty = false
        nextTick(() => {
          this.loading = false
        })
      })
    },
    onPageAfterIn() {
      if (window) {
        window.addEventListener('keydown', this.keyDown)
      }
    },
    onPageBeforeOut() {
      if (window) {
        window.removeEventListener('keydown', this.keyDown)
      }
    },
    keyDown(ev) {
      if (ev.keyCode === 83 && (ev.ctrlKey || ev.metaKey) && !(ev.altKey || ev.shiftKey)) {
        this.save()
        ev.stopPropagation()
        ev.preventDefault()
      }
    }
  },
  created() {
    this.$oh.api.get('/rest/services/' + this.serviceId).then((data) => {
      this.service = data

      if (this.service.configDescriptionURI) {
        this.$oh.api.get('/rest/config-descriptions/' + this.service.configDescriptionURI).then((data2) => {
          this.configDescriptions = data2

          this.loadConfig()
        })
      }
    })
  }
}
</script>
