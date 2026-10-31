/**
 * Path translation for the SSH bridge.
 *
 * Two kinds of paths meet here:
 *   - the **Windows mount paths** DSH uses as workspace and session cwd, and
 *   - the **POSIX paths** the model and the remote tools work with.
 *
 * `mount.js` owns the mapping (`.dsh-ssh/ssh-<host>/home/me` ↔ `/home/me`);
 * this module is the thin surface the tools call, plus the session-cwd
 * resolution rule.
 *
 * @module dsh-ssh-bridge/paths
 */

import { mountToRemote, remoteToMount } from './mount.js'

/**
 * Whether a value looks like a Windows path (drive letter or UNC).
 *
 * @param {unknown} value - candidate.
 * @returns {boolean}
 */
export function isWindowsPath(value) {
  return typeof value === 'string' && (/^[A-Za-z]:[\\/]/u.test(value) || /^\\\\/u.test(value))
}

/**
 * Mount options carried by the bridge config.
 *
 * @param {{mountHome?: string, mountRootName?: string}|undefined} config - resolved bridge config.
 * @returns {{home?: string, rootName?: string}}
 */
function mountOptions(config) {
  return {
    ...(typeof config?.mountHome === 'string' && config.mountHome !== '' ? { home: config.mountHome } : {}),
    ...(typeof config?.mountRootName === 'string' && config.mountRootName !== '' ? { rootName: config.mountRootName } : {}),
  }
}

/**
 * Map a Windows mount path to the remote POSIX path it represents.
 *
 * @param {string} value - a path inside the target's mount root.
 * @param {{host?: string, mountHome?: string, mountRootName?: string}} config - resolved bridge config.
 * @returns {string|null} the remote path, or null when the path is not inside
 *   this target's mount tree.
 */
export function windowsPathToLinux(value, config) {
  if (typeof value !== 'string' || value === '') return null
  const host = typeof config?.host === 'string' ? config.host : ''
  if (host === '') return null
  return mountToRemote(host, value, mountOptions(config)) ?? null
}

/**
 * Map a remote POSIX path to the Windows mount path that represents it.
 *
 * @param {string} value - absolute POSIX path on the remote host.
 * @param {{host?: string, mountHome?: string, mountRootName?: string}} config - resolved bridge config.
 * @returns {string|null} the mount path, or null when no target is configured.
 */
export function linuxPathToWindows(value, config) {
  const host = typeof config?.host === 'string' ? config.host : ''
  if (host === '') return null
  if (typeof value !== 'string' || value === '') return null
  return remoteToMount(host, value, mountOptions(config))
}

/**
 * The session's cwd (the workspace path DSH recorded).
 *
 * @param {object|undefined} exec - the tool execution facts.
 * @returns {string|null}
 */
export function sessionCwd(exec) {
  const cwd = exec?.agent?.session?.header?.cwd
  return typeof cwd === 'string' && cwd !== '' ? cwd : null
}

/**
 * Resolve the remote working directory for a call.
 *
 * Precedence: explicit argument (a mount path is mapped, a POSIX path is used
 * as given) > `config.defaultWorkdir` (`home` / absolute path) > the session
 * cwd mapped through its mount point.
 *
 * @param {string|undefined} value - the call's `workdir` argument.
 * @param {object|undefined} exec - the tool execution facts.
 * @param {object|undefined} config - resolved bridge config.
 * @returns {string|undefined} a remote working directory, or undefined to leave
 *   the shell in its login directory.
 */
export function toLinuxWorkdir(value, exec, config) {
  if (typeof value === 'string' && value !== '') {
    if (isWindowsPath(value)) {
      const translated = windowsPathToLinux(value, config)
      if (translated === null) {
        throw new Error('"' + value + '" is not inside this target\'s mount point ('
          + String(config?.host ?? 'no host') + ')')
      }
      return translated
    }
    return value
  }
  if (config?.defaultWorkdir === 'home') return undefined
  if (typeof config?.defaultWorkdir === 'string' && config.defaultWorkdir !== ''
    && config.defaultWorkdir !== 'session') {
    return config.defaultWorkdir
  }
  const cwd = sessionCwd(exec)
  if (cwd === null) return undefined
  if (!isWindowsPath(cwd)) return cwd
  return windowsPathToLinux(cwd, config) ?? undefined
}

/**
 * Validate that a value is an absolute remote path, mapping a mount path when
 * the caller passed one.
 *
 * @param {unknown} value - the call's `path` argument.
 * @param {object|undefined} config - resolved bridge config.
 * @returns {string}
 */
export function ensureLinuxPath(value, config) {
  if (typeof value !== 'string' || value === '') {
    throw new Error('path must be a non-empty string')
  }
  if (isWindowsPath(value)) {
    const translated = windowsPathToLinux(value, config)
    if (translated === null) {
      throw new Error('"' + value + '" is not inside this target\'s mount point; pass a remote POSIX path instead')
    }
    return translated
  }
  if (!value.startsWith('/')) {
    throw new Error('expected an absolute remote path (starts with /), got "' + value + '"')
  }
  if (value.includes('\0')) throw new Error('path must not contain NUL')
  return value
}
