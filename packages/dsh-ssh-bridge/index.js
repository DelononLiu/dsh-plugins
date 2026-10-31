/**
 * dsh-ssh-bridge — host half (milestone 1).
 *
 * Gives every session an SSH execution surface through the system OpenSSH
 * client without starting another server and without installing anything on
 * the remote host:
 *
 *   ssh_bash   persistent bash on the remote host
 *   ssh_read   read a remote POSIX path
 *   ssh_write  write a remote POSIX path
 *   ssh_edit   read-modify-write one remote file
 *   ssh_path   mount path <-> remote POSIX path
 *   ssh_env    remote host report (distro, kernel, user, toolchain)
 *
 * Design constraints (same as the WSL bridge it grew from):
 *  - ZERO dependencies and NO build step: only Node built-ins and local modules.
 *  - Tools are registered with raw JSON Schema instead of `defineTool()`.
 *  - Registering nothing is better than failing the boot: a missing `ssh`
 *    binary is reported by the tools, never thrown from `apply()`.
 *
 * @module dsh-ssh-bridge
 */
import { resolveConfig } from './src/config.js'
import { registerPromptSection } from './src/prompt.js'
import { createShellPool } from './src/shell.js'
import { buildMountTool, buildTools } from './src/tools.js'
import { installTerminalRedirect } from './src/terminal.js'
import { buildPickerProbeTool, patchDirectoryPicker } from './src/picker.js'
import { reconcileMountDirs } from './src/reconcile.js'

/** Cordis plugin name (the loader row id is `ssh-bridge`, a separate namespace). */
export const name = 'dsh-ssh-bridge'

/** Required services: tool registry, subprocess seam and prompt registry. */
export const inject = ['tools', 'subprocess', 'systemPrompt']

/**
 * Mount the bridge.
 *
 * @param {object} ctx - cordis context carrying tools/subprocess/systemPrompt.
 * @param {object} [rawConfig] - the loader row's `config` block.
 */
export function apply(ctx, rawConfig) {
  let config
  try {
    config = resolveConfig(rawConfig)
  } catch (error) {
    ctx.logger?.error?.('dsh-ssh-bridge: ' + messageOf(error))
    return
  }
  if (process.platform !== 'win32') {
    ctx.logger?.info?.('dsh-ssh-bridge: not mounted (host platform is ' + process.platform + ')')
    return
  }
  if (config.host === '') {
    ctx.logger?.warn?.('dsh-ssh-bridge: config.host is empty; set it to a ~/.ssh/config alias or user@host')
    return
  }

  // Capture the services instead of the context: presets may deactivate a mount
  // context after apply() returns, and a late `ctx.subprocess` lookup would then
  // throw "inactive context".
  const subprocess = ctx.subprocess
  const jobs = readService(ctx, 'jobs')
  const pool = createShellPool({
    spawn: (options) => subprocess.spawn(options),
    config,
    logger: ctx.logger,
  })

  ctx.effect(() => () => pool.disposeAll(), 'dsh-ssh-bridge: shell pool')
  ctx.on('agent/disposed', ({ agent }) => {
    pool.dispose(agent, 'agent disposed')
  })

  const tools = [
    ...buildTools({ pool, config, subprocess, jobs }),
    buildMountTool({ ctx, config }),
    buildPickerProbeTool({ ctx, config, pool }),
  ]
  for (const tool of tools) {
    ctx.effect(() => {
      const unregister = ctx.tools.register(tool)
      return () => unregister()
    }, 'dsh-ssh-bridge: ' + tool.name)
  }

  // A deleted mirror directory makes its session unstartable (DSH checks the
  // session cwd). Recreate every registered mount directory best-effort; the
  // remote tree is never touched.
  try {
    const healed = reconcileMountDirs({ config, logger: ctx.logger })
    if (healed.recreated > 0) {
      ctx.logger?.info?.('dsh-ssh-bridge: recreated ' + healed.recreated + ' mount director'
        + (healed.recreated === 1 ? 'y' : 'ies'))
    }
  } catch (error) {
    ctx.logger?.warn?.('dsh-ssh-bridge: mount reconciliation skipped: ' + messageOf(error))
  }

  if (config.promptSection) {
    try {
      registerPromptSection(ctx, config)
    } catch (error) {
      ctx.logger?.warn?.('dsh-ssh-bridge: prompt section skipped: ' + messageOf(error))
    }
  }

  ctx.inject(['terminalController', 'subprocess'], (inner) => {
    inner.effect(
      () => installTerminalRedirect(inner.logger, inner.terminalController, inner.subprocess, config),
      'dsh-ssh-bridge: SSH sidebar terminals',
    )
  })

  // The in-app directory browser gains the virtual SSH tree, and the workspace
  // registry patch turns a path picked there into a real mount point.
  ctx.inject(['directoryPicker'], (inner) => {
    inner.effect(
      () => patchDirectoryPicker(inner.directoryPicker, { pool, config, logger: inner.logger }),
      'dsh-ssh-bridge: SSH rows in the directory browser',
    )
  })

  ctx.logger?.info?.(
    'dsh-ssh-bridge: mounted host=' + config.host
    + ' tools=' + tools.map((tool) => tool.name).join(','),
  )
}

/**
 * Human-readable message for an unknown thrown value.
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Read an optional service without failing the mount when it is absent.
 * @param {object} ctx
 * @param {string} name
 * @returns {object|undefined}
 */
function readService(ctx, name) {
  try {
    return ctx.get(name)
  } catch {
    return undefined
  }
}
