/**
 * Config resolution for dsh-remote-dev: plain defaults + hand validation.
 *
 * Zero-dependency by design (this package mounts from a profile
 * `node_modules`), so each field is validated by hand; a supplied field that
 * violates its contract throws and `apply()` logs one line instead of failing
 * the mount.
 *
 * @module dsh-remote-dev/config
 */

/** @typedef {{
 *   dataFile: string, timeoutMs: number, listTimeoutMs: number,
 *   readTimeoutMs: number, probeTimeoutMs: number, fileTimeoutMs: number,
 *   mountHome: string, mountRootName: string, device: string, defaultWorkdir: string,
 *   maxPreviewBytes: number, maxFileBytes: number, maxListEntries: number,
 * }} RemoteDevConfig
 */

/** @type {Readonly<RemoteDevConfig>} */
export const DEFAULT_CONFIG = Object.freeze({
  /** Device profile file; empty means `$DSH_HOME/remote-dev/devices.json`. */
  dataFile: '',
  /** SSH config read for host import; empty means `~/.ssh/config`. */
  sshConfigFile: '',
  /** Operator home the mount tree lives under; empty means `os.homedir()`. */
  mountHome: '',
  /** Mount tree directory name (the session world's first segment after home). */
  mountRootName: '.dsh-remote-dev',
  /** Preset world fallback device (id or name); empty resolves it from the session cwd. */
  device: '',
  /** `session` maps the session cwd through its mount; any absolute POSIX path overrides it. */
  defaultWorkdir: 'session',
  /** Deadline for one one-shot command (ms). */
  timeoutMs: 20_000,
  /** Deadline for a directory listing (ms). */
  listTimeoutMs: 15_000,
  /** Deadline for one file read (ms). */
  readTimeoutMs: 15_000,
  /** Deadline for a connection probe (ms). */
  probeTimeoutMs: 20_000,
  /** Deadline for one rd_* file operation (ms). */
  fileTimeoutMs: 30_000,
  /** Bytes returned by one hover preview read. */
  maxPreviewBytes: 65_536,
  /** Upper bound for one rd_read / rd_write / rd_edit payload (bytes). */
  maxFileBytes: 2 * 1024 * 1024,
  /** Entries listed for one directory before truncation. */
  maxListEntries: 500,
})

/**
 * Resolve the loader row config.
 *
 * @param {object|undefined} input - raw row config.
 * @returns {RemoteDevConfig}
 * @throws {Error} when a supplied field violates its contract.
 */
export function resolveConfig(input) {
  const raw = input ?? {}
  const config = { ...DEFAULT_CONFIG }
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (raw[key] !== undefined) config[key] = raw[key]
  }
  if (typeof config.dataFile !== 'string') throw new Error('config.dataFile must be a string')
  if (/[\r\n]/u.test(config.dataFile)) throw new Error('config.dataFile must not contain line breaks')
  if (typeof config.sshConfigFile !== 'string') throw new Error('config.sshConfigFile must be a string')
  if (/[\r\n]/u.test(config.sshConfigFile)) throw new Error('config.sshConfigFile must not contain line breaks')
  for (const key of ['mountHome', 'mountRootName', 'device', 'defaultWorkdir']) {
    if (typeof config[key] !== 'string') throw new Error('config.' + key + ' must be a string')
    if (/[\r\n]/u.test(config[key])) throw new Error('config.' + key + ' must not contain line breaks')
  }
  if (config.mountRootName === '' || /[\\/]/u.test(config.mountRootName)) {
    throw new Error('config.mountRootName must be one directory name')
  }
  if (config.defaultWorkdir !== '' && config.defaultWorkdir !== 'session' && !config.defaultWorkdir.startsWith('/')) {
    throw new Error("config.defaultWorkdir must be 'session' or an absolute POSIX path")
  }
  for (const key of ['timeoutMs', 'listTimeoutMs', 'readTimeoutMs', 'probeTimeoutMs', 'fileTimeoutMs']) {
    const value = config[key]
    if (!Number.isSafeInteger(value) || value < 1_000 || value > 10 * 60 * 1000) {
      throw new Error('config.' + key + ' must be a whole number between 1000 and 600000')
    }
  }
  if (!Number.isSafeInteger(config.maxPreviewBytes) || config.maxPreviewBytes < 1_024
    || config.maxPreviewBytes > 8 * 1024 * 1024) {
    throw new Error('config.maxPreviewBytes must be a whole number between 1024 and 8388608')
  }
  if (!Number.isSafeInteger(config.maxFileBytes) || config.maxFileBytes < 1_024
    || config.maxFileBytes > 64 * 1024 * 1024) {
    throw new Error('config.maxFileBytes must be a whole number between 1024 and 67108864')
  }
  if (!Number.isSafeInteger(config.maxListEntries) || config.maxListEntries < 10
    || config.maxListEntries > 20_000) {
    throw new Error('config.maxListEntries must be a whole number between 10 and 20000')
  }
  return config
}
