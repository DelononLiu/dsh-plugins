/**
 * Mount points: the local directories that stand in for remote trees.
 *
 * DSH validates a workspace path with `stat` and requires a real local
 * directory, so a remote tree cannot be named directly. Every SSH target gets
 * a mount root under the operator's home:
 *
 *     %USERPROFILE%\.dsh-ssh\
 *         ssh-<host>\              <- host root, carries the marker below
 *             .dsh-target.json     <- { "kind": "ssh", "host": "..." }
 *             home\long2015\Code\  <- mirrors /home/long2015/Code
 *
 * The mirrored directory names are the remote path segments, percent-encoded
 * only where Windows forbids a character; the encoding is reversible, so a
 * session cwd maps back to the remote path the tools inside it should use.
 *
 * @module dsh-ssh-bridge/mount
 */

import { homedir } from 'node:os'
import { win32 } from 'node:path'
import { isSshTarget } from './ssh.js'

/** File naming the target a mount root belongs to. */
export const MARKER_NAME = '.dsh-target.json'

/** Directory name prefix of one SSH target's mount root. */
export const TARGET_PREFIX = 'ssh-'

/** Windows forbids these characters in a path segment (and `%` escapes them). */
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f%]/gu

/**
 * Options describing where the mount tree lives.
 *
 * @typedef {object} MountOptions
 * @property {string} [home] - the operator's home directory (defaults to `os.homedir()`).
 * @property {string} [rootName] - mount tree directory name (defaults to `.dsh-ssh`).
 */

/**
 * The mount tree root.
 *
 * @param {MountOptions} [options]
 * @returns {string}
 */
export function mountRoot(options = {}) {
  const home = typeof options.home === 'string' && options.home !== '' ? options.home : homedir()
  const rootName = typeof options.rootName === 'string' && options.rootName !== '' ? options.rootName : '.dsh-ssh'
  return win32.join(home, rootName)
}

/**
 * Percent-encode one remote path segment into a legal Windows directory name.
 *
 * @param {string} segment - one segment of the remote path.
 * @returns {string}
 */
export function encodeSegment(segment) {
  return String(segment ?? '').replace(FORBIDDEN, character => '%' + character.codePointAt(0).toString(16).toUpperCase().padStart(2, '0'))
}

/**
 * Reverse {@link encodeSegment}.
 *
 * @param {string} encoded - one local directory name.
 * @returns {string}
 */
export function decodeSegment(encoded) {
  return String(encoded ?? '').replace(/%([0-9A-F]{2})/gu, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
}

/**
 * The directory name of one target's mount root.
 *
 * @param {string} host - SSH target.
 * @returns {string} `ssh-<sanitized host>`.
 */
export function targetDirName(host) {
  if (!isSshTarget(host)) throw new Error('invalid SSH target: ' + String(host))
  return TARGET_PREFIX + host.replace(/[^A-Za-z0-9._-]/gu, '_')
}

/**
 * The mount root of one target.
 *
 * @param {string} host - SSH target.
 * @param {MountOptions} [options]
 * @returns {string}
 */
export function targetRoot(host, options = {}) {
  return win32.join(mountRoot(options), targetDirName(host))
}

/**
 * Map a remote absolute path to its mount path.
 *
 * @param {string} host - SSH target.
 * @param {string} remotePath - absolute POSIX path on the remote host.
 * @param {MountOptions} [options]
 * @returns {string} the local directory that represents it.
 */
export function remoteToMount(host, remotePath, options = {}) {
  const normalized = normalizeRemote(remotePath)
  const segments = normalized === '/' ? [] : normalized.slice(1).split('/').map(encodeSegment)
  return win32.join(targetRoot(host, options), ...segments)
}

/**
 * Map a mount path back to the remote path it represents.
 *
 * @param {string} host - SSH target.
 * @param {string} localPath - a local path inside the target's mount root.
 * @param {MountOptions} [options]
 * @returns {string|undefined} the remote absolute path, or undefined when the
 *   path is outside this target's mount root.
 */
export function mountToRemote(host, localPath, options = {}) {
  const root = targetRoot(host, options)
  const normalized = String(localPath ?? '').replace(/\//gu, '\\').replace(/\\+$/u, '')
  if (normalized.toLowerCase() === root.toLowerCase()) return '/'
  const prefix = root + '\\'
  if (!normalized.toLowerCase().startsWith(prefix.toLowerCase())) return undefined
  const relative = normalized.slice(prefix.length)
  const segments = relative.split('\\').filter(segment => segment !== '').map(decodeSegment)
  return '/' + segments.join('/')
}

/**
 * Whether a local path lives inside one target's mount root.
 *
 * @param {string} host - SSH target.
 * @param {unknown} localPath - candidate path.
 * @param {MountOptions} [options]
 * @returns {boolean}
 */
export function isMountPath(host, localPath, options = {}) {
  return mountToRemote(host, localPath, options) !== undefined
}

/**
 * The marker payload stored at a target's mount root.
 *
 * @param {string} host - SSH target.
 * @returns {{kind: 'ssh', host: string}}
 */
export function markerFor(host) {
  if (!isSshTarget(host)) throw new Error('invalid SSH target: ' + String(host))
  return { kind: 'ssh', host }
}

/**
 * Parse a marker payload; unknown shapes are rejected rather than guessed.
 *
 * @param {unknown} value - parsed JSON value.
 * @returns {{kind: 'ssh', host: string}|undefined}
 */
export function parseMarker(value) {
  if (typeof value !== 'object' || value === null) return undefined
  const kind = value.kind
  const host = value.host
  if (kind !== 'ssh' || !isSshTarget(host)) return undefined
  return { kind, host }
}

/**
 * Normalize a remote POSIX path (collapse `.`/`..`-free repeats and trailing slashes).
 *
 * @param {string} value - remote path.
 * @returns {string}
 */
export function normalizeRemote(value) {
  const raw = String(value ?? '').replace(/\\/gu, '/')
  const absolute = raw.startsWith('/')
  const parts = []
  for (const part of raw.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') { parts.pop(); continue }
    parts.push(part)
  }
  const joined = parts.join('/')
  return absolute || joined === '' ? '/' + joined : joined
}
