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
 * The dialog's home listing lists the configured devices directly; each device
 * row opens the remote HOME directory (not the device's default folder), and
 * every level below it is served from the device itself.
 *
 * @module dsh-remote-dev/picker
 */
import { appendFileSync, mkdirSync, statSync, truncateSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  deviceIdOfMount, deviceMountRoot, encodeSegment, ensureMountDir, mountRoot, mountToRemote,
} from './mount.js'
import { patchPrototypeMethod } from './patch.js'
import { base64Word, buildListScript, parseListing, remoteJoin } from './scripts.js'
import { mountOptionsOf } from './world-paths.js'
import { resolveDeviceFile } from './devices.js'

/** Label of the mount-tree root when the raw hidden directory is browsed. */
export const DEVICES_ENTRY_NAME = '远程设备'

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

/** Remote HOME per device, keyed by the connection fields. */
const deviceHomeCache = new Map()

/**
 * The remote HOME of one device, cached for the process (falls back to `/`).
 *
 * @param {object} device
 * @param {object} runner
 * @param {object} config
 * @returns {Promise<string>}
 */
export async function deviceHome(device, runner, config) {
  const key = [device.id, device.protocol, device.ssh?.host ?? '', device.wsl?.distro ?? '', device.wsl?.user ?? ''].join('|')
  const cached = deviceHomeCache.get(key)
  if (cached !== undefined) return cached
  let home = '/'
  try {
    const result = await runner.runDevice(device, 'printenv HOME', { timeoutMs: config.listTimeoutMs })
    const text = String(result?.stdout ?? '').trim()
    if (result?.ok === true && result?.code === 0 && text.startsWith('/') && !/[\r\n]/u.test(text)) {
      home = text.replace(/\/+$/u, '') || '/'
    }
  } catch {
    // keep the root fallback
  }
  deviceHomeCache.set(key, home)
  return home
}

/**
 * Breadcrumb chain of one device level; every crumb is a real mount path.
 *
 * Names are shown relative to the device HOME, so opening a device starts at
 * `[device]` instead of `[device, home, user]`.
 *
 * @param {object} device
 * @param {string} remotePath
 * @param {{home?: string, rootName?: string}} options
 * @param {string} [home] remote HOME of the device.
 * @returns {{name: string, path: string, hidden: boolean}[]}
 */
export function crumbsForDevice(device, remotePath, options, home = '/') {
  const root = deviceMountRoot(device.id, options)
  const crumbs = [{ name: device.name, path: root, hidden: false }]
  const normal = home !== '/' && remotePath !== '/' && (remotePath === home || remotePath.startsWith(home + '/'))
    ? remotePath.slice(home.length).replace(/^\/+/, '')
    : null
  const segments = remotePath === '/' ? [] : remotePath.slice(1).split('/')
  const shown = normal === null ? segments : (normal === '' ? [] : normal.split('/'))
  const skip = segments.length - shown.length
  let current = root
  let index = 0
  for (let position = 0; position < segments.length; position += 1) {
    current = join(current, encodeSegment(segments[position]))
    if (position >= skip) crumbs.push({ name: shown[index], path: current, hidden: false })
    if (position >= skip) index += 1
  }
  return crumbs
}

/**
 * The device rows: each opens the device's remote HOME directory.
 *
 * @param {object} store device store.
 * @param {{options: object, runner: object, config: object}} deps
 * @returns {Promise<object[]>} directory rows.
 */
export async function deviceRows(store, { options, runner, config }) {
  const devices = await store.list()
  const rows = []
  for (const device of devices) {
    if (device.enabled !== true) continue
    const home = await deviceHome(device, runner, config)
    rows.push({ name: device.name, path: ensureMountDir(device.id, home, options), hidden: false })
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
    crumbs: [{ name: DEVICES_ENTRY_NAME, path: root, hidden: false }],
    entries,
    truncated: false,
  }
}

/** How long the home listing waits for per-device HOME probes before falling back. */
export const DEVICE_ROWS_BUDGET_MS = 2_500

/**
 * Device rows that need no remote round-trip.
 *
 * The home listing must never wait on a device: a powered-down machine, a
 * half-open SSH connection, or a hung `wsl.exe` would otherwise keep the
 * in-app picker on its loading state. This is the fallback shape — the row
 * still opens the device, at its configured default folder (the remote HOME is
 * only a nicety of the probed row).
 *
 * @param {object} store device store.
 * @param {{home?: string, rootName?: string}} options
 * @returns {Promise<object[]>} directory rows.
 */
export async function sparseDeviceRows(store, options) {
  const devices = await store.list()
  const rows = []
  for (const device of devices) {
    if (device.enabled !== true) continue
    const remote = typeof device.defaultPath === 'string' && device.defaultPath.startsWith('/')
      ? device.defaultPath
      : '/'
    rows.push({ name: device.name, path: ensureMountDir(device.id, remote, options), hidden: false })
  }
  return rows
}

/** Hard ceiling on one picker `list` call, so a stuck stage surfaces as an error, never a spinner. */
export const LIST_DEADLINE_MS = 12_000

/**
 * Reject when one stage does not settle in time.
 *
 * The in-app picker has no cancel affordance for a request that never answers,
 * so every bounded stage ends in a verdict the dialog can show.
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} message
 * @returns {Promise<T>}
 */
export function withDeadline(promise, ms, message) {
  return new Promise((resolve, reject) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      reject(new Error(message))
    }, ms)
    if (typeof timer?.unref === 'function') timer.unref()
    const done = (fn) => (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn(value)
    }
    promise.then(done(resolve), done(reject))
  })
}

/**
 * Append-only diagnostics for the picker path (`<data dir>/picker.log`).
 *
 * The host exposes no console to the operator, so the only way to see which
 * stage a stuck listing reached is a bounded file next to the device store.
 *
 * @param {object} config resolved plugin config.
 * @returns {(line: string) => void} writer that never throws.
 */
export function pickerLog(config) {
  let file
  try {
    const resolved = resolveDeviceFile(config, process.env)
    file = resolved === undefined || resolved === '' ? undefined : join(dirname(resolved), 'picker.log')
  } catch {
    file = undefined
  }
  return (line) => {
    if (file === undefined) return
    try {
      try {
        if (statSync(file).size > 256 * 1024) truncateSync(file)
      } catch {
        // absent or unreadable: append creates it
      }
      appendFileSync(file, new Date().toISOString() + ' ' + line + '\n')
    } catch {
      // diagnostics must never break the picker
    }
  }
}

/**
 * Race one probe against a budget, resolving the fallback when it loses.
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} budgetMs
 * @param {() => T|Promise<T>} fallback
 * @returns {Promise<T>}
 */
export function withinBudget(promise, budgetMs, fallback) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      Promise.resolve(fallback()).then(resolve)
    }, budgetMs)
    if (typeof timer?.unref === 'function') timer.unref()
    const finish = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    promise.then(finish, () => finish(undefined))
  }).then((value) => (value === undefined ? fallback() : value))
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
  const home = await deviceHome(device, runner, config)
  return {
    path: ensureMountDir(device.id, remotePath, options),
    home: '',
    crumbs: crumbsForDevice(device, remotePath, options, home),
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
        const trace = pickerLog(config)
        const started = Date.now()
        trace('list start path=' + JSON.stringify(path ?? null))
        const guarded = (async () => {
          if (typeof path === 'string' && underTree(treeRoot, normalizeLocal(path))) {
            const local = normalizeLocal(path)
            if (local.toLowerCase() === treeRoot.toLowerCase()) {
              trace('branch tree-root')
              return treeListing(await deviceRows(store, deps), options)
            }
            const deviceId = deviceIdOfMount(path, options)
            const device = deviceId === undefined ? undefined : await store.get(deviceId)
            if (device === undefined) return treeListing(await deviceRows(store, deps), options)
            if (device.enabled !== true) throw new Error('device "' + device.name + '" is disabled in Settings')
            const remotePath = mountToRemote(device.id, path, options) ?? '/'
            trace('branch remote path=' + remotePath)
            return remoteListing(device, remotePath, deps)
          }
          const listing = await capability.list(path, signal)
          trace('branch host entries=' + String(Array.isArray(listing?.entries) ? listing.entries.length : -1))
          if ((path === undefined || path === '') && Array.isArray(listing?.entries)) {
            let rows
            try {
              rows = await withinBudget(
                deviceRows(store, deps),
                DEVICE_ROWS_BUDGET_MS,
                () => sparseDeviceRows(store, options),
              )
            } catch (error) {
              trace('device rows failed: ' + String(error?.message ?? error))
              return listing
            }
            trace('device rows=' + String(Array.isArray(rows) ? rows.length : -1))
            if (!Array.isArray(rows) || rows.length === 0) return listing
            const names = new Set(rows.map((row) => row.name))
            if (listing.entries.some((entry) => names.has(entry?.name))) return listing
            return { ...listing, entries: [...rows, ...listing.entries] }
          }
          return listing
        })()
        try {
          const result = await withDeadline(guarded, LIST_DEADLINE_MS, 'directory listing timed out after '
            + String(LIST_DEADLINE_MS) + 'ms')
          trace('list ok ' + String(Date.now() - started) + 'ms entries='
            + String(Array.isArray(result?.entries) ? result.entries.length : -1))
          return result
        } catch (error) {
          trace('list failed ' + String(Date.now() - started) + 'ms ' + String(error?.message ?? error))
          throw error
        }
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
