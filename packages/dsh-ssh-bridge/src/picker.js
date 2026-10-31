/**
 * SSH rows in the in-app directory browser — real mount paths, not virtual ones.
 *
 * DSH opens a picked directory by `realpath`/`stat`, so the browser must hand
 * back paths that exist. Every SSH level is therefore mirrored into the mount
 * tree while it is listed: the row for `/home/me/Code` IS
 * `C:\Users\me\.dsh-ssh\ssh-<host>\home\me\Code`, and the directory is created
 * on disk at listing time. Picking it then needs no translation at all — DSH
 * registers the mount path, which is a real workspace.
 *
 * Below the mount tree root the listing is served over SSH; everything else is
 * left to the capability that already owns the dialog.
 *
 * @module dsh-ssh-bridge/picker
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { win32 } from 'node:path'
import {
  MARKER_NAME, encodeSegment, markerFor, mountRoot, mountToRemote, remoteToMount, targetRoot,
} from './mount.js'
import { mountOptionsOf } from './mounts.js'
import { patchPrototypeMethod } from './patch.js'
import { quote } from './ssh.js'

/** Label of the row injected into the home listing. */
export const SSH_ENTRY_NAME = 'SSH（远程主机）'

/**
 * The remote directory-listing command: child directory names, one per line.
 *
 * @param {string} remotePath - remote directory to list.
 * @returns {string}
 */
export function listCommand(remotePath) {
  return 'cd -- ' + quote(remotePath) + ' || exit 1'
    + "; find . -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sed 's|^\\./||' | LC_ALL=C sort"
}

/**
 * Directory child names from one listing result.
 *
 * @param {{exitCode?: number, stdout?: string}|undefined} result - one-shot result.
 * @returns {string[]}
 */
export function parseListing(result) {
  if (result === undefined || result === null || result.exitCode !== 0) return []
  return String(result.stdout ?? '')
    .split(/\r?\n/u)
    .map(line => line.trim())
    .filter(name => name !== '' && !name.includes('/') && !name.includes('\\'))
}

/**
 * Windows-path normalization used for containment checks.
 *
 * @param {unknown} value - candidate path.
 * @returns {string}
 */
function normalizeLocal(value) {
  return String(value ?? '').replace(/\//gu, '\\').replace(/\\+$/u, '')
}

/**
 * Whether `path` is the mount tree root or lives under it.
 *
 * @param {string} treeRoot - normalized mount tree root.
 * @param {string} path - normalized candidate.
 * @returns {boolean}
 */
function underTree(treeRoot, path) {
  const root = treeRoot.toLowerCase()
  const value = path.toLowerCase()
  return value === root || value.startsWith(root + '\\')
}

/**
 * Create one local directory (recursively) and return it.
 *
 * @param {string} dir - directory to create.
 * @returns {string}
 */
function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * The target root with its marker, created if missing.
 *
 * @param {string} host - SSH target.
 * @param {{home?: string, rootName?: string}} options - mount options.
 * @returns {string}
 */
function ensureTargetRoot(host, options) {
  const root = ensureDir(targetRoot(host, options))
  const marker = win32.join(root, MARKER_NAME)
  if (!existsSync(marker)) {
    writeFileSync(marker, JSON.stringify(markerFor(host), null, 2) + '\n', 'utf8')
  }
  return root
}

/**
 * Breadcrumb chain of one remote level, every crumb a real mount path.
 *
 * @param {string} host - SSH target.
 * @param {string} remotePath - remote directory.
 * @param {{home?: string, rootName?: string}} options - mount options.
 * @returns {{name: string, path: string, hidden: boolean}[]}
 */
export function crumbsFor(host, remotePath, options) {
  const treeRoot = mountRoot(options)
  const root = targetRoot(host, options)
  const crumbs = [
    { name: 'SSH', path: treeRoot, hidden: false },
    { name: host, path: root, hidden: false },
  ]
  const segments = remotePath === '/' ? [] : remotePath.slice(1).split('/')
  let current = root
  for (const segment of segments) {
    current = win32.join(current, encodeSegment(segment))
    crumbs.push({ name: segment, path: current, hidden: false })
  }
  return crumbs
}

/**
 * List one remote directory, mirroring it into the mount tree.
 *
 * @param {string} host - SSH target.
 * @param {string} remotePath - remote directory.
 * @param {{runOnce: Function}} pool - the shell pool.
 * @param {{fileTimeoutMs: number}} config - resolved config.
 * @param {{home?: string, rootName?: string}} options - mount options.
 * @returns {Promise<object>} DirectoryListing over mount paths.
 */
export async function remoteListing(host, remotePath, pool, config, options) {
  let result
  try {
    result = await pool.runOnce({ command: listCommand(remotePath), timeoutMs: config.fileTimeoutMs })
  } catch {
    result = undefined
  }
  const entries = parseListing(result).map((name) => {
    const remote = remotePath === '/' ? '/' + name : remotePath + '/' + name
    const local = ensureDir(remoteToMount(host, remote, options))
    return { name, path: local, hidden: name.startsWith('.') }
  })
  return {
    path: remoteToMount(host, remotePath, options),
    home: '',
    crumbs: crumbsFor(host, remotePath, options),
    entries,
    truncated: false,
  }
}

/**
 * The level listing the configured targets (the mount tree root).
 *
 * @param {string} host - SSH target.
 * @param {{home?: string, rootName?: string}} options - mount options.
 * @returns {object} DirectoryListing
 */
export function treeListing(host, options) {
  const treeRoot = ensureDir(mountRoot(options))
  const entries = host === ''
    ? []
    : [{ name: host, path: ensureTargetRoot(host, options), hidden: false }]
  return {
    path: treeRoot,
    home: '',
    crumbs: [{ name: 'SSH', path: treeRoot, hidden: false }],
    entries,
    truncated: false,
  }
}

/**
 * Prepend the SSH row to one home-level listing. Idempotent by LABEL: the
 * mount tree lives inside the operator's home, so its directory can appear as a
 * perfectly ordinary row with exactly the path the SSH row uses.
 *
 * @param {object[]} entries - the original entries.
 * @param {string} rowPath - the real directory the row opens (the target root).
 * @returns {object[]}
 */
export function withSshRootEntry(entries, rowPath) {
  if (!Array.isArray(entries)) return entries
  if (entries.some(entry => entry?.name === SSH_ENTRY_NAME)) return entries
  return [{ name: SSH_ENTRY_NAME, path: rowPath, hidden: false }, ...entries]
}

/**
 * Decorate the live `directoryPicker` service with the SSH mount tree.
 *
 * @param {object|undefined} service - the `ctx.directoryPicker` service.
 * @param {{pool: object, config: object, logger?: object}} deps - pool, config and logger.
 * @returns {() => void} restoration.
 */
export function patchDirectoryPicker(service, { pool, config, logger }) {
  const options = mountOptionsOf(config)
  const host = typeof config?.host === 'string' ? config.host : ''
  const treeRoot = normalizeLocal(mountRoot(options))
  return patchPrototypeMethod(service, 'capability', original => function capability() {
    const capability = original.call(this)
    if (capability === undefined || capability === null || capability.kind !== 'browse') {
      logger?.warn?.('dsh-ssh-bridge: directory picker is not the browse backend; the SSH rows are unavailable')
      return capability
    }
    return {
      ...capability,
      list: async (path, signal) => {
        if (typeof path === 'string' && underTree(treeRoot, normalizeLocal(path))) {
          const target = ensureTargetRoot(host, options)
          if (normalizeLocal(path).toLowerCase() === treeRoot.toLowerCase()) return treeListing(host, options)
          const remotePath = mountToRemote(host, path, options)
          if (remotePath === undefined) {
            return treeListing(host, options)
          }
          if (normalizeLocal(path).toLowerCase() === target.toLowerCase()) {
            return remoteListing(host, '/', pool, config, options)
          }
          return remoteListing(host, remotePath, pool, config, options)
        }
        const listing = await capability.list(path, signal)
        if (path === undefined || path === '') {
          const rowPath = ensureTargetRoot(host, options)
          return { ...listing, entries: withSshRootEntry(listing.entries, rowPath) }
        }
        return listing
      },
      createDirectory: async (path, name) => {
        if (typeof path === 'string' && underTree(treeRoot, normalizeLocal(path))) {
          const remotePath = mountToRemote(host, path, options) ?? '/'
          const target = remotePath === '/' ? '/' + name : remotePath + '/' + name
          const result = await pool.runOnce({
            command: 'mkdir -p -- ' + quote(target),
            timeoutMs: config.fileTimeoutMs,
          })
          if (result?.exitCode !== 0) {
            throw new Error('cannot create the remote folder: ' + String(result?.stderr ?? '').trim())
          }
          return ensureDir(remoteToMount(host, target, options))
        }
        return capability.createDirectory(path, name)
      },
    }
  })
}

/**
 * Diagnostic tool: report the directory-picker backend and re-apply the SSH
 * decoration if the boot-time patch did not land.
 *
 * @param {{ctx: object, config: object, pool: object}} deps - host context, config and pool.
 * @returns {object}
 */
export function buildPickerProbeTool({ ctx, config, pool }) {
  return {
    name: 'ssh_picker_probe',
    description: [
      'Diagnose the SSH rows of the Add-workspace dialog.',
      'Reports which directory-picker backend is mounted and the home-level rows,',
      'and re-applies the SSH decoration when the boot-time patch did not land',
      '(so the dialog gains the SSH row without another restart).',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { description: { type: 'string', description: 'Short human label for this call.' } },
      required: ['description'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
      render: (_args, value) => [{ type: 'text', text: String(value.text ?? '') }],
    },
    isConcurrencySafe: () => true,
    async execute() {
      const lines = []
      let service
      try {
        service = typeof ctx.get === 'function' ? ctx.get('directoryPicker') : undefined
      } catch {
        service = undefined
      }
      if (service === undefined || service === null) {
        return { text: 'directoryPicker service: ABSENT (no in-app dialog is mounted)' }
      }
      lines.push('directoryPicker service: present')
      let kind = 'unknown'
      try {
        kind = service.capability?.()?.kind ?? 'unknown'
      } catch (error) {
        lines.push('capability() failed: ' + String(error?.message ?? error))
      }
      lines.push('backend: ' + kind)
      let reapply = 'skipped'
      try {
        patchDirectoryPicker(service, { pool, config, logger: ctx.logger })
        reapply = 'applied'
      } catch (error) {
        reapply = 'failed: ' + String(error?.message ?? error)
      }
      lines.push('ssh decoration: ' + reapply)
      try {
        const capability = service.capability()
        if (capability?.kind === 'browse' && typeof capability.list === 'function') {
          const listing = await capability.list(undefined)
          lines.push('home rows: ' + (listing.entries ?? []).map(entry => entry.name).join(' | '))
        }
      } catch (error) {
        lines.push('home listing failed: ' + String(error?.message ?? error))
      }
      return { text: lines.join('\n') }
    },
  }
}
