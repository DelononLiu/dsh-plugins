/**
 * Transport selection for one device.
 *
 * `auto` is decided **before** connecting, not by retrying after a failure: the
 * endpoint facts say everything needed (ProxyJump, ProxyCommand, encrypted
 * identities, known-host policy), so the answer is deterministic and the same
 * configuration always takes the same path. An `auto` decision that lands on
 * the system client logs why, once per device.
 *
 * @module dsh-remote-dev/transport
 */
import { resolveEndpoint } from './endpoint.js'
import { createSsh2Transport } from './ssh2.js'
import { createSystemTransport } from './system.js'

/** Accepted per-device transport modes. */
export const TRANSPORTS = Object.freeze(['auto', 'ssh2', 'system'])

/**
 * @typedef {{kind: 'ssh2'|'system', exec: Function, openShell: Function,
 *   openTerminal?: Function, terminalArgv?: Function, close?: Function}} Transport
 */

/**
 * Create a transport resolver that caches one transport per device id.
 *
 * @param {{
 *   runner: {runDevice: Function, runArgv?: Function, availability?: Function},
 *   logger?: object,
 *   env?: NodeJS.ProcessEnv,
 *   spawn?: Function,
 *   loadSsh2?: () => Promise<object>,
 *   resolveEndpointImpl?: Function,
 * }} options
 * @returns {(device: object) => Promise<Transport>}
 */
export function createTransportResolver(options) {
  const logger = options.logger
  const env = options.env ?? process.env
  /** @type {Map<string, {fingerprint: string, transport: Transport}>} */
  const live = new Map()
  const endpointCache = new Map()
  /** @type {Promise<string|null>|undefined} */
  let ssh2Probe

  const log = (level, text) => {
    try {
      logger?.[level]?.('dsh-remote-dev: ' + text)
    } catch {
      // logging only
    }
  }

  const resolveEndpointImpl = options.resolveEndpointImpl ?? resolveEndpoint

  const probeSsh2 = () => {
    if (ssh2Probe !== undefined) return ssh2Probe
    ssh2Probe = (async () => {
      try {
        if (options.loadSsh2 !== undefined) await options.loadSsh2()
        else await import('ssh2')
        return null
      } catch (error) {
        return 'ssh2 is not available (' + messageOf(error) + ')'
      }
    })()
    return ssh2Probe
  }

  const createSystem = (device) => createSystemTransport({
    device,
    runner: options.runner,
    spawn: options.spawn,
    logger,
  })

  /**
   * @param {object} device
   * @returns {Promise<Transport>}
   */
  const transportFor = async (device) => {
    const fingerprint = JSON.stringify([device?.protocol, device?.ssh ?? null, device?.wsl ?? null, device?.transport ?? 'auto'])
    const cached = live.get(device.id)
    if (cached !== undefined && cached.fingerprint === fingerprint) return cached.transport
    if (cached !== undefined) {
      // The device's connection facts changed: drop the stale connection, but
      // leave every other device's transport alive.
      try {
        cached.transport.close?.()
      } catch {
        // closing is best effort
      }
      live.delete(device.id)
    }

    const mode = TRANSPORTS.includes(device?.transport) ? device.transport : 'auto'
    let transport
    let reason
    if (device?.protocol !== 'ssh') {
      transport = createSystem(device)
      reason = 'the ' + String(device?.protocol) + ' protocol runs through the system client'
    } else if (mode === 'system') {
      transport = createSystem(device)
      reason = 'transport: system'
    } else {
      const endpoint = await resolveEndpointImpl(device, {
        runArgv: options.runner?.runArgv,
        env,
        cache: endpointCache,
      })
      const blocker = mode === 'auto' ? endpoint.unsupported?.[0] : undefined
      const hardBlocker = mode === 'ssh2' && ['ProxyJump', 'ProxyCommand'].includes(endpoint.unsupported?.[0])
        ? endpoint.unsupported?.[0]
        : undefined
      if (hardBlocker !== undefined) {
        throw new Error('transport: ssh2 cannot serve this host (' + hardBlocker
          + '); use transport: auto or system for ' + device.name)
      }
      const unavailable = await probeSsh2()
      if (mode === 'auto' && blocker !== undefined) {
        transport = createSystem(device)
        reason = 'auto picked the system client: ' + blocker
      } else if (unavailable !== null) {
        if (mode === 'ssh2') throw new Error(unavailable)
        transport = createSystem(device)
        reason = 'auto picked the system client: ' + unavailable
      } else {
        try {
          transport = createSsh2Transport({
            device,
            endpoint,
            logger,
            loadClient: options.loadSsh2,
          })
          // Opening is lazy: the first exec/shell proves the connection.
          reason = 'ssh2 (' + (endpoint.source ?? 'device') + ')'
        } catch (error) {
          if (mode === 'ssh2') throw error
          transport = createSystem(device)
          reason = 'auto picked the system client: ' + messageOf(error)
        }
      }
    }

    if (reason !== undefined) log('info', 'device ' + device.name + ' uses ' + reason)
    live.set(device.id, { fingerprint, transport })
    return transport
  }

  transportFor.supportsSsh2 = async () => (await probeSsh2()) === null
  transportFor.close = () => {
    for (const entry of live.values()) {
      try {
        entry.transport.close?.()
      } catch {
        // closing is best effort
      }
    }
    live.clear()
  }
  return transportFor
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
