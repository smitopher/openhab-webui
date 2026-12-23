import type * as api from '@/api'

/**
 * What the settings page of the OpenBao add-on shows. The configuration description lists the settings of both modes.
 */

type Config = Record<string, unknown>

const EMBEDDED_ONLY = ['baoPath', 'port', 'webUi']
const EXTERNAL_ONLY = ['url', 'caCertificate', 'namespace', 'roleId', 'wrappingToken']
const DEFAULT_PORT = 8210

// without a mode, the add-on runs its embedded server
function isExternal(config: Config): boolean {
  return config.mode === 'external'
}

/** The settings that have an effect in the selected mode */
export function getOpenBaoParameters<T extends Pick<api.ConfigDescriptionParameter, 'name'>>(parameters: T[], config: Config): T[] {
  const unused = isExternal(config) ? EMBEDDED_ONLY : EXTERNAL_ONLY
  return parameters.filter((parameter) => !unused.includes(parameter.name))
}

/** The settings to save. Embedded mode does not use a wrapping token, so it must not stay there where nobody sees it. */
export function withoutUnusedToken(config: Config): Config {
  return !isExternal(config) && config.wrappingToken ? { ...config, wrappingToken: null } : config
}

/** Whether the settings turn on the web UI of the embedded server */
export function hasEmbeddedWebUi(config: Config): boolean {
  return !isExternal(config) && config.webUi === true
}

function getPort(config: Config): number {
  return Number(config.port) || DEFAULT_PORT
}

/**
 * The address of the OpenBao web UI, or `null` if there is none. The embedded server listens only on its own host.
 */
export function getWebUiUrl(config: Config): string | null {
  if (!isExternal(config)) return hasEmbeddedWebUi(config) ? `https://127.0.0.1:${getPort(config)}/ui/` : null
  const url = typeof config.url === 'string' ? config.url.trim().replace(/\/$/, '') : ''
  return /^https?:\/\/[^/]/i.test(url) ? `${url}/ui/` : null
}

/**
 * The command that makes the web UI of the embedded server reachable from another computer, or `null` if the browser runs on the openHAB
 * host.
 */
export function getTunnelCommand(config: Config, hostname: string): string | null {
  if (['localhost', '127.0.0.1', '[::1]'].includes(hostname)) return null
  const port = getPort(config)
  return `ssh -L ${port}:127.0.0.1:${port} ${hostname}`
}
