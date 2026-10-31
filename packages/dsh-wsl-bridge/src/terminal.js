/**
 * Sidebar terminals of a WSL workspace open inside the distribution.
 *
 * DSH spawns every sidebar terminal through `subprocess.spawnTerminal({ argv,
 * cwd })` with the Session's directory as `cwd`. The terminal controller calls
 * that provider — and it calls it for any number of unrelated reasons — so the
 * redirect cannot be keyed on the spec alone: an `AsyncLocalStorage` mark is
 * raised around the controller's `spawn` call only, and the provider consults
 * it to learn that the terminal being allocated belongs to a sidebar.
 *
 * Inside that window, a `\\wsl.localhost\<distro>\<linux path>` cwd replaces the
 * Windows shell with `wsl.exe -d <distro> --cd <linux path>`: the distribution's
 * login shell, starting in the workspace. Agent tools, jobs and Windows
 * workspaces are untouched.
 *
 * @module dsh-wsl-bridge/terminal
 */

import { AsyncLocalStorage } from 'node:async_hooks'
import { parseWslUnc } from './unc.js'
import { patchMethod } from './patch.js'
import { wslExe } from './distros.js'

/** One allocation in flight: the redirect fills `wsl` when it rewrites the spec. */
const sidebarTerminal = new AsyncLocalStorage()

/**
 * Whether a launcher already targets WSL (nothing to rewrite then).
 *
 * @param {unknown} path - argv[0].
 * @returns {boolean}
 */
export function isWslLauncher(path) {
  // wsl.exe itself, or the legacy System32 bash.exe launcher (Git Bash is a Windows shell).
  return /(^|[\\/])wsl(\.exe)?$/iu.test(String(path ?? '')) || /[\\/]system32[\\/]bash\.exe$/iu.test(String(path ?? ''))
}

/**
 * Install the redirect on the live services.
 *
 * @param {object|undefined} logger - context logger.
 * @param {object|undefined} terminalController - the `ctx.terminalController` service.
 * @param {object|undefined} subprocess - the `ctx.subprocess` service.
 * @returns {() => void} restoration.
 */
export function installTerminalRedirect(logger, terminalController, subprocess) {
  if (process.platform !== 'win32') return () => {}
  if (terminalController === undefined || terminalController === null
    || subprocess === undefined || subprocess === null) return () => {}
  // Prototype methods: the controller calls `this.spawn(...)`, and every Session
  // resolves the same subprocess provider class through `agent.ctx.get('subprocess')`.
  const controllerProto = Object.getPrototypeOf(terminalController)
  const subprocessProto = Object.getPrototypeOf(subprocess)
  const restoreSpawn = patchMethod(controllerProto, 'spawn', original => async function (...args) {
    const mark = {}
    const terminal = await sidebarTerminal.run(mark, () => original.apply(this, args))
    if (mark.wsl !== undefined && terminal?.info !== undefined) {
      try {
        terminal.info = {
          ...terminal.info,
          title: `WSL · ${mark.wsl.distro}`,
          cwd: mark.wsl.path,
        }
      } catch {
        // Cosmetic only.
      }
    }
    return terminal
  })
  const restoreSpawnTerminal = patchMethod(subprocessProto, 'spawnTerminal', original => function (spec, ...rest) {
    const mark = sidebarTerminal.getStore()
    const target = mark === undefined ? undefined : parseWslUnc(spec?.cwd)
    if (mark !== undefined && target !== undefined && Array.isArray(spec.argv) && !isWslLauncher(spec.argv[0])) {
      mark.wsl = target
      spec = { ...spec, argv: [wslExe(), '-d', target.distro, '--cd', target.path] }
    }
    return original.call(this, spec, ...rest)
  })
  logger?.info?.('dsh-wsl-bridge: sidebar terminals in WSL workspaces open inside the distribution')
  return () => {
    restoreSpawnTerminal()
    restoreSpawn()
  }
}
