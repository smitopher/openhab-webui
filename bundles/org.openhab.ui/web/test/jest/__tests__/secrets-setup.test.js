import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '@/api'
import en from '@/assets/i18n/setup-wizard/en.json'
import SecretsSetupFirstUse from '@/components/secrets/secrets-setup-first-use.vue'
import { ApiError } from '@/js/hey-api'
import { selectEncryptionProvider } from '@/js/secrets'
import { showErrorDialog, showHttpsNeededDialog, showKeyActionDialog, showRecoveryKeyDialog } from '@/js/secrets-dialogs'
import { chooseEncryptionProvider, getSetupStage, prepareProvider, saveRecoveryKey } from '@/js/secrets-setup'

vi.mock('@/api', () => ({
  getSecretsStatus: vi.fn(),
  installAddonById: vi.fn(),
  createEncryptionKey: vi.fn(),
  takeEncryptionRecoveryKey: vi.fn(),
  getServiceConfig: vi.fn(),
  updateServiceConfig: vi.fn()
}))
vi.mock('@/js/dialog-promises', () => ({ showAlertDialog: vi.fn(), showToast: vi.fn() }))
vi.mock('@/js/secrets-dialogs', () => ({
  showErrorDialog: vi.fn(),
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
  encryptionKeys,
  privateConnection: true,
  httpsPort: 8443,
  ...values
})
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
})

it('encrypts only with the default provider while it is installed', () => {
  const local = key({ provider: 'local', keyId: '1', recoveryKeyShown: true })
  const both = (values) => status([local, key(values)], { defaultEncryptionProvider: 'openbao' })
  expect(selectEncryptionProvider(both({ keyId: '2' }))).toMatchObject({ provider: 'openbao', ready: true })
  expect(selectEncryptionProvider(both({ problem: 'port in use' }))).toBeNull()
  expect(selectEncryptionProvider(status([local], { defaultEncryptionProvider: 'openbao' }))).toMatchObject({ provider: 'local' })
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
    const local = (values) => status([key({ provider: 'local', writable: true, ...values })])
    answers(local(), local({ keyId: '1' }))
    await prepare('local')
    expect(api.createEncryptionKey).toHaveBeenCalledExactlyOnceWith({ provider: 'local' })
    api.createEncryptionKey.mockClear()
    answers(local({ keyId: '1' }))
    await prepare('local')
    answers(local({ problem: 'no TPM' }))
    await prepare('local')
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

it('records the choice and keeps the other settings', async () => {
  await chooseEncryptionProvider('openbao')
  expect(api.updateServiceConfig).toHaveBeenCalledExactlyOnceWith({
    serviceId: 'org.openhab.secrets',
    body: { defaultProvider: 'openbao', defaultEncryptionProvider: 'openbao' }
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
  it('sets up OpenBao and shows the recovery key', async () => {
    answers(NONE, NONE, STARTING, UNSAVED, READY)
    const wrapper = await show()
    await button(wrapper, 'Set Up OpenBao').trigger('click')
    await vi.runAllTimersAsync()
    expect(showRecoveryKeyDialog).toHaveBeenCalledTimes(1)
    expect(api.updateServiceConfig).toHaveBeenCalledTimes(1)
    await button(wrapper, 'Next').trigger('click')
    expect(wrapper.emitted('next')).toHaveLength(1)
  })
  it('asks also when OpenBao runs already, and records the choice', async () => {
    for (const current of [STARTING, UNSAVED, READY, status([key({ problem: 'port in use' })])]) {
      vi.clearAllMocks()
      answers(current, READY)
      const wrapper = await show()
      expect(button(wrapper, 'Set Up Later')).toBeDefined()
      expect(button(wrapper, 'Next')).toBeUndefined()
      await button(wrapper, 'Set Up OpenBao').trigger('click')
      await vi.runAllTimersAsync()
      expect(api.updateServiceConfig).toHaveBeenCalledTimes(1)
      expect(wrapper.text()).toContain('OpenBao is ready')
      expect(button(wrapper, 'Next')).toBeDefined()
    }
  })
  it('does not change the choice of another add-on', async () => {
    const local = key({ provider: 'local', keyId: '1', recoveryKeyShown: true })
    answers(status([local, key({ keyId: '2' })], { defaultEncryptionProvider: 'local' }))
    const wrapper = await show()
    expect(wrapper.text()).toContain('already encrypts your passwords')
    expect(button(wrapper, 'Set Up OpenBao')).toBeUndefined()
    expect(button(wrapper, 'Next')).toBeDefined()
  })
  it('reminds the user of a recovery key that is not saved', async () => {
    const chosen = { ...UNSAVED, defaultEncryptionProvider: 'openbao' }
    answers(chosen, chosen)
    showKeyActionDialog.mockResolvedValue(null)
    const wrapper = await show()
    expect(showKeyActionDialog).not.toHaveBeenCalled()
    await button(wrapper, 'Save the Recovery Key').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Your recovery key is not saved yet')
    expect(button(wrapper, 'Next')).toBeDefined()
  })
  it('shows why OpenBao does not work and tries again', async () => {
    answers(status([key({ problem: 'port 8210 is in use' })], { defaultEncryptionProvider: 'openbao' }), READY)
    const wrapper = await show()
    expect(wrapper.text()).toContain('port 8210 is in use')
    await button(wrapper, 'Try Again').trigger('click')
    await vi.runAllTimersAsync()
    expect(wrapper.text()).toContain('OpenBao is ready')
  })
  it('sends the user to the Secrets page when this host needs more', async () => {
    for (const current of [status([], { platformBackend: undefined }), status([key({ setupCommand: 'sudo x' })])]) {
      answers(current)
      const wrapper = await show()
      expect(wrapper.text()).toContain('Settings → Secrets')
      expect(button(wrapper, 'Set Up OpenBao')).toBeUndefined()
      expect(wrapper.text()).not.toContain('INSECURE')
    }
  })
  it('opens no dialog after the user went to another step', async () => {
    answers(STARTING, STARTING, UNSAVED)
    const wrapper = await show()
    await button(wrapper, 'Set Up Later').trigger('click')
    await wrapper.setProps({ active: false })
    await vi.runAllTimersAsync()
    expect(showKeyActionDialog).not.toHaveBeenCalled()
    expect(showRecoveryKeyDialog).not.toHaveBeenCalled()
  })
})
