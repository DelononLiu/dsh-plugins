/**
 * Model-facing Host tools over the same Task queue as `/task`.
 *
 * Tools are model-invoked, so their results enter the conversation context;
 * `/task` command results remain UI-only. Both share `project`/`model`/
 * `format` and never run an external command.
 *
 * @module dsh-ai-project/src/tools
 */

import { createHash } from 'node:crypto'
import { STAGES, STATE_LABELS, countByTurn, duplicateIds, rank, taskState } from './model.js'
import { createProject } from './project.js'

/** Default rows returned by `task_list`. */
const DEFAULT_LIST_LIMIT = 50
/** Upper bound for `task_list.limit`. */
const MAX_LIST_LIMIT = 200

/** Text-only tool result schema shared by both tools. */
const TEXT_OUTPUT = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', description: 'Model-facing text rendering of the result.' },
  },
  required: ['text'],
}

/** Render one text-only tool result. */
function renderText(_args, value) {
  return [{ type: 'text', text: String(value?.text ?? '') }]
}

/** Resolve the project for one tool invocation. */
async function projectFor(fs, config, exec) {
  const project = createProject(fs)
  const cwd = exec?.agent?.session?.header?.cwd
  const root = await project.resolveRoot({ configRoot: config.root, cwd })
  return { project, root }
}

/** Normalize `task_list.limit`. */
function listLimit(value) {
  if (value === undefined || value === null) return DEFAULT_LIST_LIMIT
  if (!Number.isInteger(value) || value < 1 || value > MAX_LIST_LIMIT) {
    throw new Error(`limit must be an integer between 1 and ${MAX_LIST_LIMIT}`)
  }
  return value
}

/** Normalize the optional turn filter. */
function listFilter(value) {
  const filter = value === undefined || value === null ? 'all' : String(value).toLowerCase()
  if (!['all', 'human', 'agent', 'closed'].includes(filter)) {
    throw new Error('turn must be one of: all, human, agent, closed')
  }
  return filter
}

/** Read one project-relative text file, refusing escapes. */
async function readRelative(fs, root, path) {
  const target = await fs.resolve(path, { cwd: root.displayPath })
  if (!fs.contains(root, target)) throw new Error(`路径逃逸项目根：${path}`)
  return fs.readText(target)
}

/** Find one Task by exact id or file stem. */
async function findTask(project, root, config, id) {
  const scan = await project.scanTasks(root, config.tasksDir)
  const needle = id.toLowerCase()
  const matches = scan.tasks.filter(task => task.id.toLowerCase() === needle
    || task.fileStem.toLowerCase() === needle)
  if (matches.length === 0) throw new Error(`没有匹配 "${id}" 的 Task`)
  if (matches.length > 1) throw new Error(`id 不唯一："${id}"`)
  return { task: matches[0], scan }
}

/** Short content hash for context provenance. */
function digest(text) {
  return createHash('sha256').update(String(text)).digest('hex').slice(0, 12)
}

/** `task_context`: fixed, read-only context for one Task. */
function taskContextTool({ config, fs }) {
  return {
    name: 'task_context',
    description: [
      'Read the fixed Task context: AGENTS.md, Task, pinned specs, SOP and skills list.',
      'No arbitrary path argument; the Task contract decides what is included.',
    ].join(' '),
    parameters: {
      type: 'object', additionalProperties: false,
      properties: { id: { type: 'string', description: 'Exact Task id.' } },
      required: ['id'],
    },
    output: { schema: TEXT_OUTPUT, render: renderText },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const id = typeof args?.id === 'string' ? args.id.trim() : ''
      if (id === '') throw new Error('id is required')
      const { project, root } = await projectFor(fs, config, exec)
      const { task } = await findTask(project, root, config, id)
      const parts = [`## ${task.id}
${task.raw.trimEnd()}`]
      if (await project.fileExists(root, 'AGENTS.md')) {
        const text = await readRelative(fs, root, 'AGENTS.md')
        parts.unshift(`## AGENTS.md (${digest(text)})
${text.trimEnd()}`)
      }
      for (const spec of task.specs) {
        if (await project.fileExists(root, spec)) {
          const text = await readRelative(fs, root, spec)
          parts.push(`## ${spec} (${digest(text)})
${text.trimEnd()}`)
        }
      }
      if (task.sop !== '') {
        const path = project.sopPathFor(task.sop)
        if (path !== undefined && await project.fileExists(root, path)) {
          const text = await readRelative(fs, root, path)
          parts.push(`## ${path} (${digest(text)})
${text.trimEnd()}`)
        }
      }
      try {
        const target = await fs.resolve('skills', { cwd: root.displayPath })
        const entries = await fs.listDir(target)
        const names = entries.filter(entry => entry.type === 'file' && !entry.name.startsWith('.'))
          .map(entry => entry.name).sort()
        parts.push(`## skills\n${names.join('\n') || '(empty)'}`)
      } catch {
        parts.push('## skills\n(not present)')
      }
      return { text: parts.join('\n\n') }
    },
  }
}

/** `task_submit`: run verify, write evidence, advance to br-review, notify parent. */
function taskSubmitTool({ config, fs, shell, agents }) {
  return {
    name: 'task_submit',
    description: [
      'Submit the executing Task for evidence review: run every verify command,',
      'write evidence, and move executing → br-review. Does not approve.',
    ].join(' '),
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Exact Task id.' },
        summary: { type: 'string', description: 'Short change summary for the execution record.' },
      },
      required: ['id'],
    },
    output: { schema: TEXT_OUTPUT, render: renderText },
    async execute(args, exec) {
      const id = typeof args?.id === 'string' ? args.id.trim() : ''
      if (id === '') throw new Error('id is required')
      if (shell === undefined || typeof shell.run !== 'function' || typeof shell.resolve !== 'function') {
        throw new Error('Host shell 服务不可用，无法执行 verify')
      }
      const { project, root } = await projectFor(fs, config, exec)
      const { task, scan } = await findTask(project, root, config, id)
      if (task.stage !== 'executing') throw new Error(`task_submit 需要 stage executing；当前 ${task.stage}`)
      if (task.protectedHash !== '') {
        const current = await project.hashProtected(root)
        if (current !== task.protectedHash) throw new Error('受保护路径在启动后被修改；拒绝提交')
      }
      const commands = task.verify.map(entry => {
        const match = /^([A-Z][A-Z0-9]*)\s*:\s*(\S.*)$/u.exec(entry)
        if (match === null) throw new Error(`verify 格式非法：${entry}`)
        return { id: match[1], command: match[2] }
      })
      if (commands.length === 0) throw new Error('Task 没有 verify 命令')
      const results = []
      for (const entry of commands) {
        const spec = shell.resolve({
          command: entry.command,
          workdir: root.displayPath,
          timeoutMs: 120000,
          signal: exec?.signal,
        })
        const outcome = await shell.run(spec)
        const stdout = typeof outcome?.stdout?.text === 'string' ? outcome.stdout.text : ''
        const stderr = typeof outcome?.stderr?.text === 'string' ? outcome.stderr.text : ''
        results.push({
          id: entry.id, command: entry.command, exitCode: outcome?.exitCode ?? null,
          timedOut: outcome?.timedOut === true, stdout: stdout.slice(0, 4000), stderr: stderr.slice(0, 4000),
        })
      }
      const failed = results.filter(result => result.exitCode !== 0)
      const evidence = {
        task: task.id,
        generatedAt: new Date().toISOString(),
        summary: typeof args?.summary === 'string' ? args.summary : '',
        results,
      }
      const evidencePath = `evidence/${task.id}/verify-${Date.now()}.json`
      const evidenceTarget = await fs.resolve(evidencePath, { cwd: root.displayPath })
      if (!fs.contains(root, evidenceTarget)) throw new Error('evidence 路径逃逸项目根')
      await fs.writeText(evidenceTarget, JSON.stringify(evidence, null, 2) + '\n', { kind: 'createIfAbsent' })
      if (failed.length > 0) {
        throw new Error(`verify 失败 ${failed.length}/${results.length}；证据：${evidencePath}`)
      }
      const summary = typeof args?.summary === 'string' && args.summary.trim() !== ''
        ? args.summary.trim()
        : 'task_submit'
      const record = `${new Date().toISOString()} ${summary}；verify ${results.map(result => result.id).join('/')} 通过；证据 ${evidencePath}`
      const text = project.setStage(project.appendExecutionRecord(task.raw, record), 'br-review')
      await project.writeTask(scan.tasksDir, task, text)
      const parentId = exec?.agent?.session?.header?.parentSession
      const parent = parentId === undefined ? undefined : agents?.get?.(parentId)
      if (parent !== undefined && typeof parent.followup === 'function') {
        try {
          parent.followup({
            id: `task-result-${task.id}-${Date.now()}`,
            role: 'user',
            content: [{ type: 'text', text: `<task_result id="${task.id}" session="${exec.agent.session.id}" stop="submitted">\n${summary}\n证据：${evidencePath}\n请 /task review ${task.id}，通过或打回。\n</task_result>` }],
            source: { kind: 'plugin:dsh-ai-project' },
          })
        } catch { /* parent closed; Task file still carries the submitted state */ }
      }
      return { text: `✓ ${task.id} 提交完成：${results.length} 条 verify 通过；stage → br-review；证据 ${evidencePath}` }
    },
  }
}

/** `task_list`: every Task, with an optional turn filter and row limit. */
function taskListTool({ config, fs }) {
  return {
    name: 'task_list',
    description: [
      'List Tasks in the current project queue (tasks/*.md), including closed ones.',
      'Use it before planning, when the user asks what to do next, or before task_show.',
      'Optional `turn` filters human/agent/closed; `limit` caps rows (default 50, max 200).',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        turn: {
          type: 'string',
          enum: ['all', 'human', 'agent', 'closed'],
          description: 'Only list Tasks in this turn; defaults to all.',
        },
        limit: {
          type: 'number',
          description: `Maximum rows to return (1–${MAX_LIST_LIMIT}, default ${DEFAULT_LIST_LIMIT}).`,
        },
      },
      required: [],
    },
    output: { schema: TEXT_OUTPUT, render: renderText },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const filter = listFilter(args?.turn)
      const limit = listLimit(args?.limit)
      const { project, root } = await projectFor(fs, config, exec)
      const scan = await project.scanTasks(root, config.tasksDir)
      if (!scan.dirExists) {
        throw new Error(`没有 ${await project.tasksDirLabel(root, config.tasksDir)}/。先跑 /task init`)
      }
      if (scan.tasks.length === 0) return { text: '还没有 Task。下一步：/task new <标题>' }

      const selected = filter === 'all' ? scan.tasks : scan.tasks.filter(task => task.turn === filter)
      const counts = countByTurn(scan.tasks)
      const lines = [
        filter === 'all'
          ? `共 ${scan.tasks.length} 个 · 待你 ${counts.human} · 执行中 ${counts.agent} · 已关闭 ${counts.closed}`
          : `${filter} 共 ${selected.length} 个`,
      ]
      if (selected.length === 0) {
        lines.push('（没有匹配的 Task）')
      } else {
        lines.push('')
        const ordered = ['human', 'agent', 'closed']
          .flatMap(turn => rank(selected.filter(task => task.turn === turn)))
        for (const task of ordered.slice(0, limit)) {
          lines.push(`▸ ${task.id}  ${task.turn}  ${STATE_LABELS[taskState(task)]}  ${task.title || task.id}`)
        }
        if (ordered.length > limit) {
          lines.push(`… 还有 ${ordered.length - limit} 条（提高 limit 或按 turn 过滤）`)
        }
      }

      const duplicates = duplicateIds(scan.tasks)
      if (duplicates.size > 0) {
        const examples = [...duplicates.keys()].slice(0, 2).join('、')
        lines.push(`⚠ ${duplicates.size} 个 id 重复：${examples}${duplicates.size > 2 ? ' 等' : ''}`)
      }
      if (scan.skipped > 0) lines.push(`跳过 ${scan.skipped} 个无法解析的文件`)
      return { text: lines.join('\n') }
    },
  }
}

/** `task_show`: one Task's full file, by exact id or file stem. */
function taskShowTool({ config, fs }) {
  return {
    name: 'task_show',
    description: [
      'Read one Task contract and its execution records by exact id (from task_list).',
      'Returns the Task file verbatim, including frontmatter and all sections.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Exact Task id, as returned by task_list.' },
      },
      required: ['id'],
    },
    output: { schema: TEXT_OUTPUT, render: renderText },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const id = typeof args?.id === 'string' ? args.id.trim() : ''
      if (id === '') throw new Error('id is required; get one from task_list')
      const { project, root } = await projectFor(fs, config, exec)
      const scan = await project.scanTasks(root, config.tasksDir)
      if (!scan.dirExists) {
        throw new Error(`没有 ${await project.tasksDirLabel(root, config.tasksDir)}/。先跑 /task init`)
      }
      const needle = id.toLowerCase()
      const matches = scan.tasks.filter(task => task.id.toLowerCase() === needle || task.fileStem.toLowerCase() === needle)
      if (matches.length === 0) throw new Error(`没有匹配 "${id}" 的 Task；先用 task_list 查 id`)
      if (matches.length > 1) {
        throw new Error(`id 不唯一："${id}" 匹配 ${matches.map(task => task.file).join(' · ')}`)
      }
      const task = matches[0]
      return {
        text: [
          `文件：${project.relativePath(root, task.target)}`,
          `turn: ${task.turn}`,
          `状态：${STATE_LABELS[taskState(task)]}`,
          '---',
          task.raw.trimEnd(),
        ].join('\n'),
      }
    },
  }
}

/**
 * Build the model-facing Task tools.
 *
 * @param {{ config: object, fs: object }} deps - normalized config and `ctx.fs`.
 * @returns {object[]} tool definitions for `ctx.tools.register`.
 */
export function buildTaskTools(deps) {
  return [taskListTool(deps), taskShowTool(deps), taskContextTool(deps), taskSubmitTool(deps)]
}
