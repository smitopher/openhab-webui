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
export const OPENBAO_SERVICE = 'org.openhab.secrets.openbao'
const POLL_INTERVAL = 1000
/** The first start of OpenBao downloads the program, which takes minutes on a slow connection. */
const SETUP_TIMEOUT = 10 * 60 * 1000
/** An installation can restart the REST API, so that it does not answer for a while. */
const OUTAGE_TIMEOUT = 60 * 1000
/** After a start, openHAB loads the add-ons of its `addons` folder late, on a fast PC after 45 seconds. The store does not know them. */
const ADDONS_FOLDER_TIMEOUT = 3 * 60 * 1000

/** openHAB applies new settings after it answered, so the state right after a change can still be the old one. */
const SETTINGS_DELAY = 3 * 1000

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
  // with a problem, the commands are the way to solve it, and the wizard shows both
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
 * The address of a page over HTTPS, or `null` if the server has no port for it.
 */
export function getHttpsUrl(status: api.SecretsStatusDto, path = '/settings/secrets/'): string | null {
  return status.httpsPort ? `https://${window.location.hostname}:${status.httpsPort}${path}` : null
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
 * @param isInstalled whether the add-on is known to be installed, so that its absence is only a restart
 * @returns the last state. Its stage is `starting` or `missing` if the add-on is still not ready after ten minutes.
 */
export async function prepareProvider(
  provider: string,
  onStatus: (status: api.SecretsStatusDto) => void,
  signal: AbortSignal,
  isInstalled = false
): Promise<api.SecretsStatusDto> {
  const deadline = Date.now() + SETUP_TIMEOUT
  let failingSince: number | null = null
  let installed = isInstalled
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

/** Where OpenBao runs: on the openHAB host, or on a server that the user manages. */
export type OpenBaoMode = 'embedded' | 'external'

export interface ExternalServer {
  url: string
  caCertificate: string
  namespace: string
  roleId: string
  /** Empty to keep the login that openHAB has */
  wrappingToken: string
}

export type OpenBaoTarget = { mode: 'embedded' } | ({ mode: 'external' } & ExternalServer)

/** The settings of the add-on that the wizard changes. Without a mode, the add-on runs its embedded server. */
export interface OpenBaoSettings extends ExternalServer {
  mode: OpenBaoMode
}

export async function getOpenBaoSettings(): Promise<OpenBaoSettings> {
  const config = (await api.getServiceConfig({ serviceId: OPENBAO_SERVICE })) ?? {}
  const text = (name: string) => (typeof config[name] === 'string' ? config[name] : '')
  return {
    mode: config.mode === 'external' ? 'external' : 'embedded',
    url: text('url'),
    caCertificate: text('caCertificate'),
    namespace: text('namespace'),
    roleId: text('roleId'),
    wrappingToken: text('wrappingToken')
  }
}

// the server keeps a setting that is not in the request, and removes one that is null
async function saveOpenBaoSettings(settings: OpenBaoTarget): Promise<void> {
  const body = Object.fromEntries(Object.entries(settings as Record<string, string>).map(([name, value]) => [name, value.trim() || null]))
  await api.updateServiceConfig({ serviceId: OPENBAO_SERVICE, body })
}

/** Whether two addresses name the same server */
export function isSameServer(a: string, b: string): boolean {
  const normalize = (url: string) => url.trim().replace(/\/$/, '').toLowerCase()
  return normalize(a) === normalize(b)
}

/**
 * Whether the target is another OpenBao server than the one that openHAB uses now. Secrets do not move between servers.
 */
export function isOtherServer(current: OpenBaoSettings, target: OpenBaoTarget): boolean {
  if (current.mode !== target.mode) return true
  return target.mode === 'external' && !isSameServer(current.url, target.url)
}

/**
 * Changes where OpenBao runs, and waits until openHAB can use it or needs the user. If openHAB cannot use the new server but could use the
 * earlier one, it returns to the earlier settings.
 *
 * @throws Error if openHAB cannot use the server, with the reason for the user
 */
export async function connectOpenBao(
  target: OpenBaoTarget,
  onStatus: (status: api.SecretsStatusDto) => void,
  signal: AbortSignal
): Promise<api.SecretsStatusDto> {
  const before = (await api.getSecretsStatus())!
  const stage = getSetupStage(before, OPENBAO)
  const settings = await getOpenBaoSettings()
  signal.throwIfAborted()
  const isInstalled = stage !== 'missing' && stage !== 'no-hardware'
  if (target.mode === 'embedded' && settings.mode === 'embedded') return await prepareProvider(OPENBAO, onStatus, signal)

  await saveOpenBaoSettings(target)
  await sleep(SETTINGS_DELAY, signal)
  const status = await prepareProvider(OPENBAO, onStatus, signal, isInstalled)
  const problem = await getConnectionProblem(target, status)
  signal.throwIfAborted()
  if (!problem) return status

  if (stage !== 'ready' && stage !== 'recovery-key') {
    // openHAB cannot use the token again
    if (target.mode === 'external' && target.wrappingToken) await saveOpenBaoSettings({ ...target, wrappingToken: '' })
    throw new Error(problem)
  }
  await saveOpenBaoSettings({ ...settings, wrappingToken: '' })
  throw new Error(`${problem} openHAB uses the earlier settings again.`)
}

// a problem can end with a message of the server
function sentence(text: string): string {
  return text.endsWith('.') ? text : `${text}.`
}

async function getConnectionProblem(target: OpenBaoTarget, status: api.SecretsStatusDto): Promise<string | null> {
  const stage = getSetupStage(status, OPENBAO)
  const key = status.encryptionKeys.find((k) => k.provider === OPENBAO)
  if (stage === 'commands' || (stage === 'problem' && key?.setupCommand)) return null
  if (stage === 'problem') return sentence(key?.problem ?? 'openHAB cannot use OpenBao. The log viewer says why')
  if (stage !== 'ready' && stage !== 'recovery-key') return 'OpenBao is still not ready. The log viewer can say why.'
  // the add-on removes a token that worked, and otherwise continues with the login that it had
  if (target.mode === 'external' && target.wrappingToken && (await getOpenBaoSettings()).wrappingToken) {
    return 'OpenBao did not accept the wrapping token. It works only once and for a short time, so ask for a new one.'
  }
  return null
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
  /** With a target, the setup first changes where OpenBao runs */
  run: (provider: string, target?: OpenBaoTarget) => Promise<void>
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

  const run = async (provider: string, target?: OpenBaoTarget) => {
    if (running.value) return
    const { signal } = controller
    running.value = true
    error.value = null
    try {
      const last = await (target ? connectOpenBao(target, show(provider), signal) : prepareProvider(provider, show(provider), signal))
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
