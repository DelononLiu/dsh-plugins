/**
 * `/task` verb dispatch: parse arguments, resolve the project, call the
 * project/model/format layers, and return a `CommandResult`.
 *
 * Expected failures are values (`{ kind: 'error' }`), never thrown. The plugin
 * entry maps any unexpected throw to one internal-error line.
 *
 * @module dsh-ai-project/src/verbs
 */

import * as defaultFormat from './format.js'
import * as defaultModel from './model.js'
import { DEFAULT_TASKS_DIR, ProjectError, createProject } from './project.js'
import { validateTask, validateTasks } from './validate.js'

/** Defaults for a bundle row that omits config. */
export const DEFAULT_CONFIG = Object.freeze({
  root: '',
  tasksDir: DEFAULT_TASKS_DIR,
  nextLimit: 3,
  dispatchMode: 'subagent',
  subagentProvider: 'spawn',
})

/**
 * Validate and normalize the loader row's config block.
 *
 * @param {unknown} raw - the row's `config` value.
 * @returns {{ root: string, tasksDir: string, nextLimit: number, dispatchMode: string, subagentProvider: string }}
 */
export function normalizeConfig(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {}
  const root = typeof source.root === 'string' ? source.root.trim() : ''
  const rawTasksDir = typeof source.tasksDir === 'string' ? source.tasksDir.trim() : ''
  const tasksDir = rawTasksDir === '' ? DEFAULT_CONFIG.tasksDir : rawTasksDir
  const limit = Number(source.nextLimit)
  const nextLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 10) : DEFAULT_CONFIG.nextLimit
  const rawMode = typeof source.dispatchMode === 'string' ? source.dispatchMode.trim().toLowerCase() : ''
  const dispatchMode = ['subagent', 'session', 'current', 'off'].includes(rawMode)
    ? rawMode
    : DEFAULT_CONFIG.dispatchMode
  const rawProvider = typeof source.subagentProvider === 'string' ? source.subagentProvider.trim() : ''
  const subagentProvider = rawProvider === '' ? DEFAULT_CONFIG.subagentProvider : rawProvider
  return Object.freeze({ root, tasksDir, nextLimit, dispatchMode, subagentProvider })
}

/** Build a success result. */
function success(text) {
  return { kind: 'success', text }
}

/** Build an error result. */
function error(text) {
  return { kind: 'error', text }
}

/** Parse the single-id argument of show/start/accept. */
function parseSingleId(rest, verb) {
  if (rest === '') return { problem: error(`/task ${verb} 需要 id`) }
  if (/\s/u.test(rest)) return { problem: error(`/task ${verb} 只接受一个 id`) }
  return { id: rest }
}

/** Split `reject`'s `<id> <原因>` while keeping the reason as free text. */
function parseIdReason(rest) {
  const match = /^(\S+)(?:\s+([\s\S]+))?$/u.exec(rest)
  if (match === null) return { problem: error('/task reject 需要 id 和原因') }
  const reason = (match[2] ?? '').trim()
  if (reason === '') {
    return { id: match[1], problem: error(`/task reject 需要原因：/task reject ${match[1]} <原因>`) }
  }
  return { id: match[1], reason }
}

/** Whether an argument matches a Task id (exact, prefix, segment, or tail). */
function matchesId(id, needle) {
  const value = id.toLowerCase()
  if (value === needle || value.startsWith(needle) || value.endsWith(`-${needle}`)) return true
  return value.split('-').some((segment, index) => index > 0 && segment.startsWith(needle))
}

/** Error for an id carried by more than one file. */
function ambiguousError(arg, matches) {
  const files = matches.slice(0, 5).map(task => `${task.id}（${task.file}）`).join(' · ')
  return new ProjectError('ambiguous', `id 不唯一："${arg}" 匹配 ${files}；请补全或先修正 frontmatter id`)
}

/** Error for a transition that the current turn does not allow. */
function stateError(verb, task) {
  const transition = verb === 'accept' ? 'human → closed' : 'human → agent'
  const suffix = task.turn === 'closed'
    ? '（closed 是终态，v0 不支持重开）'
    : task.turn === 'agent' ? '（等 agent 交回 human）' : ''
  return error(`/task ${verb} 只接受 ${transition}；当前 turn: ${task.turn}${suffix}`)
}

/** Accept a pasted `tasks/<id>.md` path as well as a bare id. */
function stripTaskPath(arg, tasksDir) {
  let value = arg
  const dir = String(tasksDir).replace(/\\/gu, '/').replace(/\/+$/u, '')
  const prefix = `${dir}/`
  if (value.startsWith(prefix)) value = value.slice(prefix.length)
  if (value.toLowerCase().endsWith('.md')) value = value.slice(0, -3)
  return value === '' ? arg : value
}

/**
 * Scan and resolve one Task by id argument.
 *
 * @throws {ProjectError} on a missing/ambiguous Task, a missing Task directory,
 *   or an empty project.
 */
async function findTask(root, config, arg, project, fmt) {
  const scan = await project.scanTasks(root, config.tasksDir)
  if (!scan.dirExists) {
    throw new ProjectError('no-tasks-dir', fmt.noTasksDir(await project.tasksDirLabel(root, config.tasksDir)))
  }
  if (scan.tasks.length === 0) throw new ProjectError('no-tasks', fmt.noTasks())

  const needle = stripTaskPath(arg, config.tasksDir).toLowerCase()
  const exact = scan.tasks.filter(task => task.id.toLowerCase() === needle)
  if (exact.length > 1) throw ambiguousError(arg, exact)
  if (exact.length === 1) return { task: exact[0], tasksDir: scan.tasksDir }

  const matches = scan.tasks.filter(task => matchesId(task.id, needle))
  if (matches.length > 1) throw ambiguousError(arg, matches)
  if (matches.length === 1) return { task: matches[0], tasksDir: scan.tasksDir }

  const recent = [...scan.tasks]
    .sort((left, right) => {
      if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? 1 : -1
      return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
    })
    .slice(0, 3)
    .map(task => task.id)
  throw new ProjectError(
    'missing',
    `没有匹配 "${arg}" 的 Task${recent.length > 0 ? `；最近：${recent.join(' · ')}` : ''}`,
  )
}

/** `/task` and `/task next` share the scan. */
async function overviewText(root, config, project, fmt) {
  const scan = await project.scanTasks(root, config.tasksDir)
  if (!scan.dirExists) return fmt.noTasksDir(await project.tasksDirLabel(root, config.tasksDir))
  if (scan.tasks.length === 0 && scan.skipped === 0) return fmt.noTasks()
  return fmt.overview({ tasks: scan.tasks, skipped: scan.skipped, nextLimit: config.nextLimit })
}

/** Stable order for one-time number allocation. */
function numberOrder(tasks) {
  return [...tasks].sort((left, right) => {
    const byDate = left.createdAt.localeCompare(right.createdAt)
    return byDate !== 0 ? byDate : left.id.localeCompare(right.id)
  })
}

/**
 * Idempotently add missing number/stage fields. Existing numbers are never
 * changed; missing ones take the smallest unused positive integer in creation
 * order.
 */
async function ensureTaskNumbers(project, root, tasks, tasksDir) {
  const ordered = numberOrder(tasks)
  const used = new Set(tasks.map(task => task.number).filter(number => number > 0))
  let next = 1
  let changed = 0
  for (const task of ordered) {
    if (task.number > 0 && task.fields.get('stage') !== undefined) continue
    let text = task.raw
    if (task.number === 0) {
      while (used.has(next)) next += 1
      text = project.setNumber(text, next)
    }
    if (task.fields.get('stage') === undefined) text = project.setStage(text, task.stage)
    try {
      await project.writeTask(tasksDir, task, text)
    } catch (error) {
      if (error instanceof ProjectError) {
        throw new ProjectError('stale', '编号迁移遇到并发写；请重试 /task migrate')
      }
      throw error
    }
    if (task.number === 0) {
      used.add(next)
      next += 1
    }
    changed += 1
  }
  return changed
}

/** Reject a command that is illegal for the current stage. */
function stageError(verb, task, expected) {
  return error(`/task ${verb} 需要 stage ${expected}；当前 ${task.stage}`)
}

/** Full mechanical report for one Task in its project context. */
async function taskReport(project, root, config, task) {
  const report = validateTask(task)
  const all = validateTasks((await project.scanTasks(root, config.tasksDir)).tasks)
  report.errors.push(...all.errors.filter(error => error.includes(task.id)))
  report.warnings.push(...all.warnings)
  for (const spec of task.specs) {
    if (!(await project.fileExists(root, spec))) report.errors.push(`specs 文件不存在：${spec}`)
  }
  if (task.sop !== '' && !(await project.sopExists(root, task.sop))) {
    report.errors.push(`SOP 不存在：${task.sop}`)
  }
  return report
}

/** Convert a report into the command error result used before gates. */
function reportError(task, report) {
  return error(`契约检查未通过（${report.errors.length} 个错误）：${report.errors[0]}`)
}

/**
 * Execute one `/task` invocation.
 *
 * @param {{
 *   rawInput?: string,
 *   cwd?: string,
 *   config?: object,
 *   now?: () => Date,
 *   fs?: object,
 *   project?: object,
 *   model?: typeof defaultModel,
 *   format?: typeof defaultFormat,
 * }} options - raw input plus injectable layers for tests.
 * @returns {Promise<{ kind: 'success' | 'error', text: string }>} command result.
 */
export async function runTaskCommand(options = {}) {
  const {
    rawInput = '',
    cwd,
    now = () => new Date(),
    fs,
    dispatch,
    resumeWorker,
    model = defaultModel,
    format: fmt = defaultFormat,
  } = options
  const config = normalizeConfig(options.config)

  try {
    const project = options.project ?? createProject(fs)
    const root = await project.resolveRoot({ configRoot: config.root, cwd })
    const input = String(rawInput ?? '').replace(/^\s+/u, '').trimEnd()
    if (input === '') return success(await overviewText(root, config, project, fmt))

    const separator = input.search(/\s/u)
    const verb = (separator === -1 ? input : input.slice(0, separator)).toLowerCase()
    const rest = separator === -1 ? '' : input.slice(separator + 1).trim()

    switch (verb) {
      case 'next': {
        if (rest !== '') return error(`/task next 不接受参数\n${fmt.usage()}`)
        const scan = await project.scanTasks(root, config.tasksDir)
        if (!scan.dirExists) return success(fmt.noTasksDir(await project.tasksDirLabel(root, config.tasksDir)))
        if (scan.tasks.length === 0) return success(fmt.noTasks())
        const task = model.pickNext(scan.tasks)
        return success(task === undefined ? fmt.noNext(scan.tasks) : fmt.nextLine(task))
      }

      case 'list': {
        if (rest !== '' && /\s/u.test(rest)) {
          return error(`/task list 只接受一个过滤值：human / agent / closed / all\n${fmt.usage()}`)
        }
        const filter = rest === '' ? 'all' : rest.toLowerCase()
        const filters = fmt.LIST_FILTERS ?? ['all', 'human', 'agent', 'closed']
        if (!filters.includes(filter)) {
          return error(`未知过滤值 "${rest}"；可用 human / agent / closed / all\n${fmt.usage()}`)
        }
        const scan = await project.scanTasks(root, config.tasksDir)
        if (!scan.dirExists) return success(fmt.noTasksDir(await project.tasksDirLabel(root, config.tasksDir)))
        if (scan.tasks.length === 0) {
          return success(scan.skipped > 0
            ? fmt.listTasks({ tasks: [], filter, skipped: scan.skipped })
            : fmt.noTasks())
        }
        return success(fmt.listTasks({ tasks: scan.tasks, filter, skipped: scan.skipped }))
      }

      case 'init': {
        const result = await project.initProject(root, { tasksDir: config.tasksDir, projectName: rest })
        return success(fmt.initResult(result))
      }

      case 'new': {
        if (rest === '') return error('/task new 需要标题')
        let scan = await project.scanTasks(root, config.tasksDir)
        if (scan.dirExists && scan.tasks.some(task => task.number === 0 || task.fields.get('stage') === undefined)) {
          await ensureTaskNumbers(project, root, scan.tasks, scan.tasksDir)
          scan = await project.scanTasks(root, config.tasksDir)
        }
        const existing = new Set()
        for (const task of scan.tasks) {
          existing.add(task.id)
          existing.add(task.fileStem)
        }
        const number = scan.tasks.reduce((max, task) => Math.max(max, task.number), 0) + 1
        const date = now()
        const id = project.newTaskId(rest, date, existing, number)
        const text = project.makeTaskText({
          id,
          number,
          type: 'feature',
          title: rest,
          createdAt: project.formatDate(date),
        })
        const created = await project.createTask(root, config.tasksDir, id, text)
        return success(fmt.created({ id, number, turn: 'human' }, project.relativePath(root, created.target)))
      }

      case 'migrate': {
        const scan = await project.scanTasks(root, config.tasksDir)
        if (!scan.dirExists) return success(fmt.noTasksDir(await project.tasksDirLabel(root, config.tasksDir)))
        const changed = await ensureTaskNumbers(project, root, scan.tasks, scan.tasksDir)
        return success(`✓ 编号/stage 迁移完成：${changed} 个文件更新`)
      }

      case 'check': {
        const parsed = parseSingleId(rest, 'check')
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const report = await taskReport(project, root, config, found.task)
        return success(fmt.checkResult(found.task, report))
      }

      case 'show': {
        const parsed = parseSingleId(rest, 'show')
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        return success(fmt.showTask(found.task))
      }

      case 'submit': {
        const parsed = parseSingleId(rest, 'submit')
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const task = found.task
        if (task.stage !== 'draft') return stageError('submit', task, 'draft')
        const report = await taskReport(project, root, config, task)
        if (report.errors.length > 0) return reportError(task, report)
        const text = project.appendReview(
          project.setStage(task.raw, 'spec-review'),
          `门禁记录（${project.formatDateTime(now())}）`,
          'submitted for spec review',
        )
        await project.writeTask(found.tasksDir, task, text)
        return success(fmt.stage(task, 'draft', 'spec-review', { note: '下一步：/task approve <id> 批准契约' }))
      }

      case 'review': {
        const parsed = parseSingleId(rest, 'review')
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const task = found.task
        const report = await taskReport(project, root, config, task)
        let protectedState = '未记录基线'
        if (task.protectedHash !== '') {
          const current = await project.hashProtected(root)
          protectedState = current === task.protectedHash ? '✓ 未变化' : '✗ 已变化'
        }
        const actions = task.stage === 'spec-review'
          ? 'approve / return'
          : task.stage === 'br-review' ? 'approve / return' : '—'
        return success(fmt.reviewTask(task, report, { protected: protectedState, actions, records: task.records }))
      }

      case 'approve': {
        const parsed = parseSingleId(rest, 'approve')
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const task = found.task
        if (task.stage !== 'spec-review' && task.stage !== 'br-review') {
          return stageError('approve', task, 'spec-review 或 br-review')
        }
        const report = await taskReport(project, root, config, task)
        if (report.errors.length > 0) return reportError(task, report)
        if (task.stage === 'br-review') {
          if (task.records === 0) return error('br-review 需要 evidence/执行记录；先 /task submit（或 task_submit）')
          const current = await project.hashProtected(root)
          if (task.protectedHash === '') return error('受保护路径没有基线 hash；先在 ready 阶段 /task start')
          if (current !== task.protectedHash) return error('受保护路径（specs/sops/skills）在启动后被修改；拒绝通过')
          const text = project.appendReview(
            project.setStage(task.raw, 'merged'),
            `门禁记录（${project.formatDateTime(now())}）`,
            'BR approved; ready to merge',
          )
          await project.writeTask(found.tasksDir, task, text)
          return success(fmt.stage(task, 'br-review', 'merged', { note: '下一步：/task close <id>' }))
        }
        const text = project.appendReview(
          project.setStage(task.raw, 'ready'),
          `门禁记录（${project.formatDateTime(now())}）`,
          'spec approved; ready to start',
        )
        await project.writeTask(found.tasksDir, task, text)
        return success(fmt.stage(task, 'spec-review', 'ready', { note: '下一步：/task start <id>' }))
      }

      case 'return': {
        const parsed = parseIdReason(rest)
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const task = found.task
        if (task.stage !== 'spec-review' && task.stage !== 'br-review') {
          return stageError('return', task, 'spec-review 或 br-review')
        }
        const target = task.stage === 'spec-review' ? 'draft' : 'executing'
        const turn = target === 'executing' ? 'agent' : 'human'
        const heading = `评审意见（${project.formatDateTime(now())}）`
        const text = project.setStage(
          project.setTurn(project.appendReview(task.raw, heading, parsed.reason), turn),
          target,
        )
        await project.writeTask(found.tasksDir, task, text)
        let warning
        if (target === 'executing' && typeof resumeWorker === 'function') {
          try {
            await resumeWorker({ ...task, session: task.session }, parsed.reason)
          } catch (caught) {
            warning = `Worker 恢复失败：${caught instanceof Error ? caught.message : String(caught)}`
          }
        }
        return success(fmt.stage(task, task.stage, target, {
          note: `原因：${parsed.reason}`,
          ...(warning === undefined ? {} : { warning }),
        }))
      }

      case 'close': {
        const parsed = parseSingleId(rest, 'close')
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const task = found.task
        if (task.stage !== 'merged') return stageError('close', task, 'merged')
        await project.writeTask(found.tasksDir, task, project.setStage(project.setTurn(task.raw, 'closed'), 'closed'))
        return success(fmt.stage(task, 'merged', 'closed', { note: '已关闭' }))
      }

      case 'start': {
        const parsed = parseSingleId(rest, 'start')
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const task = found.task
        if (task.turn !== 'human') return stateError('start', task)
        if (task.records > 0) {
          return error(`/task start 拒绝：${task.id} 已有执行记录，像是 agent 交回的待判定任务；`
            + `用 /task accept ${task.id} 或 /task reject ${task.id} <原因>`)
        }
        if (task.acceptance.length === 0) {
          return error(`验收契约为空，不能派发；先补「验收契约」再 /task start ${task.id}`)
        }
        if (task.stage !== 'ready') return stageError('start', task, 'ready')
        const relPath = project.relativePath(root, task.target)
        const startedText = project.setProtectedHash(project.setStage(project.setTurn(task.raw, 'agent'), 'executing'), await project.hashProtected(root))
        const started = await project.writeTask(found.tasksDir, task, startedText)
        let warning
        let dispatched
        if (typeof dispatch === 'function') {
          try {
            dispatched = await dispatch({
              id: task.id,
              title: task.title,
              relPath,
              acceptance: task.acceptance,
              session: task.session,
            })
          } catch (caught) {
            warning = `模型派发失败：${caught instanceof Error ? caught.message : String(caught)}`
          }
        }
        if (dispatched?.sessionId !== undefined && dispatched.sessionId !== task.session) {
          try {
            await project.writeTask(
              found.tasksDir,
              { ...task, raw: startedText, version: started.version },
              project.setSession(startedText, dispatched.sessionId),
            )
          } catch (caught) {
            warning = `会话已创建但 Task 未写入 session：${caught instanceof Error ? caught.message : String(caught)}`
          }
        }
        const next = warning !== undefined
          ? `让 agent 读 ${relPath}；完成后把 turn 改回 human 并追加「执行记录」`
          : dispatched?.mode === 'subagent'
            ? `已在子 Agent “${dispatched.title ?? dispatched.sessionId}” 中启动；完成后结果会回到当前会话`
            : dispatched?.mode === 'session'
              ? `已在会话 “${dispatched.title ?? dispatched.sessionId}” 中启动；需要时从侧栏打开`
              : typeof dispatch === 'function'
              ? '已把任务作为消息派发给 agent，等它把 turn 改回 human'
              : `让 agent 读 ${relPath}；完成后把 turn 改回 human 并追加「执行记录」`
        return success(fmt.moved(task, 'human', 'agent', {
          next,
          ...(warning === undefined ? {} : { warning }),
        }))
      }

      case 'accept': {
        const parsed = parseSingleId(rest, 'accept')
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const task = found.task
        if (task.turn !== 'human') return stateError('accept', task)
        await project.writeTask(found.tasksDir, task, project.setStage(project.setTurn(task.raw, 'closed'), 'closed'))
        return success(fmt.moved(task, 'human', 'closed'))
      }

      case 'reject': {
        const parsed = parseIdReason(rest)
        if (parsed.problem !== undefined) return parsed.problem
        const found = await findTask(root, config, parsed.id, project, fmt)
        const task = found.task
        if (task.turn !== 'human') return stateError('reject', task)
        const heading = `评审意见（${project.formatDateTime(now())}）`
        const text = project.setStage(project.appendReview(project.setTurn(task.raw, 'agent'), heading, parsed.reason), 'executing')
        await project.writeTask(found.tasksDir, task, text)
        return success(fmt.rejected(task, {
          relPath: project.relativePath(root, task.target),
          heading,
          reason: parsed.reason,
        }))
      }

      default:
        return error(`未知动词 "${verb}"\n${fmt.usage()}`)
    }
  } catch (caught) {
    if (caught instanceof ProjectError) return error(caught.message)
    throw caught
  }
}
