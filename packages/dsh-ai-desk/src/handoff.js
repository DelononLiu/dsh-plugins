/**
 * Model-facing `handoff` tool — send a work item from one ai-desk task to
 * another task's bound session. Unlike a slash command, a model tool call and
 * its result are part of the conversation context. The command is intentionally
 * not registered: `/handoff` is not an entry point anymore.
 *
 * @module dsh-ai-desk/src/handoff
 */

import { randomUUID } from 'node:crypto'
import { readState, stateFileFromEnv } from './store.js'

const TEXT_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', description: 'Model-facing text rendering of the result.' },
  },
  required: ['text'],
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function projectNameOf(projects, task) {
  return projects.find((project) => project.id === task.projectId)?.name ?? task.projectId
}

function collisionText(projects, collisions) {
  return collisions.map((task) => `${projectNameOf(projects, task)} / ${task.title}（${task.id}）`).join('；')
}

/**
 * Resolve a user/model supplied task reference against the ai-desk task tree.
 *
 * `query` is normally the exact task title (a leading `#` is tolerated), but
 * an exact task id or a `项目名 / 任务名` pair also works for duplicate titles.
 * Duplicate titles without a qualifier are rejected rather than guessed.
 *
 * @param {string} query task title, `#title`, `项目 / 任务`, or task id.
 * @param {readonly object[]} tasks ai-desk task nodes.
 * @param {readonly object[]} [projects] project rows for qualifiers/errors.
 * @returns {{task: object} | {error: string}}
 */
export function resolveHandoffTarget(query, tasks, projects = []) {
  const wanted = String(query ?? '').trim().replace(/^#\s*/u, '').trim()
  if (wanted === '') return { error: '目标任务不能为空。请提供 ai-desk 任务标题。' }

  const byTitle = tasks.filter((task) => task.title === wanted)
  if (byTitle.length === 1) return { task: byTitle[0] }
  if (byTitle.length > 1) {
    return { error: `有多个同名任务「${wanted}」：${collisionText(projects, byTitle)}。请改名，或直接把其中一个任务的 id 作为 task。` }
  }

  const byId = tasks.find((task) => task.id === wanted)
  if (byId !== undefined) return { task: byId }

  const byQualifiedName = tasks.filter((task) =>
    wanted === `${projectNameOf(projects, task)}/${task.title}`
    || wanted === `${projectNameOf(projects, task)} / ${task.title}`)
  if (byQualifiedName.length === 1) return { task: byQualifiedName[0] }
  if (byQualifiedName.length > 1) {
    return { error: `有多个同名任务「${byQualifiedName[0].title}」：${collisionText(projects, byQualifiedName)}。请直接用任务 id。` }
  }

  return { error: `找不到任务「${wanted}」。请用 ai-desk 中精确的任务标题或任务 id。` }
}

/**
 * Build the model-facing `handoff` tool definition.
 *
 * A successful execute queues a normal user message in the target task's
 * session and returns the result text; the call and its result are recorded
 * as tool call/tool result so the source model sees them in its context.
 *
 * @param {{ sessionController: { prompt: Function }, stateFile?: string }} options
 *   stateFile is a test seam; production uses `$DSH_HOME/ai-desk/state.json`.
 * @returns {object} a model tool definition for `ctx.tools.register`.
 */
export function createHandoffTool({ sessionController, stateFile = stateFileFromEnv() }) {
  return {
    name: 'handoff',
    description: [
      '把当前 ai-desk 任务的一部分工作分派给另一个 ai-desk 任务。',
      '它会在目标任务绑定的会话中排队发送一条带来源任务前缀的用户消息，并把发送结果作为本工具结果返回。',
      '仅当用户明确要求把工作“分派/转交”给另一个任务，或收到其他任务的交接并被要求回复/把结果交回来源任务时调用；不要用于新建子任务，或在自己会话里重复做已经交给其他任务的工作。',
      'task 用目标任务的任务标题（开头的 # 可以有）或任务 id；content 是要交给对方的完整指令。',
    ].join(''),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        task: { type: 'string', description: '目标任务的任务标题（可带开头的 #），或任务 id。同名任务请改用任务 id。' },
        content: { type: 'string', description: '要发给目标任务的完整分派内容/指令，不要只写泛泛的摘要。' },
      },
      required: ['task', 'content'],
    },
    output: {
      schema: TEXT_OUTPUT,
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const query = typeof args?.task === 'string' ? args.task : ''
      const message = typeof args?.content === 'string' ? args.content.trim() : ''
      if (query.trim() === '') throw new Error('task 不能为空：请提供 ai-desk 任务标题或任务 id。')
      if (message === '') throw new Error('content 不能为空：请写要分派给目标任务的完整内容。')

      let state
      try {
        state = readState(stateFile)
      } catch (reason) {
        throw new Error(`读取任务状态失败：${messageOf(reason)}`)
      }
      const resolved = resolveHandoffTarget(query, state.tasks, state.projects)
      if (resolved.error !== undefined) throw new Error(resolved.error)

      const { task } = resolved
      if (typeof task.sessionId !== 'string' || task.sessionId === '') {
        throw new Error(`任务「${task.title}」还没有绑定会话，先为它绑定一个会话再来分派。`)
      }
      const sourceSessionId = exec?.agent?.session?.id ?? exec?.agent?.id
      if (task.sessionId === sourceSessionId) {
        throw new Error(`不能把工作分派给当前会话所属的任务「${task.title}」。`)
      }
      const sourceTask = state.tasks.find((candidate) => candidate.sessionId === sourceSessionId)
      const handoff = [
        '【任务交接】',
        `from: ${sourceTask === undefined ? '当前会话' : sourceTask.title}`,
        `to: ${task.title}`,
        '内容:',
        message,
      ].join('\n')
      try {
        await sessionController.prompt({
          requestId: randomUUID(),
          sessionId: task.sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: handoff }],
        }, exec?.signal)
      } catch (reason) {
        throw new Error(`分派失败：${messageOf(reason)}`)
      }
      const project = state.projects.find((candidate) => candidate.id === task.projectId)
      return {
        text: `已分派给任务「${task.title}」${project === undefined ? '' : `（${project.name}）`}，消息已排入它的会话。\n\n${handoff}`,
      }
    },
  }
}
