import * as api from '@/api'
import { ApiError, getErrorMessage } from '@/js/hey-api'

/**
 * Helpers for the Secrets API of openHAB Core.
 *
 * A configuration never holds the value of a secret. It holds a reference: `${ENCRYPTED:provider/ciphertext}` for an encrypted value, or
 * `${SECRET:name}` for a value in a store.
 */

type Configuration = Record<string, unknown>

export interface SecretReference {
  type: 'encrypted' | 'secret'
  /** The name of a stored secret, with the provider id if the reference has one. Not set for an encrypted value. */
  name?: string
}

const REFERENCE = /^\$\{(ENCRYPTED|SECRET):([^{}]+)}$/

export function parseReference(value: unknown): SecretReference | null {
  const match = typeof value === 'string' ? REFERENCE.exec(value) : null
  if (!match) return null
  return match[1] === 'ENCRYPTED' ? { type: 'encrypted' } : { type: 'secret', name: match[2] }
}

/**
 * Checks whether a parameter holds a password that openHAB can encrypt.
 */
export function isPasswordParameter(parameter: { type?: string; context?: string; multiple?: boolean }): boolean {
  return parameter.type === 'TEXT' && parameter.context === 'password' && !parameter.multiple
}

/**
 * Checks whether a value is plaintext. A value that contains a reference is not, because its encryption would hide the reference from core.
 */
export function isPlaintext(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && !/\$\{(ENCRYPTED|SECRET):/.test(value)
}

/**
 * Checks whether a value holds a reference to a secret or an encrypted value, alone or inside a longer text.
 */
export function containsReference(value: unknown): boolean {
  return typeof value === 'string' && value !== '' && !isPlaintext(value)
}

/** The id of the encryption that is a part of openHAB. Every other provider comes from an add-on. */
export const BUILT_IN = 'openhab'

const SECRETS_SERVICE = 'org.openhab.secrets'

export interface EncryptionOffer {
  provider: string
  /** Whether openHAB can encrypt with this provider now. Without a managed key, only an attempt can tell. */
  ready: boolean
  recoveryKeyShown: boolean
}

const BACKENDS: Record<string, string> = {
  'systemd-creds': 'The TPM of this host',
  cng: 'The TPM of this host',
  'secure-enclave': 'The Secure Enclave of this Mac',
  pkcs11: 'A hardware token'
}

const PROTECTIONS: Record<string, string> = {
  generated: 'A random password in the user data of openHAB, which only openHAB can read',
  file: 'The master password in your file',
  environment: 'The master password in the environment variable OPENHAB_SECRETS_PASSWORD',
  software: 'NOT SECURE: a software key'
}

/**
 * Returns the name of the hardware behind a platform backend, for the user.
 */
export function getBackendName(backend: string): string {
  return BACKENDS[backend] ?? backend
}

/**
 * Returns the hardware that could protect the key of the built-in encryption better than the file does that openHAB makes, or nothing if the
 * user chose the protection already.
 */
export function getHardwareOffer(status: api.SecretsStatusDto): api.PlatformHardwareDto[] {
  const key = status.encryptionKeys?.find((k) => k.provider === BUILT_IN)
  return key?.protection === 'generated' ? (status.hardware ?? []) : []
}

export interface HardwareDescription {
  title: string
  state: string
  footer: string
  /** The settings page for the next step, if there is one */
  link?: string
  icon: string
  color: string
}

const HARDWARE_NAMES: Record<string, string> = { tpm: 'TPM', 'secure-enclave': 'Secure Enclave', 'usb-token': 'USB security key' }

const HARDWARE_NOT_FOUND: Record<string, string> = {
  tpm: 'Many computers have one that is turned off in the firmware settings',
  'secure-enclave': 'openHAB cannot use a Secure Enclave on this Mac',
  'usb-token': 'Plug in a key with a smart card function, such as a YubiKey'
}

const HARDWARE_MISSING: Record<string, string> = {
  service: 'openHAB must run as a system service to use it',
  'systemd-creds': 'The openHAB host has no program systemd-creds. It is a part of systemd 250 and later',
  container: 'The openHAB host has one, but openHAB cannot use it in a container',
  pcscd: 'The smart card service pcscd does not run on the openHAB host. Install it first',
  'container-pcscd': 'openHAB runs in a container that has no access to the smart card service pcscd',
  settings: 'Its settings do not work. Check the library, the key and the PIN'
}

/**
 * Describes hardware of the host and the next step of its setup, for the user.
 */
export function describeHardware(hardware: api.PlatformHardwareDto): HardwareDescription {
  const { type, name, missing } = hardware
  const title = (HARDWARE_NAMES[type] ?? type) + (name ? `: ${name}` : '')
  const reason = missing ? (HARDWARE_MISSING[missing] ?? missing) : undefined
  if (hardware.state === 'ready') {
    const footer = 'Can protect the keys of OpenBao and of the built-in encryption. Choose it there under “Protected by”.'
    return { title, state: 'Ready', footer, icon: 'checkmark_shield_fill', color: 'green' }
  }
  if (hardware.state === 'needs-setup') {
    const isToken = type === 'usb-token'
    const next = isToken
      ? 'Enter its library, key and PIN in the hardware settings'
      : 'Choose hardware as the source of the master password. The Secrets page then shows the commands for an administrator of the host'
    const link = isToken ? '/settings/services/org.openhab.secrets.platform' : '/settings/services/org.openhab.secrets'
    return {
      title,
      state: 'Found, needs setup',
      footer: reason ?? next,
      ...((!reason || missing === 'settings') && { link }),
      icon: 'exclamationmark_shield',
      color: 'orange'
    }
  }
  const state = missing ? 'Not usable here' : 'Not found'
  return { title, state, footer: reason ?? HARDWARE_NOT_FOUND[type] ?? '', icon: 'shield_slash', color: 'gray' }
}

/**
 * Returns what protects the key of an encryption provider, for the user.
 */
export function getProtectionName(protection: string): string {
  return PROTECTIONS[protection] ?? getBackendName(protection)
}

/**
 * Selects the provider that encrypts passwords. The default provider of the server is the only choice, also if it is missing or has a
 * problem, so that passwords do not move to another provider without the user. Without a default, a provider with a usable key comes first.
 */
export function selectEncryptionProvider(status: api.SecretsStatusDto): EncryptionOffer | null {
  let keys = status.encryptionKeys ?? []
  let providers = status.encryptionProviders ?? []
  const preferred = status.defaultEncryptionProvider
  if (preferred) {
    keys = keys.filter((key) => key.provider === preferred)
    providers = providers.filter((provider) => provider === preferred)
  }
  const usable = keys.find((key) => providers.includes(key.provider) && !key.problem && (key.keyId || key.writable))
  if (usable) return { provider: usable.provider, ready: true, recoveryKeyShown: usable.recoveryKeyShown }
  const other = providers.find((provider) => !keys.some((key) => key.provider === provider))
  return other ? { provider: other, ready: false, recoveryKeyShown: true } : null
}

/**
 * Whether openHAB encrypts new passwords:
 * - `on`: always, and it must not save plaintext if that fails
 * - `off`: only where the user wants it
 * - `ask`: the user did not decide yet
 */
export type EncryptionPolicy = 'on' | 'off' | 'ask'

export function getEncryptionPolicy(status: api.SecretsStatusDto): EncryptionPolicy {
  if (typeof status.passwordEncryption === 'boolean') return status.passwordEncryption ? 'on' : 'off'
  const provider = status.defaultEncryptionProvider
  if (!provider) return status.encryptionKeys?.length ? 'on' : 'off'
  const key = status.encryptionKeys?.find((k) => k.provider === provider)
  // the built-in encryption is always there, so without a key nobody used it yet
  return provider === BUILT_IN && key && !key.keyId && !key.problem && !key.setupCommand ? 'ask' : 'on'
}

/**
 * Saves whether openHAB encrypts new passwords, and optionally with which provider.
 */
export async function savePasswordEncryption(on: boolean, provider?: string): Promise<void> {
  const config = (await api.getServiceConfig({ serviceId: SECRETS_SERVICE })) ?? {}
  const body = { ...config, passwordEncryption: on ? 'on' : 'off', ...(provider && { defaultEncryptionProvider: provider }) }
  if (config.passwordEncryption === body.passwordEncryption && (!provider || config.defaultEncryptionProvider === provider)) return
  await api.updateServiceConfig({ serviceId: SECRETS_SERVICE, body })
}

/** The user stopped an action, so there is no error to show */
export class CanceledError extends Error {}

/**
 * Encrypts passwords for a Thing or channel. It returns the references and leaves the configuration as it is, so that nothing changes if
 * one of the passwords cannot be encrypted.
 *
 * @param provider the id of the encryption provider
 * @param uid the final UID of the Thing or channel. An encrypted value works only for this UID.
 * @param names the names of the parameters to encrypt
 * @param configuration the configuration with the values
 */
export async function encryptParameters(
  provider: string,
  uid: string,
  names: string[],
  configuration: Configuration
): Promise<Record<string, string>> {
  const references: Record<string, string> = {}
  for (const parameter of names) {
    const value = configuration[parameter]
    if (!isPlaintext(value)) continue
    const result = await api.encryptSecret({ provider, encryptRequestDto: { uid, parameter, value } })
    if (!parseReference(result?.reference)) throw new Error('The server did not return an encrypted value')
    references[parameter] = result!.reference
  }
  return references
}

/**
 * Removes the encrypted values from the configuration of a copy, because they work only for the original.
 *
 * @returns the names of the removed parameters
 */
export function removeEncryptedValues(configuration: Configuration | undefined): string[] {
  if (!configuration) return []
  const names = Object.keys(configuration).filter((name) => parseReference(configuration[name])?.type === 'encrypted')
  names.forEach((name) => delete configuration[name])
  return names
}

/**
 * Returns the message that the server put into the body of an error response.
 * Another server can write a part of it, so escape it before you put it into a dialog, which shows its text as HTML.
 */
export async function getServerErrorMessage(err: unknown): Promise<string> {
  if (err instanceof ApiError) {
    try {
      const body = (await err.response.clone().json()) as { error?: { message?: unknown } } | null
      const message = body?.error?.message
      if (typeof message === 'string') return message
    } catch {
      // the body is not JSON
    }
  }
  return getErrorMessage(err)
}
