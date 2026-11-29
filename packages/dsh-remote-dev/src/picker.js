/**
 * Remote devices in the in-app directory browser (Add workspace).
 *
 * DSH opens a picked directory with `realpath`/`stat`, so every level must be a
 * real local directory. Each remote level is mirrored into the mount tree while
 * it is listed: the row for `/home/me/Code` on device `rd-…` IS
 * `~/.dsh-remote-dev/rd-…/home/me/Code`, created on disk at listing time.
 * Picking it registers the mount path as a normal workspace, and the new
 * session auto-selects the Remote mode from its cwd.
 *
 * The dialog's home listing gains one row (``远程设备（Remote devices）``) that
 * opens the mount tree; below that root the tree lists devices, and every
 * device level is served from the device itself.
 *
 * @module dsh-remote-dev/picker
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  deviceIdOfMount, deviceMountRoot, encodeSegment, ensureMountDir, mountRoot, mountToRemote,
} from './mount.js'
import { patchPrototypeMethod } from './patch.js'
import { base64Word, buildListScript, parseListing, remoteJoin } from './scripts.js'
import { mountOptionsOf } from './world-paths.js'

/** Label of the row injected into the home listing. */
export const DEVICES_ENTRY_NAME = '远程设备（Remote devices）'

/**
 * Normalize a local path for containment checks.
 *
 * @param {unknown} value
 * @returns {string}
 */
function normalizeLocal(value) {
  return String(value ?? '').replace(/\//gu, '\\').replace(/\\+$/u, '')
}

/**
 * Whether `path` is the mount tree root or lives under it.
 *
 * @param {string} treeRoot
 * @param {string} path
 * @returns {boolean}
 */
function underTree(treeRoot, path) {
  const root = treeRoot.toLowerCase()
  const value = path.toLowerCase()
  return value === root || value.startsWith(root + '\\')
}

/**
 * Create one directory (recursively) and return it.
 *
 * @param {string} dir
 * @returns {string}
 */
function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * Build the remote `mkdir -p` script for one absolute path.
 *
 * @param {string} path
 * @returns {string}
 */
export function buildMkdirScript(path) {
  return 'dir="$(printf %s ' + "'" + base64Word(path) + "'" + ' | base64 -d)"\n'
    + 'case "$dir" in /*) ;; *) exit 2 ;; esac\n'
    + 'mkdir -p -- "$dir"'
}

/**
 * Breadcrumb chain of one device level; every crumb is a real mount path.
 *
 * @param {object} device
 * @param {string} remotePath
 * @param {{home?: string, rootName?: string}} options
 * @returns {{name: string, path: string, hidden: boolean}[]}
 */
export function crumbsForDevice(device, remotePath, options) {
  const treeRoot = mountRoot(options)
  const root = deviceMountRoot(device.id, options)
  const crumbs = [
    { name: 'Remote', path: treeRoot, hidden: false },
    { name: device.name, path: root, hidden: false },
  ]
  let current = root
  const segments = remotePath === '/' ? [] : remotePath.slice(1).split('/')
  for (const segment of segments) {
    current = join(current, encodeSegment(segment))
    crumbs.push({ name: segment, path: current, hidden: false })
  }
  return crumbs
}

/**
 * List the devices on the mount tree root.
 *
 * @param {object} store device store.
 * @param {{home?: string, rootName?: string}} options
 * @returns {Promise<object[]>} directory rows.
 */
export async function deviceRows(store, options) {
  const devices = await store.list()
  const rows = []
  for (const device of devices) {
    if (device.enabled !== true) continue
    // Open at the device's default folder when it has one: dumping the remote
    // root (bin/dev/etc) into the dialog is noise, and the default folder is
    // the one the operator configured for this device.
    const start = typeof device.defaultPath === 'string' && device.defaultPath !== '' ? device.defaultPath : '/'
    rows.push({ name: device.name, path: ensureMountDir(device.id, start, options), hidden: false })
  }
  return rows
}

/**
 * A listing for the mount tree root.
 *
 * @param {object[]} entries
 * @param {{home?: string, rootName?: string}} options
 * @returns {object}
 */
export function treeListing(entries, options) {
  const root = ensureDir(mountRoot(options))
  return {
    path: root,
    home: '',
    crumbs: [{ name: 'Remote', path: root, hidden: false }],
    entries,
    truncated: false,
  }
}

/**
 * List one remote directory on one device, mirroring it into the mount tree.
 *
 * @param {object} device
 * @param {string} remotePath
 * @param {{runner: object, config: object, options: object}} deps
 * @returns {Promise<object>} DirectoryListing over mount paths.
 */
export async function remoteListing(device, remotePath, { runner, config, options }) {
  let result
  try {
    result = await runner.runDevice(device, buildListScript(remotePath, config.maxListEntries), {
      timeoutMs: config.listTimeoutMs,
    })
  } catch {
    result = undefined
  }
  const parsed = result === undefined || result === null || result.ok !== true || result.code !== 0
    ? null
    : parseListing(String(result.stdout ?? ''))
  if (parsed === null) {
    const detail = String(result?.stderr ?? '').trim()
    throw new Error('cannot list the remote folder: ' + (detail === '' ? 'the device did not answer' : detail))
  }
  const entries = []
  for (const entry of parsed.entries) {
    if (entry.kind !== 'dir') continue
    const local = ensureMountDir(device.id, entry.path, options)
    entries.push({ name: entry.name, path: local, hidden: entry.name.startsWith('.') })
  }
  return {
    path: ensureMountDir(device.id, remotePath, options),
    home: '',
    crumbs: crumbsForDevice(device, remotePath, options),
    entries,
    truncated: parsed.truncated === true,
  }
}

/**
 * Decorate the live `directoryPicker` service with the remote device tree.
 *
 * @param {object|undefined} service the `ctx.directoryPicker` service.
 * @param {{store: object, runner: object, config: object, logger?: object}} deps
 * @returns {() => void} restoration.
 */
export function patchDirectoryPicker(service, { store, runner, config, logger }) {
  const options = mountOptionsOf(config)
  const treeRoot = normalizeLocal(mountRoot(options))
  const deps = { runner, config, options }
  return patchPrototypeMethod(service, 'capability', original => function capability() {
    const capability = original.call(this)
    if (capability === undefined || capability === null || capability.kind !== 'browse') {
      logger?.warn?.('dsh-remote-dev: directory picker is not the browse backend; the device rows are unavailable')
      return capability
    }
    return {
      ...capability,
      list: async (path, signal) => {
        if (typeof path === 'string' && underTree(treeRoot, normalizeLocal(path))) {
          const local = normalizeLocal(path)
          if (local.toLowerCase() === treeRoot.toLowerCase()) {
            return treeListing(await deviceRows(store, options), options)
          }
          const deviceId = deviceIdOfMount(path, options)
          const device = deviceId === undefined ? undefined : await store.get(deviceId)
          if (device === undefined) return treeListing(await deviceRows(store, options), options)
          if (device.enabled !== true) throw new Error('device "' + device.name + '" is disabled in Settings')
          const remotePath = mountToRemote(device.id, path, options) ?? '/'
          return remoteListing(device, remotePath, deps)
        }
        const listing = await capability.list(path, signal)
        if ((path === undefined || path === '') && Array.isArray(listing?.entries)) {
          const rows = await deviceRows(store, options)
          if (rows.length === 0) return listing
          if (listing.entries.some((entry) => entry?.name === DEVICES_ENTRY_NAME)) return listing
          return {
            ...listing,
            entries: [
              { name: DEVICES_ENTRY_NAME, path: ensureDir(mountRoot(options)), hidden: false },
              ...listing.entries,
            ],
          }
        }
        return listing
      },
      createDirectory: async (path, name) => {
        if (typeof path === 'string' && underTree(treeRoot, normalizeLocal(path))) {
          const deviceId = deviceIdOfMount(path, options)
          const device = deviceId === undefined ? undefined : await store.get(deviceId)
          if (device === undefined) throw new Error('choose a device row before creating a remote folder')
          const remotePath = mountToRemote(device.id, path, options) ?? '/'
          const target = remoteJoin(remotePath, name)
          const result = await runner.runDevice(device, buildMkdirScript(target), {
            timeoutMs: config.fileTimeoutMs,
          })
          if (result?.ok !== true || result?.code !== 0) {
            throw new Error('cannot create the remote folder: ' + String(result?.stderr ?? '').trim())
          }
          return ensureMountDir(device.id, target, options)
        }
        return capability.createDirectory(path, name)
      },
    }
  })
}

/** Package providing the in-app browse backend (Host half). */
export const BROWSE_BACKEND = '@deepseek-ai/dsh-host-directory-picker-browse'

/** Package providing the in-app browser dialog (Client half). */
export const BROWSE_SURFACE = '@deepseek-ai/dsh-client-ui-directory-picker-browse'

/**
 * Mount the in-app browse directory picker (backend + dialog) as loader
 * entries. A local Windows desktop otherwise resolves the adaptive chooser to
 * the OS dialog, which cannot show a remote tree.
 *
 * @param {object} loader the Loader service (`ctx.loader`).
 * @param {object|undefined} logger context logger.
 * @returns {Promise<() => Promise<void>>} unmount.
 */
export async function mountBrowsePicker(loader, logger) {
  if (loader === undefined || typeof loader.create !== 'function') {
    throw new Error('loader service is unavailable')
  }
  const ids = []
  const unmount = async () => {
    for (const id of [...ids].reverse()) {
      if (loader.store?.[id] === undefined) continue
      try {
        await loader.remove(id)
      } catch (error) {
        logger?.warn?.('dsh-remote-dev: picker entry not removed: ' + String(error?.message ?? error))
      }
    }
  }
  try {
    for (const name of [BROWSE_BACKEND, BROWSE_SURFACE]) ids.push(await loader.create({ name }))
  } catch (cause) {
    await unmount()
    throw cause
  }
  return unmount
}
