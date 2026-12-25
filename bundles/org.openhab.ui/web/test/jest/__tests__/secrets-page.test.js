import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import * as api from '@/api'
import { ApiError } from '@/js/hey-api'
import { showErrorDialog, showKeyActionDialog } from '@/js/secrets-dialogs'
import SecretsPage from '@/pages/settings/secrets/secrets.vue'

vi.mock('@/api', () => ({
  getSecretsStatus: vi.fn(),
  createEncryptionKey: vi.fn(),
  restoreEncryptionKey: vi.fn(),
  takeEncryptionRecoveryKey: vi.fn(),
  getServiceConfig: vi.fn(),
  updateServiceConfig: vi.fn()
}))
vi.mock('@/js/i18n', () => ({ loadLocaleMessages: vi.fn() }))
vi.mock('@/js/dialog-promises', () => ({ showAlertDialog: vi.fn(), showToast: vi.fn() }))
vi.mock('@/js/secrets-dialogs', () => ({
  showErrorDialog: vi.fn(),
  showHttpsNeededDialog: vi.fn(),
  showKeyActionDialog: vi.fn(),
  showRecoveryKeyDialog: vi.fn(),
  showSoftwareKeyDialog: vi.fn()
}))

const key = (values) => ({ provider: 'openhab', recoveryKeyShown: true, writable: true, protection: 'generated', ...values })
const show = async (keys, values) => {
  api.getSecretsStatus.mockResolvedValue({
    secretProviders: [],
    encryptionProviders: keys.map((k) => k.provider),
    defaultEncryptionProvider: 'openhab',
    encryptionKeys: keys,
    privateConnection: true,
    ...values
  })
  const wrapper = mount(SecretsPage, {
    shallow: true,
    global: { plugins: [createI18n({ legacy: false, locale: 'en' })] }
  })
  await wrapper.vm.load()
  await flushPromises()
  return wrapper.vm
}
const httpError = (status) => new ApiError('failed', new Response('', { status }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('isSecureContext', true)
  api.getServiceConfig.mockResolvedValue({})
  showKeyActionDialog.mockResolvedValue({ password: 'pw', recoveryKey: 'test-key' })
})

it('shows the built-in encryption first', async () => {
  const page = await show([key({ provider: 'openbao' }), key()])
  expect(page.keys.map((k) => k.provider)).toEqual(['openhab', 'openbao'])
})

it('shows the state of each kind of hardware and the page for the next step', async () => {
  const hardware = [
    { type: 'tpm', state: 'ready' },
    { type: 'usb-token', state: 'needs-setup', name: 'YubiKey' }
  ]
  expect((await show([key()], { hardware })).hardware).toMatchObject([
    { title: 'TPM', state: 'Ready' },
    { title: 'USB security key: YubiKey', state: 'Found, needs setup', link: '/settings/services/org.openhab.secrets.platform' }
  ])
  expect((await show([key()])).hardware).toEqual([])
})

describe('setPolicy', () => {
  it('creates the built-in key and offers the recovery key', async () => {
    api.takeEncryptionRecoveryKey.mockResolvedValue({ recoveryKey: 'test-key' })
    const page = await show([key()])
    expect(page.policy).toBe('ask')
    await page.setPolicy(true)
    expect(api.updateServiceConfig.mock.calls[0][0].body).toEqual({ passwordEncryption: 'on' })
    expect(api.createEncryptionKey).toHaveBeenCalledExactlyOnceWith({ provider: 'openhab' })
    expect(api.takeEncryptionRecoveryKey).toHaveBeenCalledTimes(1)
  })
  it('creates no key if one exists, if it is turned off, or if another provider encrypts', async () => {
    await (await show([key({ keyId: '1' })], { passwordEncryption: false })).setPolicy(true)
    await (await show([key()], { passwordEncryption: true })).setPolicy(false)
    await (await show([key()], { passwordEncryption: false, defaultEncryptionProvider: 'openbao' })).setPolicy(true)
    expect(api.updateServiceConfig).toHaveBeenCalledTimes(3)
    expect(api.createEncryptionKey).not.toHaveBeenCalled()
  })
})

describe('restoreKey', () => {
  const replaces = () => api.restoreEncryptionKey.mock.calls.map(([{ encryptionKeyRequestDto }]) => encryptionKeyRequestDto.replace)

  it('replaces a working key only after the confirmation word', async () => {
    await (await show([])).restoreKey(key({ keyId: '1' }))
    expect(showKeyActionDialog.mock.calls[0][0].word).toBe('REPLACE')
    expect(replaces()).toEqual([true])
  })
  it('needs no word for the key that openHAB cannot open', async () => {
    await (await show([])).restoreKey(key({ problem: 'no password' }))
    expect(showKeyActionDialog).toHaveBeenCalledTimes(1)
    expect(showKeyActionDialog.mock.calls[0][0].word).toBeUndefined()
    expect(replaces()).toEqual([false])
  })
  it('asks for the word if the recovery key belongs to another key', async () => {
    const page = await show([])
    api.restoreEncryptionKey.mockRejectedValueOnce(httpError(409))
    await page.restoreKey(key({ problem: 'no password' }))
    expect(showKeyActionDialog.mock.calls[1][0].word).toBe('REPLACE')
    expect(replaces()).toEqual([false, true])

    api.restoreEncryptionKey.mockReset().mockRejectedValueOnce(httpError(409))
    showKeyActionDialog.mockResolvedValueOnce({ password: 'pw', recoveryKey: 'test-key' }).mockResolvedValueOnce(null)
    await page.restoreKey(key({ problem: 'no password' }))
    expect(replaces()).toEqual([false])
  })
  it('reports a wrong password', async () => {
    const page = await show([])
    api.restoreEncryptionKey.mockRejectedValueOnce(httpError(403))
    await page.restoreKey(key({ problem: 'no password' }))
    expect(showErrorDialog).toHaveBeenCalledTimes(1)
    expect(replaces()).toEqual([false])
  })
})
