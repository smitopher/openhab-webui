import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import * as api from '@/api'
import en from '@/assets/i18n/setup-wizard/en.json'
import SecretsSetup from '@/components/secrets/secrets-setup.vue'
import SecretsSetupFirstUse from '@/components/secrets/secrets-setup-first-use.vue'
import { ApiError } from '@/js/hey-api'
import { selectEncryptionProvider } from '@/js/secrets'
import { showErrorDialog, showHttpsNeededDialog, showKeyActionDialog, showRecoveryKeyDialog } from '@/js/secrets-dialogs'
import { connectOpenBao, getSetupStage, prepareProvider, saveRecoveryKey } from '@/js/secrets-setup'

vi.mock('@/api', () => ({
  getSecretsStatus: vi.fn(),
  installAddonById: vi.fn(),
  createEncryptionKey: vi.fn(),
  takeEncryptionRecoveryKey: vi.fn(),
  getServiceConfig: vi.fn(),
  updateServiceConfig: vi.fn()
}))
vi.mock('@/js/i18n', () => ({ loadLocaleMessages: vi.fn() }))
vi.mock('@/js/dialog-promises', () => ({ showAlertDialog: vi.fn(), showToast: vi.fn() }))
vi.mock('@/js/secrets-dialogs', () => ({
  showErrorDialog: vi.fn(),
  showSoftwareKeyDialog: vi.fn(),
  showHttpsNeededDialog: vi.fn(),
  showKeyActionDialog: vi.fn(),
  showRecoveryKeyDialog: vi.fn()
}))

const t = (key) => en[key] ?? key
const key = (values) => ({ provider: 'openbao', recoveryKeyShown: false, writable: false, starting: false, ...values })
const status = (encryptionKeys, values) => ({
  secretProviders: [],
  encryptionProviders: encryptionKeys.map((k) => k.provider),
  platformBackend: 'cng',
  hardware: [{ type: 'tpm', state: 'ready' }],
  encryptionKeys,
  privateConnection: true,
  httpsPort: 8443,
  ...values
})
const LOCAL_KEY = (values) => key({ provider: 'openhab', writable: true, ...values })
const NONE = status([])
const STARTING = status([key({ starting: true })])
const UNSAVED = status([key({ keyId: 'b5cf0504' })])
const READY = status([key({ keyId: 'b5cf0504', recoveryKeyShown: true })])
const answers = (...values) => values.forEach((value) => api.getSecretsStatus.mockResolvedValueOnce(value))
const httpError = (code) => new ApiError('failed', new Response('', { status: code }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('isSecureContext', true)
  api.getServiceConfig.mockResolvedValue({ defaultProvider: 'openbao' })
  showKeyActionDialog.mockResolvedValue({ password: 'pw' })
  api.takeEncryptionRecoveryKey.mockResolvedValue({ recoveryKey: 'test-recovery-key' })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('getSetupStage', () => {
  it.each([
    ['no-hardware', status([], { platformBackend: undefined })],
    ['missing', NONE],
    ['starting', STARTING],
    ['problem', status([key({ problem: 'port in use' })])],
    ['commands', status([key({ setupCommand: 'sudo x' })])],
    ['no-key', status([key({ writable: true })])],
    ['recovery-key', UNSAVED],
    ['ready', READY],
    ['starting', status([], { encryptionProviders: ['openbao'] })]
  ])('is %s', (stage, current) => expect(getSetupStage(current, 'openbao')).toBe(stage))
  it('needs no hardware for the built-in encryption', () => {
    expect(getSetupStage(status([LOCAL_KEY()], { platformBackend: undefined }), 'openhab')).toBe('no-key')
  })
})

it('encrypts only with the default provider', () => {
  const local = key({ provider: 'openhab', keyId: '1', recoveryKeyShown: true })
  const both = (values) => status([local, key(values)], { defaultEncryptionProvider: 'openbao' })
  expect(selectEncryptionProvider(both({ keyId: '2' }))).toMatchObject({ provider: 'openbao', ready: true })
  expect(selectEncryptionProvider(both({ problem: 'port in use' }))).toBeNull()
  expect(selectEncryptionProvider(status([local], { defaultEncryptionProvider: 'openbao' }))).toBeNull()
})

describe('prepareProvider', () => {
  const prepare = async (provider = 'openbao', signal = new AbortController().signal) => {
    const result = prepareProvider(provider, () => {}, signal)
    result.catch(() => {})
    await vi.runAllTimersAsync()
    return result
  }

  it('installs a missing add-on once and waits until it works', async () => {
    answers(NONE, NONE, STARTING, UNSAVED)
    expect(await prepare()).toBe(UNSAVED)
    expect(api.installAddonById).toHaveBeenCalledExactlyOnceWith({ addonId: 'secrets-openbao' })
    expect(api.createEncryptionKey).not.toHaveBeenCalled()
  })
  it('waits for an add-on that the store does not have, but not for long', async () => {
    api.installAddonById.mockRejectedValue(httpError(404))
    answers(NONE, NONE, STARTING, READY)
    expect(await prepare()).toEqual(READY)
    expect(api.installAddonById).toHaveBeenCalledTimes(1)
    api.getSecretsStatus.mockResolvedValue(NONE)
    await expect(prepare()).rejects.toThrow('The add-on store does not have')
    api.installAddonById.mockRejectedValue(httpError(500))
    await expect(prepare()).rejects.toThrow(ApiError)
  })
  it('creates a missing key but never touches one that exists', async () => {
    const local = (values) => status([key({ provider: 'openhab', writable: true, ...values })])
    answers(local(), local({ keyId: '1' }))
    await prepare('openhab')
    expect(api.createEncryptionKey).toHaveBeenCalledExactlyOnceWith({ provider: 'openhab' })
    api.createEncryptionKey.mockClear()
    answers(local({ keyId: '1' }))
    await prepare('openhab')
    answers(local({ problem: 'no TPM' }))
    await prepare('openhab')
    expect(api.createEncryptionKey).not.toHaveBeenCalled()
  })
  it('waits while the REST API restarts, but not for a refused request', async () => {
    api.getSecretsStatus.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(httpError(503))
    answers(READY)
    expect(await prepare()).toBe(READY)
    api.getSecretsStatus.mockRejectedValueOnce(httpError(401))
    await expect(prepare()).rejects.toThrow()
    api.getSecretsStatus.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(prepare()).rejects.toThrow('Failed to fetch')
  })
  it('gives up after ten minutes', async () => {
    api.getSecretsStatus.mockResolvedValue(STARTING)
    expect(await prepare()).toBe(STARTING)
  })
  it('stops when the user leaves', async () => {
    const controller = new AbortController()
    api.getSecretsStatus.mockResolvedValue(STARTING)
    const result = prepareProvider('openbao', () => {}, controller.signal)
    await vi.advanceTimersByTimeAsync(10)
    controller.abort()
    await expect(result).rejects.toThrow()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('connectOpenBao', () => {
  const EXTERNAL = {
    mode: 'external',
    url: 'https://bao.example.org:8200',
    caCertificate: '',
    namespace: '',
    roleId: 'role-1',
    wrappingToken: 'wrap-1'
  }
  const EMBEDDED_READY = status([key({ keyId: '1', recoveryKeyShown: true })])
  const EXTERNAL_READY = status([key({ keyId: '2', recoveryKeyShown: true })])
  const REFUSED = status([key({ problem: 'invalid role id' })])
  let config
  beforeEach(() => {
    config = {}
    api.getServiceConfig.mockImplementation(async () => ({ ...config }))
    api.updateServiceConfig.mockImplementation(async ({ body }) => {
      for (const [name, value] of Object.entries(body)) {
        if (value === null) delete config[name]
        else config[name] = value
      }
    })
  })
  const connect = async (target) => {
    const result = connectOpenBao(target, () => {}, new AbortController().signal)
    result.catch(() => {})
    await vi.runAllTimersAsync()
    return result
  }
  /** The add-on removes a token that it used */
  const useToken = () =>
    api.getSecretsStatus.mockImplementationOnce(async () => {
      delete config.wrappingToken
      return EXTERNAL_READY
    })

  it('saves the external server and leaves out empty settings', async () => {
    config = { port: 8210, caCertificate: 'old' }
    answers(EMBEDDED_READY, STARTING)
    useToken()
    expect(await connect(EXTERNAL)).toBe(EXTERNAL_READY)
    expect(config).toEqual({ port: 8210, mode: 'external', url: EXTERNAL.url, roleId: 'role-1' })
  })
  it('does not trust the state right after the change', async () => {
    answers(EMBEDDED_READY)
    const result = connectOpenBao(EXTERNAL, () => {}, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(2000)
    expect(api.getSecretsStatus).toHaveBeenCalledTimes(1)
    useToken()
    await vi.runAllTimersAsync()
    expect(await result).toBe(EXTERNAL_READY)
  })
  it('does not install the add-on again while it restarts', async () => {
    answers(EMBEDDED_READY, NONE, STARTING)
    useToken()
    await connect(EXTERNAL)
    expect(api.installAddonById).not.toHaveBeenCalled()
  })
  it('installs a missing add-on after it saved the settings', async () => {
    api.installAddonById.mockImplementation(async () => expect(config.mode).toBe('external'))
    answers(NONE, NONE)
    useToken()
    await connect(EXTERNAL)
    expect(api.installAddonById).toHaveBeenCalledTimes(1)
  })
  it('returns to the earlier server if the new one does not work', async () => {
    config = { mode: 'external', url: 'https://old', roleId: 'old', namespace: 'ns' }
    answers(EXTERNAL_READY, STARTING, REFUSED)
    await expect(connect(EXTERNAL)).rejects.toThrow('invalid role id. openHAB uses the earlier settings again.')
    expect(config).toEqual({ mode: 'external', url: 'https://old', roleId: 'old', namespace: 'ns' })
  })
  it('keeps the new settings, but not the used token, if nothing worked before', async () => {
    answers(REFUSED, REFUSED)
    const result = connect(EXTERNAL)
    await expect(result).rejects.toThrow(/^invalid role id\.$/)
    expect(config).toEqual({ mode: 'external', url: EXTERNAL.url, roleId: 'role-1' })
  })
  it('reports a refused token although the earlier login still works', async () => {
    config = { mode: 'external', url: EXTERNAL.url, roleId: 'role-1' }
    answers(EXTERNAL_READY, EXTERNAL_READY)
    await expect(connect(EXTERNAL)).rejects.toThrow('did not accept the wrapping token')
    expect(config.wrappingToken).toBeUndefined()
  })
  it('leaves the login to root when only root can store it', async () => {
    const COMMANDS = status([key({ setupCommand: 'sudo x' })])
    answers(EMBEDDED_READY, COMMANDS)
    expect(await connect({ ...EXTERNAL, wrappingToken: '' })).toBe(COMMANDS)
    expect(config.mode).toBe('external')
  })
  it('returns to the embedded server, and changes nothing if it is in use', async () => {
    answers(EMBEDDED_READY, EMBEDDED_READY)
    await connect({ mode: 'embedded' })
    expect(api.updateServiceConfig).not.toHaveBeenCalled()
    config = { mode: 'external', url: 'https://old', roleId: 'old' }
    answers(EXTERNAL_READY, EMBEDDED_READY)
    await connect({ mode: 'embedded' })
    expect(config).toEqual({ mode: 'embedded', url: 'https://old', roleId: 'old' })
  })
})

describe('SecretsSetup', () => {
  const Button = {
    props: ['text', 'disabled'],
    emits: ['click'],
    template: '<button :disabled="disabled" @click="$emit(\'click\')">{{ text }}</button>'
  }
  const Item = {
    props: ['title', 'value'],
    emits: ['change'],
    template: '<label :data-value="value" @click="$emit(\'change\')">{{ title }}</label>'
  }
  const Input = {
    props: ['label', 'value'],
    emits: ['update:value'],
    template: '<input :aria-label="label" :value="value" @input="$emit(\'update:value\', $event.target.value)">'
  }
  const slot = { template: '<div><slot /></div>' }
  const show = async () => {
    const stubs = { 'f7-button': Button, 'f7-list-item': Item, 'f7-list-input': Input, 'f7-preloader': true }
    for (const name of ['popup', 'page', 'navbar', 'nav-right', 'link', 'block', 'block-title', 'block-footer', 'list'])
      stubs[`f7-${name}`] = slot
    const wrapper = mount(SecretsSetup, { global: { stubs, plugins: [createI18n({ legacy: false, locale: 'en' })] } })
    await flushPromises()
    return wrapper
  }
  const press = (wrapper, text) =>
    wrapper
      .findAll('button')
      .find((b) => b.text() === text)
      .trigger('click')
  const field = (wrapper, label) => wrapper.find(`input[aria-label="${label}"]`)
  const showServer = async () => {
    const wrapper = await show()
    await press(wrapper, 'Next')
    await wrapper.find('[data-value="external"]').trigger('click')
    await press(wrapper, 'Next')
    return wrapper
  }
  beforeEach(() => api.getServiceConfig.mockResolvedValue({}))

  it('asks first where OpenBao runs', async () => {
    answers(READY)
    const wrapper = await show()
    await press(wrapper, 'Next')
    expect(wrapper.findAll('label').map((l) => l.text())).toEqual(['On this openHAB host', 'On my own server'])
    expect(wrapper.text()).not.toContain('do not move')
  })
  it('warns before openHAB leaves a server with secrets', async () => {
    answers(READY)
    expect((await showServer()).text()).toContain('Your secrets do not move')
    answers(NONE)
    expect((await showServer()).text()).not.toContain('Your secrets do not move')
  })
  it('does not connect without a token, and says why', async () => {
    answers(NONE)
    const wrapper = await showServer()
    await field(wrapper, 'Address').setValue('https://bao')
    await field(wrapper, 'Role ID').setValue('role-1')
    await press(wrapper, 'Connect')
    expect(wrapper.text()).toContain('Enter the wrapping token')
    expect(api.updateServiceConfig).not.toHaveBeenCalled()
  })
  it('asks for no token over a connection that others can read', async () => {
    answers({ ...NONE, privateConnection: false })
    const wrapper = await showServer()
    expect(field(wrapper, 'Wrapping token').exists()).toBe(false)
    expect(wrapper.text()).toContain('Open openHAB with HTTPS')
    expect(
      wrapper
        .findAll('button')
        .find((b) => b.text() === 'Connect')
        .attributes('disabled')
    ).toBeDefined()
  })
  it('asks for no token when only root can store the login', async () => {
    answers({ ...NONE, platformBackend: 'systemd-creds', privateConnection: false })
    const wrapper = await showServer()
    expect(field(wrapper, 'Wrapping token').exists()).toBe(false)
    expect(wrapper.text()).toContain('Only an administrator of this host')
    expect(
      wrapper
        .findAll('button')
        .find((b) => b.text() === 'Connect')
        .attributes('disabled')
    ).toBeUndefined()
  })
})

describe('saveRecoveryKey', () => {
  it('shows the key after the password', async () => {
    expect(await saveRecoveryKey('openbao', UNSAVED, t)).toBe(true)
    expect(api.takeEncryptionRecoveryKey).toHaveBeenCalledWith({ provider: 'openbao', encryptionKeyRequestDto: { password: 'pw' } })
    expect(showRecoveryKeyDialog).toHaveBeenCalledWith('test-recovery-key', expect.any(Function), t)
  })
  it('takes no key and asks for no password over a connection that others can read', async () => {
    expect(await saveRecoveryKey('openbao', { ...UNSAVED, privateConnection: false }, t)).toBe(false)
    vi.stubGlobal('isSecureContext', false)
    expect(await saveRecoveryKey('openbao', UNSAVED, t)).toBe(false)
    expect(showHttpsNeededDialog).toHaveBeenCalledWith('https://localhost:8443/settings/secrets/', t)
    expect(showKeyActionDialog).not.toHaveBeenCalled()
    expect(api.takeEncryptionRecoveryKey).not.toHaveBeenCalled()
  })
  it('takes no key if the user cancels, and reports a wrong password', async () => {
    showKeyActionDialog.mockResolvedValueOnce(null)
    expect(await saveRecoveryKey('openbao', UNSAVED, t)).toBe(false)
    expect(showKeyActionDialog.mock.calls[0][0].title).toBe('Get your recovery key')
    expect(api.takeEncryptionRecoveryKey).not.toHaveBeenCalled()
    api.takeEncryptionRecoveryKey.mockRejectedValue(httpError(403))
    expect(await saveRecoveryKey('openbao', UNSAVED, t)).toBe(false)
    expect(showErrorDialog).toHaveBeenCalled()
  })
})

describe('SecretsSetupFirstUse', () => {
  const Button = { props: ['text'], emits: ['click'], template: '<button @click="$emit(\'click\')">{{ text }}</button>' }
  const slot = { template: '<div><slot /></div>' }
  const show = async (active = true) => {
    const wrapper = mount(SecretsSetupFirstUse, {
      props: { active, t },
      global: { stubs: { 'f7-button': Button, 'f7-block': slot, 'f7-block-footer': slot, 'f7-preloader': true } }
    })
    await flushPromises()
    return wrapper
  }
  const button = (wrapper, text) => wrapper.findAll('button').find((b) => b.text() === text)

  it('changes nothing until the user chooses the setup', async () => {
    answers(NONE)
    const wrapper = await show()
    await vi.runAllTimersAsync()
    await button(wrapper, 'Set Up Later').trigger('click')
    expect(wrapper.emitted('skip')).toHaveLength(1)
    expect(wrapper.text()).toContain('Settings → Secrets')
    expect(api.getSecretsStatus).toHaveBeenCalledTimes(1)
    expect(api.installAddonById).not.toHaveBeenCalled()
    expect(api.updateServiceConfig).not.toHaveBeenCalled()
  })
  it('turns on the built-in encryption and shows the recovery key, also without hardware', async () => {
    const current = (values, more) =>
      status([LOCAL_KEY(values)], { platformBackend: undefined, defaultEncryptionProvider: 'openhab', ...more })
    answers(current(), current(), current({ keyId: '1' }), current({ keyId: '1', recoveryKeyShown: true }))
    const wrapper = await show()
    expect(button(wrapper, 'Use OpenBao Instead')).toBeUndefined()
    await button(wrapper, 'Encrypt My Passwords').trigger('click')
    await vi.runAllTimersAsync()
    expect(api.createEncryptionKey).toHaveBeenCalledExactlyOnceWith({ provider: 'openhab' })
    expect(api.installAddonById).not.toHaveBeenCalled()
    expect(api.updateServiceConfig.mock.calls[0][0].body).toMatchObject({ defaultEncryptionProvider: 'openhab', passwordEncryption: 'on' })
    expect(showRecoveryKeyDialog).toHaveBeenCalledTimes(1)
    await button(wrapper, 'Next').trigger('click')
    expect(wrapper.emitted('next')).toHaveLength(1)
  })
  it.each([
    [{ type: 'tpm', state: 'ready' }, 'TPM, a security chip in this host: Ready'],
    [{ type: 'tpm', state: 'needs-setup' }, 'TPM, a security chip in this host: Found, needs setup'],
    [{ type: 'tpm', state: 'not-found', missing: 'container' }, 'TPM, a security chip in this host: Not usable in a container'],
    [{ type: 'secure-enclave', state: 'ready' }, 'Secure Enclave, the security chip of this Mac: Ready'],
    [{ type: 'usb-token', state: 'needs-setup', name: 'ACS Reader' }, 'such as a YubiKey (ACS Reader): Found, needs setup'],
    [{ type: 'usb-token', state: 'not-found' }, 'such as a YubiKey: Not found']
  ])('says after the setup that hardware can protect the key later: %o', async (device, text) => {
    const done = LOCAL_KEY({ keyId: '1', recoveryKeyShown: true, protection: 'generated' })
    answers(status([done], { hardware: [device], defaultEncryptionProvider: 'openhab', passwordEncryption: true }))
    const wrapper = await show()
    expect(wrapper.text().replace(/\s+/g, ' ')).toContain(text)
    expect(wrapper.text()).toContain('Settings → Secrets → Hardware')
  })
  it('does not offer hardware to a user who chose the protection or OpenBao', async () => {
    const chosen = (provider, protection) =>
      status(
        [LOCAL_KEY({ protection }), key({ keyId: '1', recoveryKeyShown: true })].map((k) => ({ ...k, keyId: '1', recoveryKeyShown: true })),
        {
          defaultEncryptionProvider: provider,
          passwordEncryption: true
        }
      )
    for (const current of [chosen('openhab', 'cng'), chosen('openhab', 'file'), chosen('openbao', 'generated')]) {
      answers(current, current)
      const wrapper = await show()
      expect(wrapper.text()).toContain('openHAB encrypts the passwords')
      expect(wrapper.text()).not.toContain('Hardware')
      api.getSecretsStatus.mockReset()
    }
  })
  it('sets up OpenBao instead and shows the recovery key', async () => {
    const both = (current) => ({
      ...current,
      defaultEncryptionProvider: 'openhab',
      encryptionKeys: [LOCAL_KEY(), ...current.encryptionKeys]
    })
    answers(both(NONE), both(NONE), both(STARTING), both(UNSAVED), both(READY))
    const wrapper = await show()
    await button(wrapper, 'Use OpenBao Instead').trigger('click')
    await vi.runAllTimersAsync()
    expect(api.createEncryptionKey).not.toHaveBeenCalled()
    expect(showRecoveryKeyDialog).toHaveBeenCalledTimes(1)
    expect(api.updateServiceConfig.mock.calls[0][0].body).toMatchObject({ defaultEncryptionProvider: 'openbao', passwordEncryption: 'on' })
    expect(button(wrapper, 'Next')).toBeDefined()
  })
  it('asks also when OpenBao runs already without a choice', async () => {
    answers(status([LOCAL_KEY(), key({ keyId: '2' })], { defaultEncryptionProvider: 'openhab' }))
    const wrapper = await show()
    expect(button(wrapper, 'Encrypt My Passwords')).toBeDefined()
    expect(button(wrapper, 'Next')).toBeUndefined()
  })
  it('does not change an earlier choice', async () => {
    for (const provider of ['openhab', 'openbao']) {
      const current = status([key({ provider, keyId: '1', recoveryKeyShown: true })], { defaultEncryptionProvider: provider })
      answers(current, current)
      const wrapper = await show()
      expect(wrapper.text()).toContain('openHAB encrypts the passwords')
      expect(button(wrapper, 'Encrypt My Passwords')).toBeUndefined()
      expect(button(wrapper, 'Next')).toBeDefined()
      api.getSecretsStatus.mockReset()
    }
  })
  it('reminds the user of a recovery key that is not saved', async () => {
    const chosen = { ...UNSAVED, defaultEncryptionProvider: 'openbao' }
    answers(chosen, chosen, chosen)
    showKeyActionDialog.mockResolvedValue(null)
    const wrapper = await show()
    expect(showKeyActionDialog).not.toHaveBeenCalled()
    await button(wrapper, 'Save the Recovery Key').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Your recovery key is not saved yet')
    expect(button(wrapper, 'Next')).toBeDefined()
  })
  it('shows why OpenBao does not work, tries again, and offers the built-in encryption', async () => {
    const broken = status([key({ problem: 'port 8210 is in use' })], { defaultEncryptionProvider: 'openbao' })
    answers(broken, broken, READY)
    const wrapper = await show()
    expect(wrapper.text()).toContain('port 8210 is in use')
    expect(button(wrapper, 'Encrypt My Passwords')).toBeDefined()
    await button(wrapper, 'Try Again').trigger('click')
    await vi.runAllTimersAsync()
    expect(wrapper.text()).toContain('openHAB encrypts the passwords')
  })
  it('offers the built-in encryption when an administrator must set up OpenBao', async () => {
    const waiting = status([key({ setupCommand: 'sudo x' })], { defaultEncryptionProvider: 'openbao' })
    answers(waiting, waiting)
    const wrapper = await show()
    expect(wrapper.text()).toContain('Settings → Secrets')
    expect(button(wrapper, 'Encrypt My Passwords')).toBeDefined()
    expect(button(wrapper, 'Use OpenBao Instead')).toBeUndefined()
  })
  it('opens no dialog after the user went to another step', async () => {
    answers(STARTING, STARTING, UNSAVED)
    const wrapper = await show()
    await button(wrapper, 'Use OpenBao Instead').trigger('click')
    await button(wrapper, 'Set Up Later')?.trigger('click')
    await wrapper.setProps({ active: false })
    await vi.runAllTimersAsync()
    expect(showKeyActionDialog).not.toHaveBeenCalled()
  })
  it('opens no dialog after the user skips', async () => {
    answers(STARTING)
    const wrapper = await show()
    await button(wrapper, 'Set Up Later').trigger('click')
    await wrapper.setProps({ active: false })
    await vi.runAllTimersAsync()
    expect(showKeyActionDialog).not.toHaveBeenCalled()
    expect(showRecoveryKeyDialog).not.toHaveBeenCalled()
  })
})
