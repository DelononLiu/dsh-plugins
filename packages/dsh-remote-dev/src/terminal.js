/**
 * Sidebar terminals of a remote-dev workspace open on the remote device.
 *
 * DSH spawns every sidebar terminal through `subprocess.spawnTerminal({ argv,
 * cwd })` with the session's directory as `cwd`. A `cwd` under a device's mount
 * root asks for a terminal **in that workspace**:
 *
 * - ssh2 transport → the channel itself is the PTY (`exec … { pty }`), so the
 *   handle is returned directly and no local process is involved;
 * - system transport → the argv is rewritten to an `ssh`/`wsl.exe` child process
 *   started in the remote directory, exactly as before.
 *
 * Patching the provider's prototype (instead of the controller's `spawn`) keeps
 * every terminal allocation covered, including ones the controller spawns for
 * reasons other than the sidebar button: a terminal opened in a remote workspace
 * is remote either way.
 *
 * @module dsh-remote-dev/terminal
 */
import { buildDeviceTerminalArgv } from './exec.js'
import { deviceIdOfMount, mountToRemote } from './mount.js'
import { mountOptionsOf } from './world-paths.js'
import { patchPrototypeMethod } from './patch.js'

/** Whether a launcher already targets a remote shell (nothing to rewrite then). */
export function isRemoteLauncher(value) {
  return /(^|[\\/])(ssh|wsl)(\.exe)?$/iu.test(String(value ?? ''))
}

/**
 * Install the terminal redirect on the live subprocess provider.
 *
 * @param {object|undefined} logger - context logger.
 * @param {object|undefined} terminalController - the `ctx.terminalController` service (unused, kept for symmetry).
 * @param {object|undefined} subprocess - the `ctx.subprocess` service.
 * @param {{store: object, config: object, transportFor?: (device: object) => Promise<object>}} deps
 * @returns {() => void} restoration.
 */
export function installTerminalRedirect(logger, terminalController, subprocess, deps) {
  if (subprocess === undefined || subprocess === null) return () => {}
  return patchPrototypeMethod(subprocess, 'spawnTerminal', (original) => async function spawnTerminal(spec, ...rest) {
    const target = await resolveTerminalTarget(deps, spec?.cwd)
    if (target === undefined) return original.call(this, spec, ...rest)
    if (typeof deps.transportFor === 'function') {
      try {
        const transport = await deps.transportFor(target.device)
        if (transport?.kind === 'ssh2' && typeof transport.openTerminal === 'function') {
          logger?.info?.('dsh-remote-dev: terminal for ' + target.device.name + ' opens on '
            + target.remotePath + ' (ssh2 pty)')
          return await transport.openTerminal({
            cols: spec?.cols,
            rows: spec?.rows,
            term: spec?.terminalType,
            workdir: target.remotePath,
          })
        }
      } catch (error) {
        logger?.warn?.('dsh-remote-dev: ssh2 terminal failed (' + messageOf(error) + '); falling back to the system client')
      }
    }
    if (!Array.isArray(spec?.argv) || isRemoteLauncher(spec.argv[0])) {
      return original.call(this, spec, ...rest)
    }
    try {
      const argv = buildDeviceTerminalArgv(target.device, target.remotePath)
      logger?.info?.('dsh-remote-dev: terminal for ' + target.device.name + ' opens on ' + target.remotePath)
      return original.call(this, { ...spec, argv }, ...rest)
    } catch (error) {
      logger?.warn?.('dsh-remote-dev: terminal redirect failed: ' + messageOf(error))
      return original.call(this, spec, ...rest)
    }
  })
}

/**
 * Resolve one terminal cwd to a device and its remote directory.
 *
 * @param {{store: object, config: object}} deps
 * @param {unknown} cwd
 * @returns {Promise<{device: object, remotePath: string}|undefined>}
 */
export async function resolveTerminalTarget(deps, cwd) {
  if (typeof cwd !== 'string' || cwd === '') return undefined
  const options = mountOptionsOf(deps.config)
  const deviceId = deviceIdOfMount(cwd, options)
  if (deviceId === undefined) return undefined
  let device
  try {
    device = await deps.store.get(deviceId)
  } catch {
    return undefined
  }
  if (device === undefined || device.enabled !== true) return undefined
  const remotePath = mountToRemote(deviceId, cwd, options)
  if (remotePath === undefined) return undefined
  return { device, remotePath }
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
