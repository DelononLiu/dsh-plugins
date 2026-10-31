/**
 * Sidebar terminals of an SSH workspace open on the remote host.
 *
 * DSH spawns every sidebar terminal through `subprocess.spawnTerminal({ argv,
 * cwd })` with the Session's directory as `cwd`, and the terminal controller
 * calls that provider for unrelated reasons too. An `AsyncLocalStorage` mark
 * raised around the controller's own `spawn` call distinguishes a sidebar
 * allocation; inside that window a cwd under a target's mount tree is rewritten
 * to `ssh -t <host> "cd -- <remote> && exec bash -l"`.
 *
 * @module dsh-ssh-bridge/terminal
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { patchMethod } from './patch.js'
import { buildTerminalArgv } from './ssh.js'
import { endpointOf } from './shell.js'
import { targetOfPath } from './mounts.js'

/** One allocation in flight: the redirect fills `ssh` when it rewrites the spec. */
const sidebarTerminal = new AsyncLocalStorage()

/**
 * Whether a launcher already targets the remote host (nothing to rewrite then).
 *
 * @param {unknown} path - argv[0].
 * @returns {boolean}
 */
export function isSshLauncher(path) {
  return /(^|[\\/])ssh(\.exe)?$/iu.test(String(path ?? ''))
}

/**
 * Install the redirect on the live services.
 *
 * @param {object|undefined} logger - context logger.
 * @param {object|undefined} terminalController - the `ctx.terminalController` service.
 * @param {object|undefined} subprocess - the `ctx.subprocess` service.
 * @param {object} config - resolved bridge config (endpoint facts + mount options).
 * @returns {() => void} restoration.
 */
export function installTerminalRedirect(logger, terminalController, subprocess, config) {
  if (process.platform !== 'win32') return () => {}
  if (terminalController === undefined || terminalController === null
    || subprocess === undefined || subprocess === null) return () => {}
  const controllerProto = Object.getPrototypeOf(terminalController)
  const subprocessProto = Object.getPrototypeOf(subprocess)
  const restoreSpawn = patchMethod(controllerProto, 'spawn', original => async function (...args) {
    const mark = {}
    const terminal = await sidebarTerminal.run(mark, () => original.apply(this, args))
    if (mark.ssh !== undefined && terminal?.info !== undefined) {
      try {
        terminal.info = {
          ...terminal.info,
          title: 'SSH · ' + mark.ssh.host,
          cwd: mark.ssh.remotePath,
        }
      } catch {
        // Cosmetic only.
      }
    }
    return terminal
  })
  const restoreSpawnTerminal = patchMethod(subprocessProto, 'spawnTerminal', original => function (spec, ...rest) {
    const mark = sidebarTerminal.getStore()
    if (mark === undefined) return original.call(this, spec, ...rest)
    const target = targetOfPath(spec?.cwd, config)
    if (target === undefined || !Array.isArray(spec.argv) || isSshLauncher(spec.argv[0])) {
      return original.call(this, spec, ...rest)
    }
    mark.ssh = target
    const argv = buildTerminalArgv({
      endpoint: endpointOf({ ...config, host: target.host }),
      workdir: target.remotePath,
    })
    return original.call(this, { ...spec, argv }, ...rest)
  })
  logger?.info?.('dsh-ssh-bridge: sidebar terminals of SSH workspaces open on the remote host')
  return () => {
    restoreSpawnTerminal()
    restoreSpawn()
  }
}
