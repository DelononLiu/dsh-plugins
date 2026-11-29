/**
 * dsh-remote-dev — agent-preset entry (`remote-ssh` world).
 *
 * A preset mounts this module in its own scope. It registers the standard
 * `bash`, `read`, `write`, `edit`, `grep` and `glob` names against the device
 * named by the session's mount cwd, so one preset serves every device and an
 * ordinary local session keeps the host's own tools untouched.
 *
 * It deliberately provides no global services: the preset-scope tool set is the
 * mechanism that gives one session a different execution world.
 *
 * @module dsh-remote-dev/world
 */
import { resolveConfig } from './src/config.js'
import { createDeviceStore, resolveDeviceFile } from './src/devices.js'
import { createRunner } from './src/exec.js'
import { createShellPool } from './src/shell.js'
import { buildWorldTools } from './src/world-tools.js'
import { createTransportResolver } from './src/transport/index.js'

/** Cordis plugin name for this entry (the preset row id is separate). */
export const name = 'dsh-remote-dev:world'

/** Required services: the tool registry. */
export const inject = ['tools']

/**
 * Mount the remote world.
 *
 * @param {object} ctx - preset-scope cordis context.
 * @param {object} [rawConfig] - the preset row's `config` block.
 */
export function apply(ctx, rawConfig) {
  let config
  try {
    config = resolveConfig(rawConfig)
  } catch (error) {
    ctx.logger?.error?.('remote-dev world: ' + messageOf(error))
    return
  }

  const store = createDeviceStore({
    file: resolveDeviceFile(config, process.env),
    logger: ctx.logger,
  })
  /** @type {(device: object) => Promise<object>} */
  let transportFor
  const runner = createRunner({
    transportFor: (device) => transportFor(device),
    supportsSsh2: () => transportFor.supportsSsh2(),
  })
  const transport = createTransportResolver({ runner, logger: ctx.logger })
  transportFor = transport
  const pool = createShellPool({
    logger: ctx.logger,
    openShell: (device) => transport(device).then((resolved) => resolved.openShell()),
  })

  ctx.effect(() => () => pool.disposeAll(), 'remote-dev world: persistent shells')
  ctx.effect(() => () => transport.close(), 'remote-dev world: ssh2 connections')
  ctx.on('agent/disposed', ({ agent }) => {
    if (typeof agent?.id === 'string') pool.disposeAgent(agent.id)
  })

  const tools = buildWorldTools({ store, runner, pool, config })
  for (const tool of tools) {
    ctx.effect(() => {
      const unregister = ctx.tools.register(tool)
      return () => unregister()
    }, 'remote-dev world: ' + tool.name)
  }

  ctx.logger?.info?.('remote-dev world: mounted tools=' + tools.map((tool) => tool.name).join(','))
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
