/**
 * Host-key verification against OpenSSH's `known_hosts`.
 *
 * The ssh2 transport never trusts a host on first sight: a key must be listed
 * for the requested host (or `[host]:port`) and match byte for byte. Unknown
 * hosts are reported so the caller can fall back to the system `ssh` client,
 * which owns the interactive trust flow; a mismatch is always fatal.
 *
 * Both plain and hashed (`|1|salt|hmac`) entries are supported: OpenSSH writes
 * hashed entries by default on many distributions, and a verifier that ignored
 * them would silently reject every known host.
 *
 * @module dsh-remote-dev/transport/known-hosts
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * One parsed known_hosts line.
 *
 * @typedef {{ patterns: string[], marker: string|null, type: string, key: string }} KnownHostEntry
 */

/** OpenSSH's hash format (`|1|salt|hmac`). */
const HASHED = /^\|1\|([A-Za-z0-9+/=]+)\|([A-Za-z0-9+/=]+)$/u

/**
 * Parse one known_hosts document.
 *
 * Malformed lines are skipped rather than failing the whole file: a single
 * hand-edited line must not take host verification down.
 *
 * @param {string} text
 * @returns {KnownHostEntry[]}
 */
export function parseKnownHosts(text) {
  const entries = []
  for (const rawLine of String(text ?? '').split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const fields = line.split(/\s+/u)
    let index = 0
    let marker = null
    if (fields[0]?.startsWith('@')) {
      marker = fields[0].slice(1)
      index = 1
    }
    const hostField = fields[index]
    const type = fields[index + 1]
    const key = fields[index + 2]
    if (hostField === undefined || type === undefined || key === undefined) continue
    entries.push({ patterns: hostField.split(','), marker, type, key })
  }
  return entries
}

/**
 * Whether one known_hosts host pattern names this host.
 *
 * @param {string} pattern - one entry of the comma list.
 * @param {string} host - the name to test (`[h]:p` for non-default ports).
 * @returns {boolean}
 */
export function hostPatternMatches(pattern, host) {
  const hashed = HASHED.exec(pattern)
  if (hashed !== null) return matchesHashed(hashed, host)
  if (!/[*?]/u.test(pattern)) return pattern.toLowerCase() === host.toLowerCase()
  // OpenSSH globs are case-insensitive; `*` and `?` are the only metacharacters.
  const source = '^' + pattern
    .toLowerCase()
    .replace(/[.+^${}()|[\]\\]/gu, '\\$&')
    .replace(/\*/gu, '.*')
    .replace(/\?/gu, '.')
    + '$'
  try {
    return new RegExp(source, 'u').test(host.toLowerCase())
  } catch {
    return false
  }
}

/**
 * @param {RegExpExecArray} hashed
 * @param {string} host
 * @returns {boolean}
 */
function matchesHashed(hashed, host) {
  let salt
  try {
    salt = Buffer.from(hashed[1], 'base64')
  } catch {
    return false
  }
  const expected = Buffer.from(hashed[2], 'base64')
  const actual = createHmac('sha1', salt).update(host).digest()
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/**
 * The known_hosts name for one endpoint.
 *
 * @param {string} host - hostname or address.
 * @param {number} port
 * @returns {string}
 */
export function knownHostName(host, port) {
  return port === 22 ? host : '[' + host + ']:' + String(port)
}

/**
 * Verify one host key blob.
 *
 * @param {{
 *   text: string,
 *   host: string,
 *   port: number,
 *   key: Buffer|Uint8Array,
 *   keyType?: string,
 * }} request
 * @returns {'match'|'mismatch'|'unknown'|'revoked'}
 */
export function verifyKnownHost(request) {
  const entries = parseKnownHosts(request.text)
  const name = knownHostName(request.host, request.port)
  const type = request.keyType ?? keyTypeOf(request.key)
  const presented = Buffer.from(request.key).toString('base64')
  let seenHost = false
  for (const entry of entries) {
    if (!entry.patterns.some((pattern) => hostPatternMatches(pattern, name))) continue
    if (entry.marker === 'cert-authority') {
      // Host-certificate entries need the CA key logic; report them as
      // unverified so the caller can pick the system client instead.
      continue
    }
    seenHost = true
    if (entry.type !== type) continue
    if (entry.key === presented) return entry.marker === 'revoked' ? 'revoked' : 'match'
    return entry.marker === 'revoked' ? 'revoked' : 'mismatch'
  }
  return seenHost ? 'mismatch' : 'unknown'
}

/**
 * Read the key algorithm out of an SSH wire-format public key blob.
 *
 * @param {Buffer|Uint8Array} blob
 * @returns {string}
 */
export function keyTypeOf(blob) {
  const buffer = Buffer.from(blob)
  if (buffer.length < 4) return ''
  const length = buffer.readUInt32BE(0)
  if (length === 0 || length > 128 || 4 + length > buffer.length) return ''
  return buffer.subarray(4, 4 + length).toString('ascii')
}

/**
 * Render one known_hosts line for a trusted host.
 *
 * @param {string} host
 * @param {number} port
 * @param {Buffer|Uint8Array} key
 * @returns {string}
 */
export function knownHostLine(host, port, key) {
  const blob = Buffer.from(key)
  return knownHostName(host, port) + ' ' + keyTypeOf(blob) + ' ' + blob.toString('base64')
}
