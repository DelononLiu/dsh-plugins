/**
 * Reading the target a local mount path belongs to.
 *
 * A session workspace is a local directory inside a target's mount tree, so
 * every consumer (terminal redirect, tools, the mount tool) resolves the same
 * facts the same way: walk up to the directory whose parent is the mount tree
 * root, read its `.dsh-target.json`, and map the path back to the remote tree.
 *
 * @module dsh-ssh-bridge/mounts
 */

import { readFileSync, readdirSync } from 'node:fs'
import { win32 } from 'node:path'
import {
  MARKER_NAME, mountRoot, mountToRemote, parseMarker, targetRoot,
} from './mount.js'

/**
 * Mount options carried by the bridge config.
 *
 * @param {{mountHome?: string, mountRootName?: string}|undefined} config - resolved config.
 * @returns {{home?: string, rootName?: string}}
 */
export function mountOptionsOf(config) {
  return {
    ...(typeof config?.mountHome === 'string' && config.mountHome !== '' ? { home: config.mountHome } : {}),
    ...(typeof config?.mountRootName === 'string' && config.mountRootName !== '' ? { rootName: config.mountRootName } : {}),
  }
}

/**
 * The known targets discovered under the mount tree.
 *
 * @param {{mountHome?: string, mountRootName?: string}|undefined} config - resolved config.
 * @returns {{host: string, root: string}[]}
 */
export function knownTargets(config) {
  const root = mountRoot(mountOptionsOf(config))
  const entries = []
  let names = []
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
  } catch {
    return entries
  }
  for (const name of names) {
    const dir = win32.join(root, name)
    try {
      const parsed = JSON.parse(readFileSync(win32.join(dir, MARKER_NAME), 'utf8'))
      const marker = parseMarker(parsed)
      if (marker !== undefined) entries.push({ host: marker.host, root: dir })
    } catch {
      // not a target root
    }
  }
  return entries
}

/**
 * Resolve the target facts for one local path.
 *
 * @param {string} localPath - a workspace/session path on the Windows host.
 * @param {{mountHome?: string, mountRootName?: string}|undefined} config - resolved config.
 * @returns {{host: string, root: string, remotePath: string}|undefined}
 */
export function targetOfPath(localPath, config) {
  const normalized = String(localPath ?? '').replace(/\//gu, '\\').replace(/\\+$/u, '')
  if (normalized === '') return undefined
  for (const target of knownTargets(config)) {
    const inside = normalized.toLowerCase() === target.root.toLowerCase()
      || normalized.toLowerCase().startsWith(target.root.toLowerCase() + '\\')
    if (!inside) continue
    const remotePath = mountToRemote(target.host, normalized, mountOptionsOf(config))
    if (remotePath === undefined) continue
    return { ...target, remotePath }
  }
  return undefined
}

/**
 * The mount root of one explicit host, even when no marker exists yet.
 *
 * @param {string} host - SSH target.
 * @param {{mountHome?: string, mountRootName?: string}|undefined} config - resolved config.
 * @returns {string}
 */
export function rootForHost(host, config) {
  return targetRoot(host, mountOptionsOf(config))
}
