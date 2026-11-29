/**
 * dsh-source-control — Host half.
 *
 * Serves the Git operations behind the Source Control panel. The panel itself
 * is the Client half in `client.js`; this module only registers the
 * loopback-only HTTP routes on the Host webserver.
 *
 * @module dsh-source-control
 */
import { createRoute } from './src/route.js'
import { configureGit } from './src/git.js'

/** Cordis plugin name. */
export const name = 'dsh-source-control'

/** The routes need the Host webserver the web bundle mounts. */
export const inject = ['webServer']

/** Defaults for a row that omits config. */
const DEFAULT_CONFIG = {
  gitPath: '',
  mountHome: '',
  mountRootName: '.dsh-remote-dev',
  timeoutMs: 120000,
  maxDiffBytes: 1048576,
}

/**
 * Mount the Git routes.
 *
 * @param {object} ctx cordis context carrying `webServer`.
 * @param {object} [rawConfig] the loader row's `config` block.
 */
export function apply(ctx, rawConfig) {
  const config = { ...DEFAULT_CONFIG, ...(rawConfig ?? {}) }
  configureGit(config)
  ctx.effect(
    () => ctx.webServer.register(createRoute(config)),
    'dsh-source-control: source control routes',
  )
}
