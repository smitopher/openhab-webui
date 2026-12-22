import { onScopeDispose, ref, type Ref } from 'vue'

import * as api from '@/api'
import copyToClipboard from '@/js/clipboard'
import { showToast } from '@/js/dialog-promises'
import { ApiError } from '@/js/hey-api'
import { getServerErrorMessage } from '@/js/secrets'
import { showErrorDialog, showHttpsNeededDialog, showKeyActionDialog, showRecoveryKeyDialog } from '@/js/secrets-dialogs'

/**
 * The setup of a secrets add-on, for the wizard on the Secrets page and for the step in the first-use wizard.
 */

export const OPENBAO = 'openbao'
export const LOCAL = 'local'

const SECRETS_SERVICE = 'org.openhab.secrets'
const PLATFORM_SERVICE = 'org.openhab.secrets.platform'
const POLL_INTERVAL = 1000
/** The first start of OpenBao downloads the program, which takes minutes on a slow connection. */
const SETUP_TIMEOUT = 10 * 60 * 1000
/** An installation can restart the REST API, so that it does not answer for a while. */
const OUTAGE_TIMEOUT = 60 * 1000
/** After a start, openHAB loads the add-ons of its `addons` folder late, on a fast PC after 45 seconds. The store does not know them. */
const ADDONS_FOLDER_TIMEOUT = 3 * 60 * 1000

/** The translation function of a component that loaded the messages of `setup-wizard` */
export type Translate = (key: string) => string

/**
 * What is left to do for an encryption provider:
 * - `no-hardware`: nothing on this host can protect a key
 * - `missing`: the add-on is not installed
 * - `starting`: the state changes soon, without help
 * - `no-key`: openHAB can create the key
 * - `commands`: an administrator of the host must create the key
 * - `problem`: the user must look at the problem
 * - `recovery-key`: it works, but nobody saved the recovery key
 * - `ready`: nothing
 */
export type SetupStage = 'no-hardware' | 'missing' | 'starting' | 'no-key' | 'commands' | 'problem' | 'recovery-key' | 'ready'

export function getSetupStage(status: api.SecretsStatusDto, provider: string): SetupStage {
  if (!status.platformBackend) return 'no-hardware'
  const key = status.encryptionKeys?.find((k) => k.provider === provider)
  // the parts of an add-on start one after another
  if (!key) return status.encryptionProviders?.includes(provider) ? 'starting' : 'missing'
  if (key.keyId) return key.recoveryKeyShown ? 'ready' : 'recovery-key'
  if (key.problem) return 'problem'
  if (key.setupCommand) return 'commands'
  if (key.starting) return 'starting'
  return key.writable ? 'no-key' : 'problem'
}

/**
 * Whether nobody on the network can read what the user types. The server knows only its own connection, and a reverse proxy on the same
 * host can hide that the browser uses plain HTTP.
 */
export function isPrivateConnection(status: api.SecretsStatusDto): boolean {
  return status.privateConnection && window.isSecureContext
}

/**
 * The address of the Secrets page over HTTPS, or `null` if the server has no port for it.
 */
export function getHttpsUrl(status: api.SecretsStatusDto): string | null {
  return status.httpsPort ? `https://${window.location.hostname}:${status.httpsPort}/settings/secrets/` : null
}

// oxlint-disable-next-line typescript/promise-function-async
function sleep(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason as Error)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, milliseconds)
    signal.addEventListener('abort', stop, { once: true })
  })
}

// a proxy or the starting server answers with these while the REST API restarts
function isOutage(err: unknown): boolean {
  return !(err instanceof ApiError) || [404, 502, 503, 504].includes(err.response.status)
}

/**
 * Installs the add-on and creates its key, as far as that is missing, and waits until the add-on works or needs the user. It never
 * replaces a key.
 *
 * @param onStatus called with each new state
 * @returns the last state. Its stage is `starting` or `missing` if the add-on is still not ready after ten minutes.
 */
export async function prepareProvider(
  provider: string,
  onStatus: (status: api.SecretsStatusDto) => void,
  signal: AbortSignal
): Promise<api.SecretsStatusDto> {
  const deadline = Date.now() + SETUP_TIMEOUT
  let failingSince: number | null = null
  let installed = false
  let notInStoreSince: number | null = null
  let created = false
  for (;;) {
    let status: api.SecretsStatusDto | null = null
    try {
      status = (await api.getSecretsStatus())!
      failingSince = null
    } catch (err) {
      failingSince ??= Date.now()
      if (!isOutage(err) || Date.now() - failingSince > OUTAGE_TIMEOUT) throw err
    }
    signal.throwIfAborted()
    if (status) {
      onStatus(status)
      const stage = getSetupStage(status, provider)
      if (stage === 'missing') {
        if (!installed) {
          try {
            await api.installAddonById({ addonId: `secrets-${provider}` })
          } catch (err) {
            if (!(err instanceof ApiError) || err.response.status !== 404) throw err
            notInStoreSince = Date.now()
          }
        }
        installed = true
        if (notInStoreSince !== null && Date.now() - notInStoreSince > ADDONS_FOLDER_TIMEOUT) {
          throw new Error(`The add-on store does not have the add-on "secrets-${provider}".`)
        }
      } else if (stage === 'no-key') {
        if (!created) await api.createEncryptionKey({ provider })
        created = true
      } else if (stage !== 'starting') {
        return status
      }
      if (Date.now() > deadline) return status
    }
    await sleep(POLL_INTERVAL, signal)
  }
}

/**
 * Makes a provider the one that encrypts new passwords.
 */
export async function chooseEncryptionProvider(provider: string): Promise<void> {
  const config = await api.getServiceConfig({ serviceId: SECRETS_SERVICE })
  if (config?.defaultEncryptionProvider === provider) return
  await api.updateServiceConfig({ serviceId: SECRETS_SERVICE, body: { ...config, defaultEncryptionProvider: provider } })
}

/**
 * Turns on the backend that no hardware protects. The user must have typed the confirmation word.
 */
export async function enableSoftwareKey(): Promise<void> {
  const config = await api.getServiceConfig({ serviceId: PLATFORM_SERVICE })
  await api.updateServiceConfig({
    serviceId: PLATFORM_SERVICE,
    body: { ...config, backend: 'software', softwareConfirmation: 'INSECURE' }
  })
  // openHAB applies the setting after it answered, and the add-ons then start one after another
  for (let attempt = 0; attempt < 20; attempt++) {
    const status = (await api.getSecretsStatus())!
    if (status.platformBackend && (status.encryptionKeys.length || attempt > 5)) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error('openHAB did not start the software key. The log viewer says why.')
}

/**
 * Asks for the password, shows the recovery key and waits until the user saved it. Over a connection that others can read, it explains the
 * way over HTTPS instead.
 *
 * @returns whether the user saved the key
 */
export async function saveRecoveryKey(provider: string, status: api.SecretsStatusDto, t: Translate): Promise<boolean> {
  if (!isPrivateConnection(status)) {
    await showHttpsNeededDialog(getHttpsUrl(status), t)
    return false
  }
  const answers = await showKeyActionDialog({
    title: t('setupwizard.recoverykey.title'),
    text: t('setupwizard.recoverykey.password'),
    button: t('setupwizard.recoverykey.show'),
    labels: {
      cancel: t('setupwizard.recoverykey.later'),
      password: t('setupwizard.recoverykey.passwordLabel'),
      passwordMissing: t('setupwizard.recoverykey.passwordMissing')
    }
  })
  if (!answers) return false
  try {
    const result = await api.takeEncryptionRecoveryKey({
      provider,
      encryptionKeyRequestDto: { password: answers.password } as api.EncryptionKeyRequestDto
    })
    const recoveryKey = result!.recoveryKey
    await showRecoveryKeyDialog(
      recoveryKey,
      () => copyToClipboard(recoveryKey, { onSuccess: () => void showToast(t('setupwizard.recoverykey.copied'), 6) }),
      t
    )
    return true
  } catch (err) {
    await showErrorDialog(err, t('setupwizard.recoverykey.failed'))
    return false
  }
}

export interface SecretsSetup {
  status: Ref<api.SecretsStatusDto | null>
  stage: Ref<SetupStage | null>
  /** The setup runs */
  running: Ref<boolean>
  /** Why the setup stopped, as plain text */
  error: Ref<string | null>
  load: (provider: string) => Promise<void>
  run: (provider: string) => Promise<void>
  save: (provider: string) => Promise<void>
  cancel: () => void
}

/**
 * The state of a setup for a component. It stops when the component goes away.
 */
export function useSecretsSetup(t: Translate): SecretsSetup {
  const status = ref<api.SecretsStatusDto | null>(null)
  const stage = ref<SetupStage | null>(null)
  const running = ref(false)
  const error = ref<string | null>(null)
  let controller = new AbortController()

  const show = (provider: string) => (current: api.SecretsStatusDto) => {
    status.value = current
    stage.value = getSetupStage(current, provider)
  }

  const cancel = () => {
    controller.abort()
    controller = new AbortController()
    running.value = false
  }

  const load = async (provider: string) => {
    error.value = null
    try {
      show(provider)((await api.getSecretsStatus())!)
    } catch (err) {
      error.value = await getServerErrorMessage(err)
    }
  }

  const save = async (provider: string) => {
    const { signal } = controller
    if (!status.value) return
    await saveRecoveryKey(provider, status.value, t)
    // another browser can have saved the key, so the server knows better
    if (!signal.aborted) await load(provider)
  }

  const run = async (provider: string) => {
    if (running.value) return
    const { signal } = controller
    running.value = true
    error.value = null
    try {
      const last = await prepareProvider(provider, show(provider), signal)
      const reached = getSetupStage(last, provider)
      if (reached === 'recovery-key' || reached === 'ready') await chooseEncryptionProvider(provider)
      signal.throwIfAborted()
      running.value = false
      if (reached === 'recovery-key') await save(provider)
    } catch (err) {
      if (signal.aborted) return
      error.value = await getServerErrorMessage(err)
      running.value = false
    }
  }

  onScopeDispose(cancel)
  return { status, stage, running, error, load, run, save, cancel }
}
