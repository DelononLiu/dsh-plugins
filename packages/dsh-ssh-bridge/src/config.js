/**
 * Config resolution for dsh-ssh-bridge: plain defaults + hand validation.
 *
 * Zero-dependency by design (this package mounts from a profile
 * `node_modules`), so each field is validated by hand and a supplied field that
 * violates its contract throws — `apply()` turns that into one log line instead
 * of a failed mount.
 *
 * @module dsh-ssh-bridge/config
 */

/** @typedef {{
 *   host: string, port: string, identity: string, proxyJump: string, controlPath: string,
 *   timeoutMs: number, fileTimeoutMs: number, maxFileBytes: number,
 *   defaultWorkdir: string, dangerGuard: boolean, backgroundJobs: boolean,
 *   promptSection: boolean, promptOrder: number, promptText: string, promptSectionName: string,
 *   mountHome: string, mountRootName: string,
 * }} BridgeConfig
 */

/** @type {Readonly<BridgeConfig>} */
export const DEFAULT_CONFIG = Object.freeze({
  /** SSH target: a `~/.ssh/config` alias or `user@host`. Empty means "not configured". */
  host: '',
  /** `-p` port; empty uses the config's default. */
  port: '',
  /** `-i` identity file; empty uses the SSH agent/config. */
  identity: '',
  /** `-J` jump list; empty connects directly. */
  proxyJump: '',
  /** `-o ControlPath`; empty lets the client derive one. */
  controlPath: '',
  /** Default deadline for `ssh_bash` calls (ms). */
  timeoutMs: 120_000,
  /** Deadline for one-shot file operations (ms). */
  fileTimeoutMs: 30_000,
  /** Upper bound for `ssh_read` / `ssh_write` payloads (bytes). */
  maxFileBytes: 2 * 1024 * 1024,
  /** `session` (map the session cwd through its mount point), `home`, or an absolute POSIX path. */
  defaultWorkdir: 'session',
  /** Refuse obviously destructive commands unless the call passes allowDangerous. */
  dangerGuard: true,
  /** Whether the bash tools accept runInBackground (needs the host job registry). */
  backgroundJobs: true,
  /** Publish the model-facing routing section. */
  promptSection: true,
  /** Section sort order. */
  promptOrder: 3260,
  /** Override for the routing text; empty means the built-in text. */
  promptText: '',
  /** Stable section name (also the uniqueness key in the prompt registry). */
  promptSectionName: 'tool:ssh-bridge',
  /** Operator home the mount tree lives under; empty means `os.homedir()`. */
  mountHome: '',
  /** Mount tree directory name. */
  mountRootName: '.dsh-ssh',
})

/**
 * Resolve the row config.
 *
 * @param {object|undefined} input - raw row config.
 * @returns {BridgeConfig}
 * @throws {Error} when a supplied field violates its contract.
 */
export function resolveConfig(input) {
  const raw = input ?? {}
  const config = { ...DEFAULT_CONFIG }
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (raw[key] !== undefined) config[key] = raw[key]
  }

  for (const key of ['host', 'port', 'identity', 'proxyJump', 'controlPath', 'promptText',
    'promptSectionName', 'mountHome', 'mountRootName', 'defaultWorkdir']) {
    if (typeof config[key] !== 'string') throw new Error('config.' + key + ' must be a string')
  }
  for (const key of ['timeoutMs', 'fileTimeoutMs', 'maxFileBytes', 'promptOrder']) {
    const value = config[key]
    if (!Number.isSafeInteger(value) || value < 1_000 || value > 24 * 60 * 60 * 1000) {
      throw new Error('config.' + key + ' must be a whole number between 1000 and 86400000')
    }
  }
  for (const key of ['dangerGuard', 'backgroundJobs', 'promptSection']) {
    if (typeof config[key] !== 'boolean') throw new Error('config.' + key + ' must be a boolean')
  }
  if (/[\r\n]/u.test(config.host)) throw new Error('config.host must not contain line breaks')
  if (config.mountRootName === '' || /[\\/]/u.test(config.mountRootName)) {
    throw new Error('config.mountRootName must be one directory name')
  }
  if (config.defaultWorkdir !== '' && config.defaultWorkdir !== 'session'
    && config.defaultWorkdir !== 'home' && !config.defaultWorkdir.startsWith('/')) {
    throw new Error("config.defaultWorkdir must be 'session', 'home' or an absolute path")
  }
  return config
}
