/**
 * Effective SSH connection facts for one device.
 *
 * The device stores an `~/.ssh/config` alias or `user@host`; everything else
 * (port, identity files, jump host, strict-host-key policy, known_hosts path)
 * lives in the operator's own OpenSSH config. Rather than re-implementing that
 * grammar, this module asks the system client for its interpretation with
 * `ssh -G` — the same answer `ssh` itself would use, including `Include`,
 * `Match` and `Host` precedence — and then lets the ssh2 transport consume it.
 *
 * When no `ssh` binary exists at all, the endpoint is synthesized from the
 * device fields alone, so ssh2 still reaches simple hosts.
 *
 * @module dsh-remote-dev/transport/endpoint
 */
import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'

/** How long one resolved endpoint is reused before asking `ssh -G` again. */
export const ENDPOINT_TTL_MS = 30_000

/**
 * Parse `ssh -G` output into lower-cased keyword → value lists.
 *
 * @param {string} text
 * @returns {Map<string, string[]>}
 */
export function parseSshG(text) {
  const fields = new Map()
  for (const rawLine of String(text ?? '').split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (line === '') continue
    const space = line.search(/\s/u)
    if (space <= 0) continue
    const key = line.slice(0, space).toLowerCase()
    const value = line.slice(space + 1).trim()
    const list = fields.get(key)
    if (list === undefined) fields.set(key, [value])
    else list.push(value)
  }
  return fields
}

/**
 * Split a device target into its optional user and host parts.
 *
 * @param {string} target - `alias`, `host`, `user@host` or `user@host:port`.
 * @returns {{user: string, host: string, port: number|undefined}}
 */
export function parseTarget(target) {
  const text = String(target ?? '').trim()
  const at = text.lastIndexOf('@')
  const user = at === -1 ? '' : text.slice(0, at)
  let hostText = at === -1 ? text : text.slice(at + 1)
  let port
  // A bare `host:port` is not an ssh target form, but `user@host:22` is common
  // enough that accepting it costs nothing; IPv6 literals in brackets win.
  const bracketed = /^\[([^\]]+)\](?::(\d+))?$/u.exec(hostText)
  if (bracketed !== null) {
    hostText = bracketed[1]
    if (bracketed[2] !== undefined) port = Number.parseInt(bracketed[2], 10)
  } else {
    const colon = /^([^:]+):(\d+)$/u.exec(hostText)
    if (colon !== null) {
      hostText = colon[1]
      port = Number.parseInt(colon[2], 10)
    }
  }
  return { user, host: hostText, port }
}

/**
 * Whether one private key file needs a passphrase.
 *
 * OpenSSH keys carry the cipher name in the `openssh-key-v1` envelope; PEM keys
 * announce it in the armor headers. An unreadable file is reported as encrypted
 * so the caller leaves it to the system client.
 *
 * @param {Buffer|string} content
 * @returns {boolean}
 */
export function keyNeedsPassphrase(content) {
  const text = Buffer.isBuffer(content) ? content.toString('utf8') : String(content ?? '')
  if (text === '') return true
  if (/Proc-Type:\s*4,ENCRYPTED/iu.test(text)) return true
  if (!text.includes('BEGIN OPENSSH PRIVATE KEY')) return false
  const start = text.indexOf('-----BEGIN OPENSSH PRIVATE KEY-----')
  const end = text.indexOf('-----END OPENSSH PRIVATE KEY-----')
  if (start === -1 || end === -1) return true
  const body = text.slice(start + '-----BEGIN OPENSSH PRIVATE KEY-----'.length, end).replace(/\s/gu, '')
  let blob
  try {
    blob = Buffer.from(body, 'base64')
  } catch {
    return true
  }
  const magic = 'openssh-key-v1\u0000'
  if (blob.length < magic.length || blob.subarray(0, magic.length).toString('binary') !== magic) return true
  let offset = magic.length
  if (offset + 4 > blob.length) return true
  const length = blob.readUInt32BE(offset)
  offset += 4
  if (length === 0 || offset + length > blob.length) return true
  const cipher = blob.subarray(offset, offset + length).toString('ascii')
  return cipher !== 'none'
}

/**
 * Expand `~`, `%d` and `%u` the way OpenSSH does for identity paths.
 *
 * @param {string} value
 * @param {{home: string, user: string}} facts
 * @returns {string}
 */
export function expandUserPath(value, facts) {
  let path = String(value ?? '')
  if (path.startsWith('~/') || path === '~') path = join(facts.home, path.slice(2))
  path = path.replace(/%d/gu, facts.home).replace(/%u/gu, facts.user)
  return path
}

/**
 * Resolve one device's SSH endpoint.
 *
 * @param {object} device - normalized device profile.
 * @param {{
 *   runArgv?: (argv: string[], options?: object) => Promise<{ok: boolean, missing?: boolean, stdout?: string, stderr?: string}>,
 *   env?: NodeJS.ProcessEnv,
 *   home?: string,
 *   exists?: (path: string) => boolean,
 *   readFile?: (path: string) => string|Buffer,
 *   now?: () => number,
 *   cache?: Map<string, {at: number, value: object}>,
 * }} [options]
 * @returns {Promise<object>}
 */
export async function resolveEndpoint(device, options = {}) {
  const env = options.env ?? process.env
  const home = options.home ?? homedir()
  const exists = options.exists ?? existsSync
  const readFile = options.readFile ?? ((path) => readFileSync(path))
  const now = options.now ?? Date.now
  const cache = options.cache ?? defaultCache
  const target = String(device?.ssh?.host ?? '')
  const signature = JSON.stringify([target, device?.ssh?.port, device?.ssh?.identity, device?.ssh?.proxyJump, home])
  const cached = cache.get(signature)
  if (cached !== undefined && now() - cached.at < ENDPOINT_TTL_MS) return cached.value

  const facts = await readSshG(target, options)
  const synthesized = parseTarget(target)
  const user = facts.user ?? (device?.ssh?.user ?? synthesized.user) ?? ''
  const host = facts.host ?? synthesized.host
  const port = toPort(device?.ssh?.port) ?? facts.port ?? synthesized.port ?? 22
  const identityFiles = device?.ssh?.identity !== undefined && device.ssh.identity !== ''
    ? [device.ssh.identity]
    : (facts.identityFiles ?? [])
  const proxyJump = device?.ssh?.proxyJump !== undefined && device.ssh.proxyJump !== ''
    ? device.ssh.proxyJump
    : (facts.proxyJump ?? '')
  const proxyCommand = facts.proxyCommand ?? ''
  const identitiesOnly = facts.identitiesOnly ?? false
  const strictHostKeyChecking = facts.strictHostKeyChecking ?? 'ask'
  const knownHostsFiles = (facts.knownHostsFiles ?? [join(home, '.ssh', 'known_hosts')])
    .map((path) => expandUserPath(path, { home, user }))

  const keys = []
  for (const rawPath of identityFiles) {
    const path = expandUserPath(rawPath, { home, user })
    if (!exists(path)) continue
    let content
    try {
      content = readFile(path)
    } catch {
      keys.push({ path, encrypted: true, readable: false })
      continue
    }
    keys.push({ path, encrypted: keyNeedsPassphrase(content), readable: true })
  }

  const unsupported = []
  if (proxyCommand !== '' && proxyCommand !== 'none') unsupported.push('ProxyCommand')
  if (proxyJump !== '') unsupported.push('ProxyJump')
  const agent = agentOf(env)
  if (keys.length === 0 && agent === undefined) unsupported.push('no-credentials')
  if (keys.length > 0 && keys.every((key) => key.encrypted) && agent === undefined) unsupported.push('encrypted-identity')

  const value = {
    host,
    port,
    user,
    identityFiles: keys.map((key) => key.path),
    keys,
    agent,
    identitiesOnly,
    proxyJump,
    proxyCommand,
    strictHostKeyChecking,
    knownHostsFiles,
    source: facts.source,
    unsupported,
  }
  cache.set(signature, { at: now(), value })
  return value
}

/** @type {Map<string, {at: number, value: object}>} */
const defaultCache = new Map()

/**
 * Ask the system client for its interpretation of one target.
 *
 * @param {string} target
 * @param {{runArgv?: Function}} options
 * @returns {Promise<object>}
 */
async function readSshG(target, options) {
  if (target === '' || typeof options.runArgv !== 'function') return { source: 'device' }
  let result
  try {
    result = await options.runArgv(['ssh', '-G', target], { timeoutMs: 10_000 })
  } catch {
    return { source: 'device' }
  }
  if (result === undefined || result === null || result.missing === true || result.ok !== true) {
    return { source: 'device' }
  }
  const fields = parseSshG(result.stdout ?? '')
  const first = (name) => fields.get(name)?.[0]
  return {
    source: 'ssh -G',
    user: first('user'),
    host: first('hostname'),
    port: toPort(first('port')),
    identityFiles: fields.get('identityfile') ?? [],
    proxyJump: first('proxyjump') === 'none' ? '' : first('proxyjump'),
    proxyCommand: first('proxycommand') === 'none' ? '' : first('proxycommand'),
    identitiesOnly: first('identitiesonly') === 'yes',
    strictHostKeyChecking: first('stricthostkeychecking'),
    knownHostsFiles: fields.get('userknownhostsfile') ?? [],
  }
}

/**
 * The OpenSSH agent socket for this platform, when one is advertised.
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {string|undefined}
 */
export function agentOf(env) {
  const socket = typeof env?.SSH_AUTH_SOCK === 'string' ? env.SSH_AUTH_SOCK.trim() : ''
  if (socket !== '') return socket
  if (process.platform === 'win32') return '\\\\.\\pipe\\openssh-ssh-agent'
  return undefined
}

/**
 * @param {unknown} value
 * @returns {number|undefined}
 */
function toPort(value) {
  if (value === undefined || value === null || value === '') return undefined
  const port = Number.parseInt(String(value), 10)
  return Number.isSafeInteger(port) && port > 0 && port < 65_536 ? port : undefined
}

/**
 * Whether one path is absolute (used by callers that must not resolve twice).
 *
 * @param {string} path
 * @returns {boolean}
 */
export function isAbsolutePath(path) {
  return isAbsolute(path)
}
