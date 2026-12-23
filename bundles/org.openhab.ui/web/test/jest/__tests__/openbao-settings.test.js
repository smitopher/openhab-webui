import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '@/api'
import OpenbaoWebUi from '@/components/secrets/openbao-web-ui.vue'
import { getOpenBaoParameters, getTunnelCommand, getWebUiUrl, withoutUnusedToken } from '@/js/openbao-settings'

vi.mock('@/api', () => ({ getSecretsStatus: vi.fn() }))
vi.mock('@/js/dialog-promises', () => ({ showToast: vi.fn() }))

const status = (key) => ({
  platformBackend: 'cng',
  privateConnection: true,
  httpsPort: 8443,
  encryptionProviders: ['openbao'],
  encryptionKeys: [{ provider: 'openbao', recoveryKeyShown: true, writable: false, starting: false, ...key }]
})
const READY = status({ keyId: 'b5cf0504' })
const STARTING = status({ starting: true })

describe('getOpenBaoParameters', () => {
  const names = (config) =>
    getOpenBaoParameters(
      ['mode', 'url', 'caCertificate', 'namespace', 'roleId', 'wrappingToken', 'baoPath', 'port', 'webUi', 'kvMount'].map((name) => ({
        name
      })),
      config
    ).map((parameter) => parameter.name)

  it('shows only the settings of the selected mode', () => {
    expect(names({ mode: 'embedded' })).toEqual(['mode', 'baoPath', 'port', 'webUi', 'kvMount'])
    expect(names({})).toEqual(['mode', 'baoPath', 'port', 'webUi', 'kvMount'])
    expect(names({ mode: 'external' })).toEqual(['mode', 'url', 'caCertificate', 'namespace', 'roleId', 'wrappingToken', 'kvMount'])
  })
})

describe('withoutUnusedToken', () => {
  it('removes a token that embedded mode hides, and keeps the other settings', () => {
    expect(withoutUnusedToken({ mode: 'embedded', url: 'https://bao', wrappingToken: 'test' })).toEqual({
      mode: 'embedded',
      url: 'https://bao',
      wrappingToken: null
    })
    const external = { mode: 'external', wrappingToken: 'test' }
    expect(withoutUnusedToken(external)).toBe(external)
  })
})

describe('getWebUiUrl', () => {
  it('knows the web UI of both modes', () => {
    expect(getWebUiUrl({ webUi: true })).toBe('https://127.0.0.1:8210/ui/')
    expect(getWebUiUrl({ mode: 'embedded', webUi: true, port: 9000 })).toBe('https://127.0.0.1:9000/ui/')
    expect(getWebUiUrl({ mode: 'embedded', webUi: false })).toBeNull()
    expect(getWebUiUrl({ mode: 'external', webUi: true, url: 'https://bao.example.org:8200/' })).toBe('https://bao.example.org:8200/ui/')
  })

  it('makes no link from anything but a web address', () => {
    expect(getWebUiUrl({ mode: 'external', url: 'javascript:alert(1)' })).toBeNull()
    expect(getWebUiUrl({ mode: 'external' })).toBeNull()
  })
})

describe('getTunnelCommand', () => {
  it('is needed only from another computer', () => {
    expect(getTunnelCommand({ port: 9000 }, 'openhab-host')).toBe('ssh -L 9000:127.0.0.1:9000 openhab-host')
    expect(getTunnelCommand({}, 'localhost')).toBeNull()
    expect(getTunnelCommand({}, '127.0.0.1')).toBeNull()
  })
})

describe('OpenbaoWebUi', () => {
  // the elements of Framework7 are not registered here, so the attributes of the items are on the page
  const show = async (saved, edited = saved) => {
    const wrapper = mount(OpenbaoWebUi, { props: { saved, edited } })
    await flushPromises()
    return wrapper
  }
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.stubGlobal('isSecureContext', true)
    api.getSecretsStatus.mockResolvedValue(READY)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('shows nothing while the web UI is off', async () => {
    const wrapper = await show({ mode: 'embedded', webUi: false })
    expect(wrapper.html()).not.toContain('web UI')
    expect(api.getSecretsStatus).not.toHaveBeenCalled()
  })

  it('links to the running web UI', async () => {
    const wrapper = await show({ webUi: true, port: 9000 })
    expect(wrapper.html()).toContain('Open the OpenBao web UI')
    expect(wrapper.html()).toContain('https://127.0.0.1:9000/ui/')
    // the test runs on localhost
    expect(wrapper.html()).not.toContain('SSH tunnel')
  })

  it('has no link before the user saves', async () => {
    const wrapper = await show({ webUi: false }, { webUi: true })
    expect(wrapper.html()).toContain('Save the settings')
    expect(wrapper.html()).not.toContain('https://')
  })

  it('has no link until OpenBao runs', async () => {
    api.getSecretsStatus.mockResolvedValueOnce(STARTING)
    const wrapper = await show({ webUi: true })
    expect(wrapper.html()).toContain('OpenBao is starting')
    expect(wrapper.html()).not.toContain('Open the OpenBao web UI')
    await vi.advanceTimersByTimeAsync(2000)
    expect(wrapper.html()).toContain('Open the OpenBao web UI')
  })

  it('offers a login only over a connection that others cannot read', async () => {
    expect((await show({ webUi: true })).html()).toContain('Add a login')
    api.getSecretsStatus.mockResolvedValue({ ...READY, privateConnection: false })
    const html = (await show({ webUi: true })).html()
    expect(html).not.toContain('Add a login')
    expect(html).toContain('Adding a login needs HTTPS')
    expect(html).toContain('https://localhost:8443/settings/services/org.openhab.secrets.openbao')
  })

  it('links to an external server without a question about its state', async () => {
    const wrapper = await show({ mode: 'external', url: 'https://bao.example.org:8200' })
    expect(wrapper.html()).toContain('https://bao.example.org:8200/ui/')
    expect(api.getSecretsStatus).not.toHaveBeenCalled()
  })
})
