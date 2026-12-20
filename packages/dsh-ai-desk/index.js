/**
 * dsh-ai-desk — Host half.
 *
 * Serves the 项目区 state used by the sidebar section: projects → tasks →
 * linked sessions, stored in `$DSH_HOME/ai-desk/state.json`. The workbench
 * page and the sidebar section are the Client half in `client.js`.
 *
 * @module dsh-ai-desk
 */

import { createRoute } from './src/route.js'

/** Cordis plugin name. */
export const name = 'dsh-ai-desk'

/** The state API needs the Host webserver mounted by the web bundle. */
export const inject = ['webServer']

/**
 * Mount the loopback state routes.
 *
 * @param {object} ctx cordis context carrying `webServer`.
 */
export function apply(ctx) {
  ctx.effect(
    () => ctx.webServer.register(createRoute()),
    'dsh-ai-desk: 项目区 state route',
  )
}
