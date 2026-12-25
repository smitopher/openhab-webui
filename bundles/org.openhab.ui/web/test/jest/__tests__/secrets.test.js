import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as api from '@/api'
import ConfigSheet from '@/components/config/config-sheet.vue'
import ParameterPassword from '@/components/config/controls/parameter-password.vue'
import { showAlertDialog } from '@/js/dialog-promises'
import { ApiError } from '@/js/hey-api'
import {
  describeHardware, CanceledError,
  encryptParameters,
  getEncryptionPolicy,
  getServerErrorMessage,
  isPlaintext,
  parseReference,
  removeEncryptedValues,
  savePasswordEncryption,
  selectEncryptionProvider
} from '@/js/secrets'
import { showEncryptPasswordsDialog, showErrorDialog } from '@/js/secrets-dialogs'

vi.mock('@/api', () => ({
  getSecretsStatus: vi.fn(),
  encryptSecret: vi.fn(),
  getServiceConfig: vi.fn(),
  updateServiceConfig: vi.fn()
}))
vi.mock('@/js/secrets-dialogs', async (original) => ({ ...(await original()), showEncryptPasswordsDialog: vi.fn() }))
vi.mock('@/js/dialog-promises', () => ({ showAlertDialog: vi.fn(), showToast: vi.fn() }))

const REFERENCE = '${ENCRYPTED:openhab/v1:b5cf0504:abc}'
const key = (values) => ({ provider: 'openhab', keyId: 'b5cf0504', recoveryKeyShown: true, writable: true, ...values })
const status = (encryptionProviders, encryptionKeys) => ({ secretProviders: [], encryptionProviders, encryptionKeys })

beforeEach(() => {
  vi.clearAllMocks()
  api.encryptSecret.mockResolvedValue({ reference: REFERENCE })
  api.getSecretsStatus.mockResolvedValue(status(['openhab'], [key()]))
  api.getServiceConfig.mockResolvedValue({ defaultProvider: 'openbao' })
})

describe('references', () => {
  it('are recognized only as a complete value', () => {
    expect(parseReference(REFERENCE)).toEqual({ type: 'encrypted' })
    expect(parseReference('${SECRET:openbao/home/mqtt}')).toEqual({ type: 'secret', name: 'openbao/home/mqtt' })
    for (const value of ['correct-horse', 'x${SECRET:a}', '${ENV:A}', '', null, undefined, 5]) expect(parseReference(value)).toBeNull()
  })
  it('are never plaintext, not even inside a longer value', () => {
    expect(isPlaintext('correct-horse')).toBe(true)
    expect(isPlaintext('a${b')).toBe(true)
    for (const value of [REFERENCE, 'user:${SECRET:a}', '', null, undefined]) expect(isPlaintext(value)).toBe(false)
  })
  it('are removed from a copy only if they are encrypted values', () => {
    const configuration = { password: REFERENCE, token: '${SECRET:a}', host: 'x' }
    expect(removeEncryptedValues(configuration)).toEqual(['password'])
    expect(configuration).toEqual({ token: '${SECRET:a}', host: 'x' })
    expect(removeEncryptedValues(undefined)).toEqual([])
  })
})

describe('selectEncryptionProvider', () => {
  it('prefers a provider with a usable key', () => {
    expect(selectEncryptionProvider(status(['openbao', 'openhab'], [key()]))).toMatchObject({ provider: 'openhab', ready: true })
    expect(selectEncryptionProvider(status(['openhab'], [key({ keyId: undefined })]))).toMatchObject({ provider: 'openhab', ready: true })
  })
  it('does not offer a provider that cannot encrypt', () => {
    expect(selectEncryptionProvider(status(['openhab'], [key({ problem: 'no TPM' })]))).toBeNull()
    expect(selectEncryptionProvider(status(['openhab'], [key({ keyId: undefined, writable: false })]))).toBeNull()
    expect(selectEncryptionProvider(status([], []))).toBeNull()
  })
  it('does not call a provider ready if it reports no key', () => {
    expect(selectEncryptionProvider(status(['openbao'], []))).toMatchObject({ provider: 'openbao', ready: false })
  })
})

describe('getEncryptionPolicy', () => {
  const current = (keys, values) => ({
    ...status(
      keys.map((k) => k.provider),
      keys
    ),
    defaultEncryptionProvider: 'openhab',
    ...values
  })
  const unused = key({ keyId: undefined })
  it.each([
    ['ask', current([unused])],
    ['on', current([unused], { passwordEncryption: true })],
    ['off', current([unused], { passwordEncryption: false })],
    ['off', current([key()], { passwordEncryption: false })],
    ['on', current([key()])],
    ['on', current([key({ keyId: undefined, problem: 'no password' })])],
    ['on', current([unused], { defaultEncryptionProvider: 'openbao' })],
    ['off', status([], [])]
  ])('is %s', (policy, value) => expect(getEncryptionPolicy(value)).toBe(policy))
})

describe('savePasswordEncryption', () => {
  it('records the choice and keeps the other settings', async () => {
    await savePasswordEncryption(true, 'openbao')
    expect(api.updateServiceConfig).toHaveBeenCalledExactlyOnceWith({
      serviceId: 'org.openhab.secrets',
      body: { defaultProvider: 'openbao', defaultEncryptionProvider: 'openbao', passwordEncryption: 'on' }
    })
  })
  it('does not choose a provider by itself, and saves nothing without a change', async () => {
    await savePasswordEncryption(false)
    expect(api.updateServiceConfig.mock.calls[0][0].body).toEqual({ defaultProvider: 'openbao', passwordEncryption: 'off' })
    api.getServiceConfig.mockResolvedValue({ passwordEncryption: 'off' })
    await savePasswordEncryption(false)
    expect(api.updateServiceConfig).toHaveBeenCalledTimes(1)
  })
})

describe('encryptParameters', () => {
  it('sends each password with the UID and leaves the configuration unchanged', async () => {
    const configuration = { password: 'correct-horse', token: '${SECRET:a}' }
    expect(await encryptParameters('openhab', 'a:b:c', ['password', 'token'], configuration)).toEqual({ password: REFERENCE })
    expect(api.encryptSecret).toHaveBeenCalledExactlyOnceWith({
      provider: 'openhab',
      encryptRequestDto: { uid: 'a:b:c', parameter: 'password', value: 'correct-horse' }
    })
    expect(configuration.password).toBe('correct-horse')
  })
  it('fails if the answer is not a reference', async () => {
    api.encryptSecret.mockResolvedValue({ reference: 'correct-horse' })
    await expect(encryptParameters('openhab', 'a:b:c', ['password'], { password: 'correct-horse' })).rejects.toThrow()
  })
})

it('reads the error message of the server', async () => {
  const response = new Response(JSON.stringify({ error: { message: 'The password is wrong' } }), { status: 403 })
  expect(await getServerErrorMessage(new ApiError('Forbidden', response))).toBe('The password is wrong')
  expect(await getServerErrorMessage(new ApiError('Forbidden', new Response('x', { status: 403 })))).toBe('Forbidden')
})

it('shows no error if the user canceled', async () => {
  await showErrorDialog(new CanceledError('x'), 'Not saved')
  expect(showAlertDialog).not.toHaveBeenCalled()
})

it('shows the error of a server as text and not as HTML', async () => {
  const body = JSON.stringify({ error: { message: 'HTTP status 500: <img src=x onerror=alert(1)>' } })
  await showErrorDialog(new ApiError('Error', new Response(body, { status: 503 })), 'Not saved')
  expect(showAlertDialog).toHaveBeenCalledExactlyOnceWith('HTTP status 500: &lt;img src=x onerror=alert(1)&gt;', 'Not saved')
})

describe('ConfigSheet', () => {
  const parameters = [
    { name: 'password', label: 'Password', type: 'TEXT', context: 'password' },
    { name: 'host', label: 'Host', type: 'TEXT' }
  ]
  const sheet = async (configuration, props = {}) => {
    const wrapper = mount(ConfigSheet, {
      props: { parameters, configuration, encryptable: true, ...props },
      global: { stubs: { 'config-parameter': true } }
    })
    await flushPromises()
    return wrapper
  }

  it('encrypts a new password but not an existing one', async () => {
    const changed = await sheet({ password: 'old' })
    changed.vm.updateParameter(parameters[0], 'correct-horse')
    expect(await changed.vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })

    const existing = await sheet({ password: 'old', host: 'x' })
    expect(await existing.vm.encryptPasswords('a:b:c')).toEqual({})
    existing.vm.setEncrypts('password', true)
    expect(await existing.vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })
  })
  it('respects the choice of the user', async () => {
    const wrapper = await sheet({})
    wrapper.vm.updateParameter(parameters[0], 'correct-horse')
    wrapper.vm.setEncrypts('password', false)
    expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({})
  })
  it('does not swallow an error, so that the page does not save plaintext', async () => {
    api.encryptSecret.mockRejectedValue(new Error('no key'))
    const wrapper = await sheet({})
    wrapper.vm.updateParameter(parameters[0], 'correct-horse')
    await expect(wrapper.vm.encryptPasswords('a:b:c')).rejects.toThrow('no key')
  })
  it('saves no plaintext without the consent of the user if the key does not work', async () => {
    api.getSecretsStatus.mockResolvedValue(status(['openhab'], [key({ keyId: undefined, problem: 'no token' })]))
    const wrapper = await sheet({ host: 'x' })
    expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({})
    wrapper.vm.updateParameter(parameters[0], 'correct-horse')
    expect(wrapper.vm.isEncryptionMissing('password')).toBe(true)
    await expect(wrapper.vm.encryptPasswords('a:b:c')).rejects.toThrow('cannot encrypt now')
    wrapper.vm.plaintextChoices.password = true
    expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({})
  })
  it('saves no plaintext in place of an encrypted value if no add-on runs', async () => {
    api.getSecretsStatus.mockResolvedValue(status([], []))
    const replaced = await sheet({ password: REFERENCE })
    replaced.vm.updateParameter(parameters[0], 'correct-horse')
    await expect(replaced.vm.encryptPasswords('a:b:c')).rejects.toThrow('cannot encrypt now')

    const added = await sheet({})
    added.vm.updateParameter(parameters[0], 'correct-horse')
    expect(await added.vm.encryptPasswords('a:b:c')).toEqual({})
  })
  it('encrypts in place of a reference even if the state of the key is not known', async () => {
    api.getSecretsStatus.mockResolvedValue(status(['openbao'], []))
    const wrapper = await sheet({ password: REFERENCE })
    wrapper.vm.updateParameter(parameters[0], 'correct-horse')
    expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })
  })
  describe('before the user decided', () => {
    const UNDECIDED = { ...status(['openhab'], [key({ keyId: undefined })]), defaultEncryptionProvider: 'openhab' }
    const edited = async (configuration = {}) => {
      api.getSecretsStatus.mockResolvedValue(UNDECIDED)
      const wrapper = await sheet(configuration)
      wrapper.vm.updateParameter(parameters[0], 'correct-horse')
      return wrapper
    }

    it('asks once and encrypts', async () => {
      showEncryptPasswordsDialog.mockResolvedValue(true)
      const wrapper = await edited()
      expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })
      expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })
      expect(showEncryptPasswordsDialog).toHaveBeenCalledTimes(1)
      expect(api.updateServiceConfig.mock.calls[0][0].body.passwordEncryption).toBe('on')
    })
    it('saves plaintext only after a clear no', async () => {
      showEncryptPasswordsDialog.mockResolvedValue(false)
      expect(await (await edited()).vm.encryptPasswords('a:b:c')).toEqual({})
      expect(api.updateServiceConfig.mock.calls[0][0].body.passwordEncryption).toBe('off')
    })
    it('stops the save if the user cancels or the choice cannot be saved', async () => {
      showEncryptPasswordsDialog.mockResolvedValue(null)
      const wrapper = await edited()
      await expect(wrapper.vm.encryptPasswords('a:b:c')).rejects.toThrow(CanceledError)
      expect(api.updateServiceConfig).not.toHaveBeenCalled()
      showEncryptPasswordsDialog.mockResolvedValue(true)
      api.updateServiceConfig.mockRejectedValueOnce(new Error('Connection lost'))
      await expect(wrapper.vm.encryptPasswords('a:b:c')).rejects.toThrow('Connection lost')
      expect(api.encryptSecret).not.toHaveBeenCalled()
    })
    it('does not ask without a new password, or if the user chose for this password', async () => {
      const wrapper = await edited()
      wrapper.vm.setEncrypts('password', false)
      expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({})
      expect(await (await sheet({ password: 'old' })).vm.encryptPasswords('a:b:c')).toEqual({})
      expect(await (await edited({ password: REFERENCE })).vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })
      expect(showEncryptPasswordsDialog).not.toHaveBeenCalled()
    })
  })
  it('encrypts only by choice, or in place of an encrypted value, when it is off', async () => {
    api.getSecretsStatus.mockResolvedValue({ ...status(['openhab'], [key()]), passwordEncryption: false })
    const wrapper = await sheet({})
    wrapper.vm.updateParameter(parameters[0], 'correct-horse')
    expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({})
    wrapper.vm.setEncrypts('password', true)
    expect(await wrapper.vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })
    const replaced = await sheet({ password: REFERENCE })
    replaced.vm.updateParameter(parameters[0], 'correct-horse')
    expect(await replaced.vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })
  })
  it('uses no other provider if the chosen one is missing', async () => {
    api.getSecretsStatus.mockResolvedValue({ ...status(['openhab'], [key()]), defaultEncryptionProvider: 'openbao' })
    const wrapper = await sheet({})
    wrapper.vm.updateParameter(parameters[0], 'correct-horse')
    await expect(wrapper.vm.encryptPasswords('a:b:c')).rejects.toThrow('cannot encrypt now')
    expect(api.encryptSecret).not.toHaveBeenCalled()
  })
  it('waits for the state of the encryption', async () => {
    let answer
    api.getSecretsStatus.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const wrapper = await sheet({})
    wrapper.vm.updateParameter(parameters[0], 'correct-horse')
    const references = wrapper.vm.encryptPasswords('a:b:c')
    answer(status(['openhab'], [key()]))
    expect(await references).toEqual({ password: REFERENCE })
  })
  it('asks again if the state did not load, and then fails', async () => {
    api.getSecretsStatus.mockRejectedValueOnce(new Error('Connection lost'))
    const recovered = await sheet({})
    recovered.vm.updateParameter(parameters[0], 'correct-horse')
    expect(await recovered.vm.encryptPasswords('a:b:c')).toEqual({ password: REFERENCE })

    api.getSecretsStatus.mockRejectedValue(new Error('Connection lost'))
    const failed = await sheet({ password: 'old' })
    expect(await failed.vm.encryptPasswords('a:b:c')).toEqual({})
    failed.vm.updateParameter(parameters[0], 'correct-horse')
    await expect(failed.vm.encryptPasswords('a:b:c')).rejects.toThrow('Connection lost')
  })
  it('does not offer encryption outside Things or without a provider', async () => {
    const other = await sheet({}, { encryptable: false })
    expect(api.getSecretsStatus).not.toHaveBeenCalled()
    other.vm.updateParameter(parameters[0], 'correct-horse')
    expect(await other.vm.encryptPasswords('a:b:c')).toEqual({})

    api.getSecretsStatus.mockRejectedValue(new ApiError('Not Found', new Response('', { status: 404 })))
    const old = await sheet({})
    old.vm.updateParameter(parameters[0], 'correct-horse')
    expect(await old.vm.encryptPasswords('a:b:c')).toEqual({})
  })
})

describe('ParameterPassword', () => {
  const passwordEncryption = {
    isAvailable: () => true,
    isSaved: (name) => name === 'saved',
    isMissing: (name) => name === 'missing',
    encrypts: () => true,
    setEncrypts: vi.fn(),
    savesPlaintext: () => false,
    setSavesPlaintext: vi.fn()
  }
  const field = (value, props = {}) =>
    mount(ParameterPassword, {
      props: { value, configDescription: { name: 'password', label: 'Password', context: 'password' }, ...props },
      global: { provide: { passwordEncryption }, stubs: { ParameterText: true } }
    })

  it('does not show a reference as a password', () => {
    const wrapper = field(REFERENCE)
    expect(wrapper.text()).toContain('Encrypted')
    expect(wrapper.html()).not.toContain('b5cf0504')
    expect(field('${SECRET:home/mqtt}').text()).toContain('home/mqtt')
  })
  it('replaces a reference and can go back', async () => {
    const wrapper = field(REFERENCE)
    wrapper.vm.replace()
    await wrapper.setProps({ value: '' })
    wrapper.vm.keepPrevious()
    expect(wrapper.emitted('input')).toEqual([[''], [REFERENCE]])
  })
  it('warns that backups contain a password that was already saved', () => {
    const configDescription = { name: 'saved', label: 'Password', context: 'password' }
    expect(field('correct-horse', { configDescription }).text()).toContain('Older backups')
    expect(field('correct-horse').text()).not.toContain('Older backups')
  })
  it('asks before it saves a password that openHAB cannot encrypt now', () => {
    const configDescription = { name: 'missing', label: 'Password', context: 'password' }
    expect(field('correct-horse', { configDescription }).text()).toContain('Save without encryption')
    expect(field('correct-horse').text()).not.toContain('Save without encryption')
  })
  it('does not offer changes of a read-only Thing', () => {
    expect(field(REFERENCE, { readOnly: true }).text()).not.toContain('Replace')
    expect(field('correct-horse', { readOnly: true }).text()).not.toContain('Encrypt when I save')
    expect(field('correct-horse').text()).toContain('Encrypt when I save')
  })
})

describe('describeHardware', () => {
  it.each([
    ['ready', undefined, 'Ready', 'under “Protected by”', undefined],
    ['needs-setup', undefined, 'Found, needs setup', 'commands', '/settings/services/org.openhab.secrets'],
    ['needs-setup', 'service', 'Found, needs setup', 'system service', undefined],
    ['needs-setup', 'systemd-creds', 'Found, needs setup', 'systemd 250', undefined],
    ['not-found', 'container', 'Not usable here', 'in a container', undefined],
    ['not-found', undefined, 'Not found', 'firmware settings', undefined]
  ])('describes a TPM that is %s with %s', (state, missing, title, footer, link) => {
    const result = describeHardware({ type: 'tpm', state, missing })
    expect(result).toMatchObject({ title: 'TPM', state: title })
    expect(result.footer).toContain(footer)
    expect(result.link).toBe(link)
  })
  it.each([
    [undefined, 'library, key and PIN', true],
    ['settings', 'do not work', true],
    ['pcscd', 'Install it first', false],
    ['container-pcscd', 'no access', false]
  ])('leads to the settings of a USB key when they are the next step, with %s', (missing, footer, linked) => {
    const result = describeHardware({ type: 'usb-token', state: 'needs-setup', name: 'YubiKey', missing })
    expect(result.title).toBe('USB security key: YubiKey')
    expect(result.footer).toContain(footer)
    expect(!!result.link).toBe(linked)
  })
})
