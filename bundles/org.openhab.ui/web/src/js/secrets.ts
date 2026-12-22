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

/**
 * Returns the name of the hardware behind a platform backend, for the user.
 */
export function getBackendName(backend: string): string {
  return BACKENDS[backend] ?? backend
}

/**
 * Selects the provider that encrypts passwords. The default provider of the server is the only choice while it is installed, so that a
 * problem with it does not move passwords to another provider. Without a default, a provider with a usable key comes first.
 */
export function selectEncryptionProvider(status: api.SecretsStatusDto): EncryptionOffer | null {
  let keys = status.encryptionKeys ?? []
  let providers = status.encryptionProviders ?? []
  const preferred = status.defaultEncryptionProvider
  if (preferred && (providers.includes(preferred) || keys.some((key) => key.provider === preferred))) {
    keys = keys.filter((key) => key.provider === preferred)
    providers = providers.filter((provider) => provider === preferred)
  }
  const usable = keys.find((key) => providers.includes(key.provider) && !key.problem && (key.keyId || key.writable))
  if (usable) return { provider: usable.provider, ready: true, recoveryKeyShown: usable.recoveryKeyShown }
  const other = providers.find((provider) => !keys.some((key) => key.provider === provider))
  return other ? { provider: other, ready: false, recoveryKeyShown: true } : null
}

/**
 * Checks whether the user expects encryption: an add-on manages a key on this host, even if the key does not work now.
 */
export function expectsEncryption(status: api.SecretsStatusDto): boolean {
  return !!status.encryptionKeys?.length
}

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
