/**
 * Remote workspaces carry a leading underscore in their title.
 *
 * The sidebar renders remote mounts and local checkouts the same way, so the
 * title is the one place that tells them apart. Renaming at *creation* is the
 * only reliable moment: the workspace picker creates the workspace itself (the
 * mirror path is all it needs), so wrapping the registry covers every caller
 * instead of just the plugin's own mount route.
 *
 * @module dsh-remote-dev/workspace-title
 */
import { deviceIdOfMount } from './mount.js'
import { patchPrototypeMethod } from './patch.js'

/**
 * The title one workspace should show.
 *
 * @param {unknown} path workspace path.
 * @param {{home?: string, rootName?: string}} options mount-tree options.
 * @param {unknown} title current title.
 * @returns {string|undefined} the prefixed title, or undefined when nothing changes.
 */
export function remoteTitleFor(path, options, title) {
  if (typeof path !== 'string' || path === '') return undefined
  if (deviceIdOfMount(path, options) === undefined) return undefined
  const current = typeof title === 'string' ? title : ''
  if (current === '' || current.startsWith('_')) return undefined
  return '_' + current
}

/**
 * Prefix the title of every workspace created under the mount tree.
 *
 * @param {object} registry the `workspaceRegistry` service.
 * @param {{home?: string, rootName?: string}} options mount-tree options.
 * @param {object|undefined} logger context logger.
 * @returns {() => void} restoration.
 */
export function installWorkspaceTitlePrefix(registry, options, logger) {
  if (registry === undefined || registry === null || typeof registry.create !== 'function') return () => {}
  return patchPrototypeMethod(registry, 'create', (original) => async function create(path, ...rest) {
    const created = await original.call(this, path, ...rest)
    const view = created?.workspace ?? created?.value?.workspace ?? created
    const id = typeof view?.workspaceId === 'string' ? view.workspaceId : undefined
    const entity = id !== undefined && typeof registry.get === 'function' ? registry.get(id) : undefined
    const target = entity ?? view
    if (typeof target?.setTitle !== 'function') return created
    try {
      const next = remoteTitleFor(path, options, target.title)
      if (next !== undefined) await target.setTitle(next)
    } catch (error) {
      logger?.warn?.('dsh-remote-dev: could not mark the remote workspace title: ' + String(error?.message ?? error))
    }
    return created
  })
}
