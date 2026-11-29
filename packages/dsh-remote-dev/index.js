/**
 * dsh-remote-dev — Host half.
 *
 * A remote-device model (SSH and WSL are two protocols of one model), device
 * profiles stored in one JSON file, and the loopback routes the Settings page
 * and the remote file browser call.
 *
 * Nothing in this module is a tool or a session seam yet: the first version is
 * configuration + browsing, and the execution surface (persistent shells, fs
 * and subprocess replacement) is the planned replacement for the SSH/WSL
 * bridges. The SSH transport and one-shot command layer are derived from
 * `dsh-ssh-bridge` so that migration can reuse them.
 *
 * Zero dependencies and no build step: Node built-ins and local modules only.
 *
 * @module dsh-remote-dev
 */
import { resolveConfig } from './src/config.js'
import { createDeviceStore, resolveDeviceFile } from './src/devices.js'
import { createRunner } from './src/exec.js'
import { createRoute } from './src/routes.js'

/** Cordis plugin name (the loader row id is `remote-dev`). */
export const name = 'dsh-remote-dev'

/** The routes need the Host webserver the web bundle mounts. */
export const inject = ['webServer']

/**
 * Mount the remote-device routes.
 *
 * @param {object} ctx - cordis context carrying `webServer`.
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

  ctx.effect(
    () => ctx.webServer.register(createRoute({ store, runner, config })),
    'dsh-remote-dev: device and file routes',
  )

  ctx.logger?.info?.('dsh-remote-dev: mounted devices=' + file)
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
