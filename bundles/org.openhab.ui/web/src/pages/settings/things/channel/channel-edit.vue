<template>
  <f7-page @page:afterin="onPageAfterIn" name="channel-edit">
    <f7-navbar>
      <oh-nav-content
        :title="channel.label"
        :subtitle="thing.label"
        :back-link="thing.editable ? 'Cancel' : 'Back'"
        :editable="thing.editable"
        save-link="Done"
        @save="save()"
        :f7router />
    </f7-navbar>
    <f7-block class="block-narrow">
      <f7-col v-if="channel">
        <channel-general-settings
          :channel="channel"
          :channelType="channelType"
          :createMode="false"
          :read-only="!thing.editable ? true : null" />
      </f7-col>
      <f7-col v-if="channelType != null">
        <group-box v-if="!configDescription.parameters || noConfig" title="Configuration">
          <f7-block-footer class="padding"> This channel has no configuration. </f7-block-footer>
        </group-box>
        <config-sheet
          ref="configSheet"
          :parameter-groups="configDescription.parameterGroups"
          :parameters="configDescription.parameters"
          :configuration="config"
          :read-only="!thing.editable"
          encryptable />
      </f7-col>
    </f7-block>
  </f7-page>
</template>

<script>
import { f7, theme } from 'framework7-vue'

import ChannelGeneralSettings from '@/pages/settings/things/channel/channel-general-settings.vue'
import ConfigSheet from '@/components/config/config-sheet.vue'
import OhNavContent from '@/components/navigation/oh-nav-content.vue'

import { backFromCurrentRoute } from '@/js/navigation'
import { getServerErrorMessage } from '@/js/secrets'

export default {
  components: {
    OhNavContent,
    ChannelGeneralSettings,
    ConfigSheet
  },
  props: {
    thing: Object,
    thingType: Object,
    channel: Object,
    channelType: Object,
    channelId: String,
    onSave: Function,
    f7router: Object,
    f7route: Object
  },
  setup() {
    return { theme }
  },
  data() {
    return {
      configDescription: {},
      config: {},
      noConfig: false
    }
  },
  methods: {
    onPageAfterIn(event) {
      this.config = Object.assign({}, this.channel.configuration)
      this.$oh.api
        .get(`/rest/config-descriptions/channel:${this.thing.UID}:${encodeURIComponent(this.channelId)}`)
        .then((ct) => {
          this.configDescription = ct
        })
        .catch((err) => {
          if (err === 'Not Found' || err === 404) {
            this.noConfig = true
          }
        })
    },
    async save() {
      let configuration
      try {
        configuration = { ...this.config, ...(await this.$refs.configSheet?.encryptPasswords(this.channel.uid)) }
      } catch (err) {
        f7.dialog.alert(await getServerErrorMessage(err), 'Not saved: cannot encrypt the password')
        return
      }
      let finalChannel = Object.assign({}, this.channel, {
        configuration
      })
      this.onSave?.(finalChannel)
      backFromCurrentRoute(this.f7router)
    }
  }
}
</script>
