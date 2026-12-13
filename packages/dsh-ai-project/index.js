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
import { createRoute } from './src/route.js'
import { normalizeConfig, runTaskCommand } from './src/verbs.js'

/** Cordis plugin name. */
export const name = 'dsh-ai-project'

/** The command registry must exist before `apply` runs. */
export const inject = ['commands', 'fs']

/** Shared description shown in the slash-command menu. */
const DESCRIPTION = 'Task queue in project files: define, dispatch, judge'

/** Free-form input hint; the plugin owns its own grammar after the name. */
const INPUT_HINT = 'list [human|agent|closed] | next | init [项目名] | new <标题> | show <id> | check <id> | migrate | submit <id> | review <id> | approve <id> | return <id> <原因> | start <id> | close <id> | accept <id> | reject <id> <原因>'

/** Flatten the final assistant blocks of a subagent result. */
function resultText(result) {
  const text = (result?.output ?? [])
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
  return text === '' ? (result?.diagnostic ?? '') : text
}

/** Tell the parent session that its Task subagent settled. */
async function notifyTaskResult(parent, task, runId, result) {
  if (parent === undefined || typeof parent.followup !== 'function') return
  const body = resultText(result).slice(0, 8000)
  const failed = result?.stopReason !== 'completed'
  const text = [
    `<task_result id="${task.id}" session="${runId}" stop="${String(result?.stopReason ?? 'unknown')}">`,
    `任务：${task.title}`,
    failed ? '子 Agent 未正常完成。' : '子 Agent 已完成，等待人判定。',
    ...(body === '' ? [] : ['', body]),
    '',
    `请用 /task show ${task.id} 核对；如果 turn 仍是 agent，先补执行记录/改回 human，再 accept 或 reject。`,
    '</task_result>',
  ].join('\n')
  try {
    parent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'plugin:dsh-ai-project' },
    })
  } catch {
    // The parent may have been closed while the child ran; the Task file still
    // carries the durable hand-back for the next open.
  }
}

/**
 * Start a one-shot subagent for this Task. The parent receives a plugin message
 * with the run result when it settles; no separate normal session is created.
 */
async function startTaskSubagent(ctx, invocation, task, config) {
  const parent = invocation?.agent
  if (parent === undefined || typeof parent.followup !== 'function') {
    throw new Error('当前命令没有所属会话')
  }
  const subagents = readService(ctx, 'subagents')
  if (subagents === undefined || (typeof subagents.start !== 'function'
    && typeof subagents.startContinuable !== 'function')) {
    throw new Error('Host subagents 服务不可用，无法启动子 Agent')
  }
  const title = `[task] ${task.title}`.slice(0, 80)
  const signal = new AbortController().signal
  // Prefer a durable worker so a return/rework can reach the same child. The
  // continuable child reports back through task_submit, not run.result.
  if (typeof subagents.startContinuable === 'function') {
    const started = await subagents.startContinuable({
      provider: config.subagentProvider,
      label: title,
      request: { parent, prompt: [{ type: 'text', text: dispatchText(task) }] },
      signal,
    })
    return { mode: 'subagent', sessionId: started.childId, title }
  }
  const run = await subagents.start(config.subagentProvider, {
    parent,
    prompt: [{ type: 'text', text: dispatchText(task) }],
    signal,
    label: title,
  })
  void (async () => {
    let result
    try {
      result = await run.result
    } catch (error) {
      result = { output: [], stopReason: 'error', diagnostic: error instanceof Error ? error.message : String(error) }
    }
    try { await run.dispose() } catch { /* disposal is best-effort */ }
    await notifyTaskResult(parent, task, run.id, result)
  })()
  return { mode: 'subagent', sessionId: run.id, title }
}

/** Build the plugin-sourced model message for one started Task. */
function dispatchMessage(task) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: dispatchText(task) }],
    // V4 sources are producer-owned: the bare 'plugin' kind is retired.
    source: { kind: 'plugin:dsh-ai-project' },
  }
}

/** Read an optional Host service without failing when the composition lacks it. */
function readService(ctx, name) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : undefined
  } catch {
    return undefined
  }
}

/** Current Agent preset, from the Session projection first and the header fallback. */
function currentPreset(ctx, session) {
  const projections = readService(ctx, 'sessionProjections')
  try {
    const projected = projections?.stateOf?.(session, 'agentPreset')
    if (typeof projected === 'string' && projected !== '') return projected
  } catch {
    // The projection capability is optional; the header is the creation fact.
  }
  return typeof session?.header?.agentPreset === 'string' ? session.header.agentPreset : undefined
}

/**
 * Create or reuse the Task's own session in the current workspace and start it.
 * No client navigation: the session is attached to the workspace; the human
 * opens it from the sidebar when needed.
 */
async function startTaskSession(ctx, invocation, task) {
  const agent = invocation?.agent
  const session = agent?.session
  if (session === undefined) throw new Error('当前命令没有所属会话')
  if (typeof agent.followup !== 'function') throw new Error('当前会话没有可用的 agent.followup')

  const agents = readService(ctx, 'agents')
  if (agents === undefined || typeof agents.get !== 'function') {
    throw new Error('Host agents 服务不可用，无法创建任务会话')
  }

  // Reuse the Task's existing live session; one Task owns one session.
  if (typeof task.session === 'string' && task.session !== '') {
    const existing = agents.get(task.session)
    if (existing !== undefined && typeof existing.followup === 'function') {
      existing.followup(dispatchMessage(task))
      return { mode: 'session', sessionId: task.session, title: `[task] ${task.title}` }
    }
  }

  const sessionController = readService(ctx, 'sessionController')
  if (sessionController === undefined || typeof sessionController.create !== 'function') {
    throw new Error('Host sessionController 服务不可用，无法创建任务会话')
  }
  const registry = readService(ctx, 'workspaceRegistry')
  let workspace
  if (registry !== undefined && typeof registry.list === 'function') {
    const workspaces = registry.list()
    workspace = workspaces.find(candidate => Array.isArray(candidate.sessionIds)
      && candidate.sessionIds.includes(session.id))
      ?? workspaces.find(candidate => candidate.path === session.header?.cwd)
  }
  if (workspace === undefined) {
    throw new Error('当前会话未关联 workspace；无法在“当前工作区”创建任务会话')
  }

  const preset = currentPreset(ctx, session)
  const created = await sessionController.create({
    workspaceId: workspace.id,
    ...(preset === undefined ? {} : { agentPreset: preset }),
  })
  const sessionId = created?.sessionId
  if (typeof sessionId !== 'string' || sessionId === '') {
    throw new Error('sessionController.create 未返回 sessionId')
  }
  const createdAgent = agents.get(sessionId)
  if (createdAgent === undefined || typeof createdAgent.followup !== 'function') {
    throw new Error('新会话已创建但 agent 尚未就绪')
  }
  const title = `[task] ${task.title}`.slice(0, 80)
  try {
    await sessionController.rename?.({ sessionId, title })
  } catch {
    // The title is cosmetic; the task has already been dispatched.
  }
  createdAgent.followup(dispatchMessage(task))
  return { mode: 'session', sessionId, title }
}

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
      const dispatch = config.dispatchMode === 'off'
        ? undefined
        : config.dispatchMode === 'subagent'
          ? task => startTaskSubagent(ctx, invocation, task, config)
          : config.dispatchMode === 'session'
            ? task => startTaskSession(ctx, invocation, task)
            : task => {
            const agent = invocation?.agent
            if (agent === undefined || typeof agent.followup !== 'function') {
              throw new Error('当前会话没有可用的 agent.followup')
            }
            agent.followup(dispatchMessage(task))
            return { mode: 'current' }
          }
      const cwd = invocation?.agent?.session?.header?.cwd
      const resumeWorker = async (task, reason) => {
        if (task.session === '') return
        const subagents = readService(ctx, 'subagents')
        if (subagents === undefined || typeof subagents.sendMessage !== 'function') {
          throw new Error('Host subagents.sendMessage 不可用')
        }
        await subagents.sendMessage(invocation.agent, task.session, [
          { type: 'text', text: `Task ${task.id} 被打回：${reason}
请修复后重新 task_submit。` },
        ], { signal: new AbortController().signal })
      }
      return await runTaskCommand({
        rawInput: invocation?.rawInput ?? '',
        cwd,
        config,
        fs: ctx.fs,
        dispatch,
        resumeWorker,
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

  // Direct commands mirror `/task list` and `/task show`; they stay UI-only.
  const direct = (verb) => async invocation => {
    try {
      const rest = String(invocation?.rawInput ?? '').trim()
      const cwd = invocation?.agent?.session?.header?.cwd
      return await runTaskCommand({
        rawInput: rest === '' ? verb : `${verb} ${rest}`,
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
      name: 'task_list',
      description: 'List Tasks in the current project queue',
      input: { hint: '[human|agent|closed|all]' },
      handler: direct('list'),
    }),
    'dsh-ai-project: /task_list command',
  )
  ctx.effect(
    () => ctx.commands.register({
      name: 'task_show',
      description: 'Show one Task contract by exact id',
      input: { hint: '<id>' },
      handler: direct('show'),
    }),
    'dsh-ai-project: /task_show command',
  )

  // Model-facing access is a separate, explicit surface: tools enter the
  // conversation only when the model calls them; `/task` results stay UI-only.
  ctx.inject(['tools'], scope => {
    for (const tool of buildTaskTools({
      config,
      fs: ctx.fs,
      shell: readService(ctx, 'shell'),
      agents: readService(ctx, 'agents'),
    })) {
      scope.effect(
        () => scope.tools.register(tool),
        'dsh-ai-project: ' + tool.name,
      )
    }
  })

  // The read-only Task Operations client asks this loopback route for the
  // normalized list/detail; actions go through the existing Host commands.
  ctx.inject(['webServer'], scope => {
    scope.effect(
      () => scope.webServer.register(createRoute({ config, fs: ctx.fs })),
      'dsh-ai-project: Task Operations routes',
    )
  })
}
