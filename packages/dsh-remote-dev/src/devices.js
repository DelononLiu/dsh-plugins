/**
 * Remote device profiles: validation, persistence and the file format.
 *
 * One JSON file (`<DSH_HOME>/remote-dev/devices.json`) holds every device. The
 * file is written atomically (temp file + rename) and writes are serialized, so
 * two settings tabs saving at once cannot interleave. Secrets are never stored:
 * SSH uses the operator's own keys/agent, WSL uses the distribution's user.
 *
 * @module dsh-remote-dev/devices
 */
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Format version of the device file. */
export const DEVICE_FILE_VERSION = 1

/** Accepted protocols; WSL and SSH are two protocols of one remote-device model. */
export const PROTOCOLS = Object.freeze(['ssh', 'wsl'])

/** Accepted SSH transport modes: preflight choice, explicit ssh2, or the system client. */
export const TRANSPORTS = Object.freeze(['auto', 'ssh2', 'system'])

const DEVICE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u
const SSH_TARGET = /^[A-Za-z0-9._@:%-]{1,255}$/u
const JUMP_LIST = /^[A-Za-z0-9._@:%,\-]{1,512}$/u
const WSL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u
const PORT = /^[0-9]{1,5}$/u

/**
 * Whether a value is a stored device id.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isDeviceId(value) {
  return typeof value === 'string' && DEVICE_ID.test(value)
}

/**
 * Resolve the device file for one mount.
 *
 * @param {{dataFile?: string}} config
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [home]
 * @returns {string}
 */
export function resolveDeviceFile(config, env = process.env, home = homedir()) {
  if (typeof config?.dataFile === 'string' && config.dataFile !== '') return config.dataFile
  const configured = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  const dshHome = configured !== '' ? configured : join(home, '.dsh')
  return join(dshHome, 'remote-dev', 'devices.json')
}

/**
 * @param {unknown} value
 * @param {number} max
 * @returns {boolean}
 */
function isBoundedText(value, max) {
  return typeof value === 'string' && value.length <= max && !/[\r\n]/u.test(value)
}

/**
 * Validate and normalize one device profile.
 *
 * @param {unknown} input - one device from a request or the store.
 * @param {{existing?: object, now?: string}} [options]
 * @returns {object} normalized device.
 * @throws {Error} when a field violates its contract.
 */
export function normalizeDevice(input, options = {}) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('device must be an object')
  }
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (name === '' || name.length > 80 || /[\r\n]/u.test(name)) {
    throw new Error('device.name must be 1–80 characters on one line')
  }
  const protocol = input.protocol
  if (!PROTOCOLS.includes(protocol)) {
    throw new Error("device.protocol must be 'ssh' or 'wsl'")
  }
  const enabled = input.enabled === undefined ? true : input.enabled
  if (typeof enabled !== 'boolean') throw new Error('device.enabled must be a boolean')

  const transport = input.transport === undefined || input.transport === ''
    ? (options.existing?.transport ?? 'auto')
    : input.transport
  if (!TRANSPORTS.includes(transport)) throw new Error("device.transport must be 'auto', 'ssh2' or 'system'")

  const defaultPath = input.defaultPath === undefined ? '' : input.defaultPath
  if (typeof defaultPath !== 'string' || defaultPath.length > 4096
    || defaultPath.includes('\0') || /[\r\n]/u.test(defaultPath)
    || (defaultPath !== '' && !defaultPath.startsWith('/'))) {
    throw new Error("device.defaultPath must be empty or an absolute POSIX path")
  }

  const sshRaw = typeof input.ssh === 'object' && input.ssh !== null ? input.ssh : {}
  const wslRaw = typeof input.wsl === 'object' && input.wsl !== null ? input.wsl : {}

  const ssh = {
    host: typeof sshRaw.host === 'string' ? sshRaw.host.trim() : '',
    port: typeof sshRaw.port === 'string' ? sshRaw.port.trim() : '',
    identity: typeof sshRaw.identity === 'string' ? sshRaw.identity.trim() : '',
    proxyJump: typeof sshRaw.proxyJump === 'string' ? sshRaw.proxyJump.trim() : '',
  }
  if (protocol === 'ssh') {
    if (!SSH_TARGET.test(ssh.host)) throw new Error('ssh.host must be an ~/.ssh/config alias or user@host')
  }
  if (ssh.port !== '' && !PORT.test(ssh.port)) throw new Error('ssh.port must be a number')
  if (ssh.port !== '') {
    const port = Number.parseInt(ssh.port, 10)
    if (port < 1 || port > 65_535) throw new Error('ssh.port must be between 1 and 65535')
  }
  if (ssh.identity !== '' && (!isBoundedText(ssh.identity, 1024) || ssh.identity.includes('\0'))) {
    throw new Error('ssh.identity must be a key path on one line')
  }
  if (ssh.proxyJump !== '' && !JUMP_LIST.test(ssh.proxyJump)) throw new Error('ssh.proxyJump is not a valid jump list')

  const wsl = {
    distro: typeof wslRaw.distro === 'string' ? wslRaw.distro.trim() : '',
    user: typeof wslRaw.user === 'string' ? wslRaw.user.trim() : '',
  }
  if (wsl.distro !== '' && !WSL_NAME.test(wsl.distro)) throw new Error('wsl.distro is not a valid distribution name')
  if (wsl.user !== '' && !WSL_NAME.test(wsl.user)) throw new Error('wsl.user is not a valid user name')

  const existing = options.existing
  const now = options.now ?? new Date().toISOString()
  let id = input.id
  if (id === undefined || id === null || id === '') {
    id = newDeviceId()
  } else if (!isDeviceId(id)) {
    throw new Error('device.id is invalid')
  }

  return {
    id,
    name,
    protocol,
    enabled,
    transport,
    defaultPath,
    ssh,
    wsl,
    createdAt: typeof existing?.createdAt === 'string' ? existing.createdAt : now,
    updatedAt: now,
  }
}

/**
 * Generate one unused device id.
 *
 * @returns {string}
 */
export function newDeviceId() {
  return 'rd-' + randomBytes(6).toString('hex')
}

/**
 * Validate one whole store document.
 *
 * @param {unknown} raw
 * @returns {object[]}
 * @throws {Error} when the document is not a device file.
 */
function normalizeDocument(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('device file must contain a JSON object')
  }
  if (raw.version !== undefined && raw.version !== DEVICE_FILE_VERSION) {
    throw new Error('unsupported device file version: ' + String(raw.version))
  }
  const devices = Array.isArray(raw.devices) ? raw.devices : []
  const seen = new Set()
  const out = []
  for (const [index, entry] of devices.entries()) {
    if (!isDeviceId(entry?.id)) {
      throw new Error('device file entry ' + String(index) + ': device.id is missing or invalid')
    }
    let device
    try {
      device = normalizeDevice(entry, { existing: entry })
    } catch (error) {
      throw new Error('device file entry ' + String(index) + ': ' + (error instanceof Error ? error.message : String(error)))
    }
    if (seen.has(device.id)) throw new Error('device file has duplicate id ' + device.id)
    seen.add(device.id)
    out.push(device)
  }
  return out
}

/**
 * Clone one device for callers that mutate their copy.
 *
 * @param {object} device
 * @returns {object}
 */
function cloneDevice(device) {
  return {
    ...device,
    ssh: { ...device.ssh },
    wsl: { ...device.wsl },
  }
}

/**
 * Create the device store.
 *
 * @param {{file: string, logger?: object}} options
 * @returns {{
 *   file: string,
 *   list: () => Promise<object[]>,
 *   get: (id: string) => Promise<object|undefined>,
 *   upsert: (input: object) => Promise<object>,
 *   remove: (id: string) => Promise<boolean>,
 *   reload: () => void,
 * }}
 */
export function createDeviceStore({ file, logger }) {
  let cache
  let loading
  let chain = Promise.resolve()

  const read = async () => {
    let text
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
    return normalizeDocument(JSON.parse(text))
  }

  const ensure = async () => {
    if (cache !== undefined) return cache
    if (loading === undefined) {
      loading = read().then((devices) => {
        cache = devices
        return devices
      }, (error) => {
        loading = undefined
        throw error
      })
    }
    return loading
  }

  const persist = async (devices) => {
    await mkdir(dirname(file), { recursive: true })
    const temporary = file + '.tmp-' + randomBytes(4).toString('hex')
    const payload = JSON.stringify({ version: DEVICE_FILE_VERSION, devices }, null, 2) + '\n'
    await writeFile(temporary, payload, 'utf8')
    await rename(temporary, file)
  }

  const serialize = (operation) => {
    const next = chain.then(operation, operation)
    chain = next.then(() => undefined, () => undefined)
    return next
  }

  return {
    file,
    async list() {
      const devices = await ensure()
      return devices.map(cloneDevice)
    },
    async get(id) {
      if (!isDeviceId(id)) return undefined
      const devices = await ensure()
      const found = devices.find((device) => device.id === id)
      return found === undefined ? undefined : cloneDevice(found)
    },
    async upsert(input) {
      return serialize(async () => {
        const devices = (await ensure()).map(cloneDevice)
        const existingIndex = typeof input?.id === 'string'
          ? devices.findIndex((device) => device.id === input.id)
          : -1
        const existing = existingIndex >= 0 ? devices[existingIndex] : undefined
        const device = normalizeDevice(input, { existing })
        if (existingIndex >= 0) devices[existingIndex] = device
        else devices.push(device)
        await persist(devices)
        cache = devices
        return cloneDevice(device)
      })
    },
    async remove(id) {
      return serialize(async () => {
        if (!isDeviceId(id)) return false
        const devices = (await ensure()).map(cloneDevice)
        const next = devices.filter((device) => device.id !== id)
        if (next.length === devices.length) return false
        await persist(next)
        cache = next
        return true
      })
    },
    reload() {
      cache = undefined
      loading = undefined
      try {
        logger?.info?.('dsh-remote-dev: device store reloaded')
      } catch {
        // logging only
      }
    },
  }
}
