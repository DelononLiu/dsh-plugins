/**
 * dsh-ai-project — a human workflow command face for AI-native projects.
 *
 * Registers `/task` on the Host command registry. Every handler runs against
 * project files only: no model call, no subprocess, no network. The command
 * result is rendered by the input box and never enters the model history.
 *
 * @module dsh-ai-project
 */

import { normalizeConfig, runTaskCommand } from './src/verbs.js'

/** Cordis plugin name. */
export const name = 'dsh-ai-project'

/** The command registry must exist before `apply` runs. */
export const inject = ['commands', 'fs']

/** Shared description shown in the slash-command menu. */
const DESCRIPTION = 'Task queue in project files: define, dispatch, judge — no model calls'

/** Free-form input hint; the plugin owns its own grammar after the name. */
const INPUT_HINT = 'list [human|agent|closed] | next | init [项目名] | new <标题> | show <id> | claim <id> | accept <id> | reject <id> <原因>'

/**
 * Register `/task` for every composed human-command adapter.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx - context carrying `commands`.
 * @param {object} [rawConfig] - the loader row's `config` block.
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)

  const handler = async invocation => {
    try {
      const cwd = invocation?.agent?.session?.header?.cwd
      return await runTaskCommand({
        rawInput: invocation?.rawInput ?? '',
        cwd,
        config,
        fs: ctx.fs,
      })
    } catch (caught) {
      const detail = caught instanceof Error ? caught.message : String(caught)
      return { kind: 'error', text: `插件内部错误：${detail}` }
    }
  }

  ctx.effect(
    () => ctx.commands.register({
      name: 'task',
      description: DESCRIPTION,
      input: { hint: INPUT_HINT },
      handler,
    }),
    'dsh-ai-project: /task command',
  )
}
