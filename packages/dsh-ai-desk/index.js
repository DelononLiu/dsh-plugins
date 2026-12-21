/**
 * dsh-ai-desk — Host half.
 *
 * Serves the 项目区 state used by the sidebar section: projects → tasks →
 * linked sessions, stored in `$DSH_HOME/ai-desk/state.json`. Also registers
 * the model-facing `handoff` tool that sends a prompt to another task's bound
 * session. The workbench page and sidebar section are Client.
 *
 * @module dsh-ai-desk
 */

import { createHandoffTool } from './src/handoff.js'
import { createRoute } from './src/route.js'
import { stateFileFromEnv } from './src/store.js'

/** Cordis plugin name. */
export const name = 'dsh-ai-desk'

/** The state API needs the web server; the handoff tool needs tools + sessionController. */
export const inject = ['webServer', 'tools', 'sessionController']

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
  ctx.effect(
    () => ctx.tools.register(createHandoffTool({
      sessionController: ctx.sessionController,
      stateFile: stateFileFromEnv(),
    })),
    'dsh-ai-desk: handoff model tool',
  )
}
