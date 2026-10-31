/**
 * Mounting a remote directory as a DSH workspace.
 *
 * DSH validates a workspace path with `stat`, so the remote tree is mirrored
 * into a real local directory first (`<home>\.dsh-ssh\ssh-<host>\<path>`),
 * tagged with a marker at the target root. Registering that directory through
 * the host's workspace registry then gives the operator an ordinary workspace
 * whose sessions run in the SSH world.
 *
 * @module dsh-ssh-bridge/workspace-service
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { win32 } from 'node:path'
import {
  MARKER_NAME, markerFor, normalizeRemote, remoteToMount, targetRoot,
} from './mount.js'
import { mountOptionsOf } from './mounts.js'

/**
 * Create (idempotently) the local mount tree for one remote directory.
 *
 * @param {{host: string, mountHome?: string, mountRootName?: string}} config - resolved config.
 * @param {string} remotePath - remote absolute POSIX path.
 * @returns {{mountPath: string, root: string, markerPath: string, remotePath: string}}
 */
export function prepareMount(config, remotePath) {
  const host = typeof config?.host === 'string' ? config.host : ''
  if (host === '') throw new Error('config.host is empty: set it to a ~/.ssh/config alias')
  const normalized = normalizeRemote(remotePath)
  const root = targetRoot(host, mountOptionsOf(config))
  const mountPath = remoteToMount(host, normalized, mountOptionsOf(config))
  mkdirSync(root, { recursive: true })
  mkdirSync(mountPath, { recursive: true })
  const markerPath = win32.join(root, MARKER_NAME)
  if (!existsSync(markerPath)) {
    writeFileSync(markerPath, JSON.stringify(markerFor(host), null, 2) + '\n', 'utf8')
  }
  return { mountPath, root, markerPath, remotePath: normalized }
}

/**
 * Register the mount as a Workspace through the host registry when available.
 *
 * @param {object} ctx - cordis context (for the workspace registry lookup).
 * @param {{host: string, mountHome?: string, mountRootName?: string}} config - resolved config.
 * @param {string} remotePath - remote absolute POSIX path.
 * @returns {Promise<{mountPath: string, remotePath: string, workspaceId: string|undefined, registered: boolean, note: string|undefined}>}
 */
export async function mountWorkspace(ctx, config, remotePath) {
  const prepared = prepareMount(config, remotePath)
  const registry = readService(ctx, 'workspaceRegistry')
  if (registry === undefined || typeof registry !== 'function' && typeof registry.create !== 'function') {
    return {
      ...prepared,
      workspaceId: undefined,
      registered: false,
      note: 'the workspace registry is unavailable; add "' + prepared.mountPath + '" as a workspace manually',
    }
  }
  const created = await registry.create(prepared.mountPath)
  const workspace = created?.workspace ?? created?.value?.workspace ?? created
  const workspaceId = typeof workspace?.workspaceId === 'string' ? workspace.workspaceId : undefined
  return { ...prepared, workspaceId, registered: true, note: undefined }
}

/**
 * Read an optional service without failing the caller when it is absent.
 *
 * @param {object} ctx - cordis context.
 * @param {string} name - service name.
 * @returns {object|undefined}
 */
function readService(ctx, name) {
  try {
    if (typeof ctx?.get === 'function') return ctx.get(name)
    return ctx?.[name]
  } catch {
    return undefined
  }
}
