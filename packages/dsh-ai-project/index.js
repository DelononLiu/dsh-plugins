/**
 * dsh-ai-project — a human workflow command face for AI-native projects.
 *
 * Registers `/task` on the Host command registry and, when the Host `tools`
 * service is present, the `task_list`/`task_show` model tools. Handlers read and write
 * project files only (no subprocess, no network); the command result is
 * rendered by the input box and never enters the model history. With
 * `dispatch: true`, `start` additionally starts a model turn by appending the
 * Task contract as a plugin-sourced user message.
 *
 * @module dsh-ai-project
 */

import { randomUUID } from 'node:crypto'
import { dispatchText } from './src/format.js'
import { buildTaskTools } from './src/tools.js'
import { normalizeConfig, runTaskCommand } from './src/verbs.js'

/** Cordis plugin name. */
export const name = 'dsh-ai-project'

/** The command registry must exist before `apply` runs. */
export const inject = ['commands', 'fs']

/** Shared description shown in the slash-command menu. */
const DESCRIPTION = 'Task queue in project files: define, dispatch, judge'

/** Free-form input hint; the plugin owns its own grammar after the name. */
const INPUT_HINT = 'list [human|agent|closed] | next | init [项目名] | new <标题> | show <id> | start <id> | accept <id> | reject <id> <原因>'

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
      const dispatch = config.dispatch
        ? task => {
          const agent = invocation?.agent
          if (agent === undefined || typeof agent.followup !== 'function') {
            throw new Error('当前会话没有可用的 agent.followup')
          }
          agent.followup({
            id: randomUUID(),
            role: 'user',
            content: [{ type: 'text', text: dispatchText(task) }],
            source: { kind: 'plugin', plugin: 'dsh-ai-project' },
          })
        }
        : undefined
      const cwd = invocation?.agent?.session?.header?.cwd
      return await runTaskCommand({
        rawInput: invocation?.rawInput ?? '',
        cwd,
        config,
        fs: ctx.fs,
        dispatch,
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

  // Model-facing access is a separate, explicit surface: tools enter the
  // conversation only when the model calls them; `/task` results stay UI-only.
  ctx.inject(['tools'], scope => {
    for (const tool of buildTaskTools({ config, fs: ctx.fs })) {
      scope.effect(
        () => scope.tools.register(tool),
        'dsh-ai-project: ' + tool.name,
      )
    }
  })
}
