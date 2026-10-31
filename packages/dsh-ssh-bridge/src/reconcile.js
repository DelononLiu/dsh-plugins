/**
 * Recreating the local mount directories of registered SSH workspaces.
 *
 * DSH refuses to start a turn when the session cwd does not exist, and the cwd
 * of an SSH session is its mount directory. Deleting the mirror (which is safe
 * for the remote tree — it is only a mirror) therefore breaks those sessions
 * until the directory is back. This module puts it back on mount: every
 * registered workspace under the target's mount root is recreated, and the
 * target marker is restored when the whole tree was wiped.
 *
 * @module dsh-ssh-bridge/reconcile
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { win32 } from 'node:path'
import { MARKER_NAME, markerFor, targetRoot } from './mount.js'
import { mountOptionsOf } from './mounts.js'

/**
 * The durable workspace registry file of the running DSH home.
 *
 * @param {NodeJS.ProcessEnv} [env] - process environment.
 * @returns {string|undefined}
 */
export function workspaceStorePath(env = process.env) {
  const home = env.USERPROFILE ?? env.HOME ?? ''
  return home === '' ? undefined : win32.join(home, '.dsh', 'storages', 'workspace.json')
}

/**
 * Workspace paths recorded in one registry store.
 *
 * @param {unknown} store - parsed `workspace.json`.
 * @returns {string[]}
 */
export function registeredWorkspacePaths(store) {
  const workspaces = store?.tables?.workspaces
  if (workspaces === undefined || workspaces === null || typeof workspaces !== 'object') return []
  const paths = []
  for (const row of Object.values(workspaces)) {
    if (row !== null && typeof row === 'object' && typeof row.path === 'string' && row.path !== '') {
      paths.push(row.path)
    }
  }
  return paths
}

/**
 * Recreate every missing mount directory of this target, plus its marker.
 *
 * @param {{config: object, storePath?: string, logger?: object}} options - config, registry path, logger.
 * @returns {{checked: number, recreated: number, storeRead: boolean}}
 */
export function reconcileMountDirs({ config, storePath = workspaceStorePath(), logger }) {
  const host = typeof config?.host === 'string' ? config.host : ''
  if (host === '') return { checked: 0, recreated: 0, storeRead: false }
  if (storePath === undefined) return { checked: 0, recreated: 0, storeRead: false }
  let store
  try {
    store = JSON.parse(readFileSync(storePath, 'utf8'))
  } catch {
    return { checked: 0, recreated: 0, storeRead: false }
  }
  const options = mountOptionsOf(config)
  const root = targetRoot(host, options)
  const rootKey = root.toLowerCase()
  const prefix = rootKey + '\\'
  let checked = 0
  let recreated = 0
  for (const path of registeredWorkspacePaths(store)) {
    const key = String(path).replace(/\//gu, '\\').replace(/\\+$/u, '').toLowerCase()
    if (key !== rootKey && !key.startsWith(prefix)) continue
    checked += 1
    try {
      mkdirSync(root, { recursive: true })
      const marker = win32.join(root, MARKER_NAME)
      if (!existsSync(marker)) {
        writeFileSync(marker, JSON.stringify(markerFor(host), null, 2) + '\n', 'utf8')
      }
      if (!existsSync(path)) {
        mkdirSync(path, { recursive: true })
        recreated += 1
        logger?.info?.('dsh-ssh-bridge: recreated mount directory ' + path)
      }
    } catch (error) {
      logger?.warn?.('dsh-ssh-bridge: could not recreate ' + path + ': ' + String(error?.message ?? error))
    }
  }
  return { checked, recreated, storeRead: true }
}
