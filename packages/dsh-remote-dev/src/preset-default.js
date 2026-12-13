/**
 * New sessions on a mount workspace start in the Remote preset.
 *
 * The preset is chosen when the Session is created, which is the only moment
 * that is both early (the mode chip reads it, the first turn already runs
 * remote) and aware of the workspace. Doing it on the Host covers every caller:
 * the hero's New Session, an adopted blank Session, a programmatic create.
 *
 * @module dsh-remote-dev/preset-default
 */
import { deviceIdOfMount } from './mount.js'
import { patchPrototypeMethod } from './patch.js'

/** Preset id this package ships for remote sessions. */
export const WORLD_PRESET = 'remote-ssh'

/**
 * Add the Remote preset to one create request when it names a mount workspace.
 *
 * An explicit `agentPreset` always wins: the operator picked a mode, and this
 * rule only fills the default that would otherwise be the deployment default.
 *
 * @param {object|undefined} registry the `workspaceRegistry` service.
 * @param {object} request session-create request (workspaceId or cwd).
 * @param {{home?: string, rootName?: string}} options mount-tree options.
 * @param {string} [presetId] preset to inject.
 * @returns {object} the request, possibly with `agentPreset`.
 */
export function remotePresetRequest(registry, request, options, presetId = WORLD_PRESET) {
  if (request === undefined || request === null || typeof request !== 'object') return request
  if (typeof request.agentPreset === 'string' && request.agentPreset !== '') return request
  let path
  if (typeof request.workspaceId === 'string' && request.workspaceId !== '') {
    const workspace = typeof registry?.get === 'function' ? registry.get(request.workspaceId) : undefined
    path = workspace?.path
  } else if (typeof request.cwd === 'string') {
    path = request.cwd
  }
  if (typeof path !== 'string' || path === '') return request
  if (deviceIdOfMount(path, options) === undefined) return request
  return { ...request, agentPreset: presetId }
}

/**
 * Make every mount-workspace Session start in the Remote preset.
 *
 * @param {object|undefined} sessionController the `sessionController` service.
 * @param {object|undefined} registry the `workspaceRegistry` service.
 * @param {{home?: string, rootName?: string}} options mount-tree options.
 * @param {object|undefined} logger context logger.
 * @returns {() => void} restoration.
 */
export function installRemotePresetDefault(sessionController, registry, options, logger) {
  if (sessionController === undefined || sessionController === null || typeof sessionController.create !== 'function') {
    return () => {}
  }
  return patchPrototypeMethod(sessionController, 'create', (original) => async function create(request, ...rest) {
    let next = request
    try {
      next = remotePresetRequest(registry, request, options)
    } catch (error) {
      logger?.warn?.('dsh-remote-dev: remote preset default skipped: ' + String(error?.message ?? error))
    }
    return original.call(this, next, ...rest)
  })
}
