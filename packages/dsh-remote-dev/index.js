/**
 * dsh-remote-dev — Host half.
 *
 * A remote-device model (SSH and WSL are two protocols of one model), device
 * profiles stored in one JSON file, the loopback routes the Settings page and
 * the remote file browser call, and the model-facing `rd_*` tools backed by a
 * persistent shell per (agent, device).
 *
 * The SSH transport and one-shot command layer are derived from
 * `dsh-ssh-bridge`; the execution surface here is the first step of that
 * bridge's planned replacement. Zero dependencies and no build step: Node
 * built-ins and local modules only.
 *
 * @module dsh-remote-dev
 */
import { resolveConfig } from './src/config.js'
import { createDeviceStore, resolveDeviceFile } from './src/devices.js'
import { createRunner } from './src/exec.js'
import { createShellPool } from './src/shell.js'
import { createRoute } from './src/routes.js'
import { buildTools } from './src/tools.js'

/** Cordis plugin name (the loader row id is `remote-dev`). */
export const name = 'dsh-remote-dev'

/** The routes need the Host webserver; the tool registry is optional. */
export const inject = ['webServer']

/**
 * Mount the remote-device routes and tools.
 *
 * @param {object} ctx - cordis context carrying `webServer` and `tools`.
 * @param {object} [rawConfig] - the loader row's `config` block.
 */
export function apply(ctx, rawConfig) {
  let config
  try {
    config = resolveConfig(rawConfig)
  } catch (error) {
    ctx.logger?.error?.('dsh-remote-dev: ' + messageOf(error))
    return
  }

  const file = resolveDeviceFile(config, process.env)
  const store = createDeviceStore({ file, logger: ctx.logger })
  const runner = createRunner()
  const pool = createShellPool({ logger: ctx.logger })

  ctx.effect(() => () => pool.disposeAll(), 'dsh-remote-dev: persistent shells')
  ctx.on('agent/disposed', ({ agent }) => {
    if (typeof agent?.id === 'string') pool.disposeAgent(agent.id)
  })

  ctx.effect(
    () => ctx.webServer.register(createRoute({ store, runner, config })),
    'dsh-remote-dev: device and file routes',
  )

  // The tool registry is composition-optional: a headless profile without it
  // keeps the Settings page and the file browser, and simply has no rd_* tools.
  ctx.inject(['tools'], (scope) => {
    const tools = buildTools({ store, runner, pool, config })
    for (const tool of tools) {
      scope.effect(() => {
        const unregister = scope.tools.register(tool)
        return () => unregister()
      }, 'dsh-remote-dev: ' + tool.name)
    }
    ctx.logger?.info?.('dsh-remote-dev: mounted tools=' + tools.map((tool) => tool.name).join(','))
  })

  ctx.logger?.info?.('dsh-remote-dev: mounted devices=' + file)
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
