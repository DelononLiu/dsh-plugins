/**
 * Path translation for a session that runs in a remote-dev mount.
 *
 * Two path families meet here:
 *   - the **local mount paths** DSH uses as workspace and session cwd, and
 *   - the **remote POSIX paths** the tools inside the session work with.
 *
 * `mount.js` owns the mapping; this module is the thin surface the preset tools
 * call, plus the rule that decides which device a session's cwd names.
 *
 * @module dsh-remote-dev/world-paths
 */
import { bridgeTargetName, deviceIdOfMount, ensureMountDir, isMountPath, legacyMountOf, mountToRemote, normalizeRemote, remoteToMount } from './mount.js'
import { resolveDevice } from './tools.js'

/**
 * The session's cwd (the workspace path DSH recorded).
 *
 * @param {object|undefined} exec
 * @returns {string|undefined}
 */
export function sessionCwd(exec) {
  const cwd = exec?.agent?.session?.header?.cwd
  return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
}

/**
 * Mount-tree options carried by the plugin/preset config.
 *
 * @param {{mountHome?: string, mountRootName?: string}} [config]
 * @returns {{home?: string, rootName?: string}}
 */
export function mountOptionsOf(config) {
  return {
    ...(typeof config?.mountHome === 'string' && config.mountHome !== '' ? { home: config.mountHome } : {}),
    ...(typeof config?.mountRootName === 'string' && config.mountRootName !== ''
      ? { rootName: config.mountRootName }
      : {}),
  }
}

/**
 * Resolve the device and remote workspace a session belongs to.
 *
 * The mount cwd names the device (`…/<root>/<deviceId>/<remote path>`), so one
 * preset serves every device. An explicit `config.device` is only a fallback
 * for sessions whose cwd is not a mount.
 *
 * @param {object} store - device store.
 * @param {object} config - world/preset config.
 * @param {object|undefined} exec - tool execution facts.
 * @returns {Promise<{device: object, deviceId: string, remoteWorkspace: string, mount: object, cwd: string|undefined}>}
 */
export async function resolveWorldContext(store, config, exec) {
  const options = mountOptionsOf(config)
  const cwd = sessionCwd(exec)
  const candidate = cwd === undefined ? undefined : deviceIdOfMount(cwd, options)
  if (candidate !== undefined) {
    const device = await store.get(candidate)
    if (device === undefined) {
      throw new Error('this session runs in a mount of device "' + candidate
        + '", which is no longer configured; re-add it in Settings → Remote Development')
    }
    if (device.enabled !== true) throw new Error('device "' + device.name + '" is disabled in Settings')
    const remoteWorkspace = mountToRemote(device.id, cwd, options) ?? '/'
    return { device, deviceId: device.id, remoteWorkspace, mount: options, cwd }
  }
  const legacy = cwd === undefined ? undefined : legacyMountOf(cwd, options)
  if (legacy !== undefined) {
    const device = deviceForLegacyMount(await store.list(), legacy)
    if (device === undefined) {
      throw new Error('this session was created by the retired ' + legacy.protocol + ' bridge; its workspace belongs to '
        + (legacy.protocol === 'ssh'
          ? 'SSH target "' + legacy.target + '"'
          : 'WSL distro "' + legacy.distro + '"')
        + ', and no matching device exists in Settings → Remote Development')
    }
    if (device.enabled !== true) throw new Error('device "' + device.name + '" is disabled in Settings')
    return { device, deviceId: device.id, remoteWorkspace: legacy.remotePath, mount: options, cwd, legacy: true }
  }
  if (typeof config?.device === 'string' && config.device !== '') {
    const device = await resolveDevice(store, config.device)
    if (device.enabled !== true) throw new Error('device "' + device.name + '" is disabled in Settings')
    const remoteWorkspace = device.defaultPath !== '' ? normalizeRemote(device.defaultPath) : '/'
    return { device, deviceId: device.id, remoteWorkspace, mount: options, cwd }
  }
  throw new Error('this session is not running in a remote-dev workspace; open one from the remote file browser'
    + ' ("Open as workspace") or set config.device for the preset')
}

/**
 * Resolve a tool `path` argument to a remote POSIX path.
 *
 * Accepted forms: an absolute remote path (`/home/me/x`), a local mount path
 * (`…/.dsh-remote-dev/rd-…/home/me/x`), or a path relative to the session's
 * remote workspace (`src/app.js`).
 *
 * @param {unknown} value
 * @param {object} context - result of {@link resolveWorldContext}.
 * @returns {string}
 */
/**
 * Pick the configured device that owns a workspace recorded by a retired bridge.
 *
 * @param {object[]} devices configured device profiles.
 * @param {{protocol: string, target?: string, distro?: string}} legacy
 * @returns {object|undefined}
 */
export function deviceForLegacyMount(devices, legacy) {
  if (legacy.protocol === 'ssh') {
    const wanted = String(legacy.target ?? '').toLowerCase()
    for (const device of devices) {
      if (device.protocol !== 'ssh') continue
      const host = String(device.ssh?.host ?? '')
      if (bridgeTargetName(host).toLowerCase() === wanted
        || bridgeTargetName(host.replace(/^[^@]*@/u, '')).toLowerCase() === wanted
        || String(device.name ?? '').toLowerCase() === wanted
        || String(device.id ?? '').toLowerCase() === wanted) return device
    }
    return undefined
  }
  const distro = String(legacy.distro ?? '').toLowerCase()
  for (const device of devices) {
    if (device.protocol !== 'wsl') continue
    const configured = String(device.wsl?.distro ?? '')
    if (configured === '' || configured.toLowerCase() === distro) return device
  }
  return undefined
}

export function resolveRemotePath(value, context) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error('path must be a non-empty string')
  const text = value.trim()
  if (isMountPath(context.deviceId, text, context.mount)) {
    const translated = mountToRemote(context.deviceId, text, context.mount)
    if (translated !== undefined) return translated
  }
  if (text.startsWith('/')) {
    if (text.includes('\0') || /[\r\n]/u.test(text)) throw new Error('path must be one relative or absolute POSIX path')
    return normalizeRemote(text)
  }
  if (text.includes('\0') || /[\r\n]/u.test(text)) throw new Error('path must be one default-relative or absolute POSIX path')
  const base = context.remoteWorkspace === '/' ? '' : context.remoteWorkspace.replace(/\/+$/u, '')
  return normalizeRemote(base + '/' + text.replace(/^\.\//u, ''))
}

/**
 * Resolve a tool `workdir` argument to a remote directory (or undefined to keep
 * the shell's own directory).
 *
 * @param {unknown} value
 * @param {object} context
 * @returns {string|undefined}
 */
export function resolveRemoteWorkdir(value, context) {
  if (value === undefined || value === null || value === '') {
    const configured = context?.config?.defaultWorkdir
    if (typeof configured === 'string' && configured !== '' && configured !== 'session') {
      return resolveRemotePath(configured, context)
    }
    return context.remoteWorkspace
  }
  return resolveRemotePath(value, context)
}

/**
 * The mount path for one remote directory on one device (does not create it).
 *
 * @param {string} deviceId
 * @param {string} remotePath
 * @param {object} options
 * @returns {string}
 */
export function mountPathFor(deviceId, remotePath, options) {
  return remoteToMount(deviceId, remotePath, options)
}

/**
 * Ensure the mirror directory exists for one remote directory.
 *
 * @param {object} device
 * @param {string} remotePath
 * @param {object} options
 * @returns {string}
 */
export function prepareWorkspaceMount(device, remotePath, options) {
  return ensureMountDir(device.id, remotePath, {
    ...options,
    marker: { kind: 'remote-dev', deviceId: device.id, protocol: device.protocol, target: deviceTarget(device) },
  })
}

/**
 * Human target of a device, for the marker file.
 *
 * @param {object} device
 * @returns {string}
 */
function deviceTarget(device) {
  if (device.protocol === 'ssh') return device.ssh.host
  return 'WSL ' + (device.wsl.distro === '' ? 'default' : device.wsl.distro)
}
