/**
 * Text renderers for `/task` results.
 *
 * Every result is plain text rendered by the input box: short, one item per
 * line, `▸` marks actionable objects, and nothing exceeds eight lines.
 *
 * All functions are pure.
 *
 * @module dsh-ai-project/src/format
 */

import { STATE_LABELS, countByTurn, duplicateIds, rank, stateHint, taskState } from './model.js'

/** Hard cap shared by every command result. */
export const MAX_LINES = 8

/** Cap a line list, collapsing the tail into one ellipsis line. */
function clamp(lines) {
  if (lines.length <= MAX_LINES) return lines.join('\n')
  const kept = lines.slice(0, MAX_LINES - 1)
  kept.push(`… 还有 ${lines.length - kept.length} 行`)
  return kept.join('\n')
}

/** Truncate one field so a pathological title cannot flood the composer. */
function truncate(value, limit = 120) {
  const text = String(value)
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`
}

/** Overview: counts plus at most `nextLimit` actionable candidates. */
export function overview(input) {
  const { tasks, skipped = 0, nextLimit = 3 } = input
  if (tasks.length === 0) {
    return clamp([
      '还没有 Task。下一步：/task new <标题>',
      ...(skipped > 0 ? [`跳过 ${skipped} 个无法解析的文件`] : []),
    ])
  }

  const counts = countByTurn(tasks)
  const lines = [`待你 ${counts.human} · 执行中 ${counts.agent} · 已关闭 ${counts.closed}`]

  const candidates = [
    ...rank(tasks.filter(task => task.turn === 'human')),
    ...rank(tasks.filter(task => task.turn === 'agent')),
  ].slice(0, nextLimit)
  if (candidates.length > 0) {
    lines.push('')
    const width = Math.min(Math.max(...candidates.map(task => task.id.length)), 48)
    for (const task of candidates) {
      const id = task.id.length > width ? `${task.id.slice(0, width - 1)}…` : task.id.padEnd(width)
      lines.push(`▸ ${id}   ${task.turn.padEnd(6)} ${STATE_LABELS[taskState(task)]}`)
    }
  }

  const duplicates = duplicateIds(tasks)
  if (duplicates.size > 0) {
    const examples = [...duplicates.keys()].slice(0, 2).join('、')
    lines.push(`⚠ ${duplicates.size} 个 id 重复：${examples}${duplicates.size > 2 ? ' 等' : ''}`)
  }
  if (skipped > 0) lines.push(`跳过 ${skipped} 个无法解析的文件`)
  return clamp(lines)
}

/** Turn values accepted by `/task list`; `all` means no filter. */
export const LIST_FILTERS = Object.freeze(['all', 'human', 'agent', 'closed'])

/**
 * Full Task list: every Task (including closed), grouped by turn and ranked
 * inside the group. One optional turn filter narrows the list.
 */
export function listTasks(input) {
  const { tasks, filter = 'all', skipped = 0 } = input
  const selected = filter === 'all' ? tasks : tasks.filter(task => task.turn === filter)
  const counts = countByTurn(tasks)
  const lines = [
    filter === 'all'
      ? `共 ${tasks.length} 个 · 待你 ${counts.human} · 执行中 ${counts.agent} · 已关闭 ${counts.closed}`
      : `${filter} 共 ${selected.length} 个`,
  ]
  if (selected.length === 0) {
    const extras = []
    const duplicates = duplicateIds(tasks)
    if (duplicates.size > 0) {
      const examples = [...duplicates.keys()].slice(0, 2).join('、')
      extras.push(`⚠ ${duplicates.size} 个 id 重复：${examples}${duplicates.size > 2 ? ' 等' : ''}`)
    }
    if (skipped > 0) extras.push(`跳过 ${skipped} 个无法解析的文件`)
    lines.push(...extras)
    return clamp(lines)
  }

  lines.push('')
  const ordered = ['human', 'agent', 'closed']
    .flatMap(turn => rank(selected.filter(task => task.turn === turn)))
  const width = Math.min(Math.max(...ordered.map(task => task.id.length), 8), 40)
  const extras = []
  const duplicates = duplicateIds(tasks)
  if (duplicates.size > 0) {
    const examples = [...duplicates.keys()].slice(0, 2).join('、')
    extras.push(`⚠ ${duplicates.size} 个 id 重复：${examples}${duplicates.size > 2 ? ' 等' : ''}`)
  }
  if (skipped > 0) extras.push(`跳过 ${skipped} 个无法解析的文件`)

  const capacity = MAX_LINES - lines.length - extras.length
  let shown = ordered.length
  let truncated = false
  if (ordered.length > capacity) {
    shown = Math.max(0, capacity - 1)
    truncated = true
  }

  for (const task of ordered.slice(0, shown)) {
    const id = task.id.length > width ? `${task.id.slice(0, width - 1)}…` : task.id.padEnd(width)
    lines.push(`▸ ${id}  ${task.turn.padEnd(6)} ${STATE_LABELS[taskState(task)]}  ${truncate(task.title || task.id, 40)}`)
  }
  if (truncated) lines.push(`… 还有 ${ordered.length - shown} 条`)
  lines.push(...extras)
  return clamp(lines)
}

/** One-line answer to "what do I do now". */
export function nextLine(task) {
  return `▸ ${task.id} ${STATE_LABELS[taskState(task)]} —— ${stateHint(task)}`
}

/** Why nothing waits for a human. */
export function noNext(tasks) {
  const counts = countByTurn(tasks)
  if (counts.agent > 0) return `没有待你处理的 Task；执行中 ${counts.agent} 个`
  return `没有待你处理的 Task；全部 ${tasks.length} 个已关闭`
}

/** Contract summary for one Task. */
export function showTask(task) {
  const lines = [
    `${task.id}  turn: ${task.turn}${task.priority === '' ? '' : `  ${task.priority}`}`,
    `标题：${truncate(task.title, 100)}`,
    `验收 ${task.acceptance.length} 条 · 产出 ${task.outputs} 项 · 执行记录 ${task.records} 条`,
  ]
  if (typeof task.session === 'string' && task.session !== '') lines.push(`会话：${task.session}`)
  const warnings = task.warnings.map(warning => `⚠ ${warning}`)
  const maxItems = MAX_LINES - lines.length - warnings.length
  let shownCount = Math.min(5, task.acceptance.length, Math.max(0, maxItems))
  if (shownCount < task.acceptance.length) {
    // Reserve one line for the "… 还有 N 条" closers.
    shownCount = Math.min(shownCount, Math.max(0, maxItems - 1))
  }
  task.acceptance.slice(0, shownCount).forEach((item, index) => {
    lines.push(`${index + 1}. ${truncate(item)}`)
  })
  if (task.acceptance.length > shownCount) {
    lines.push(`… 还有 ${task.acceptance.length - shownCount} 条`)
  }
  lines.push(...warnings)
  return clamp(lines)
}

/** Confirmation of a newly created Task. */
export function created(task, relPath) {
  return clamp([
    `已创建 ${relPath}（turn: human）`,
    `下一步：补完「验收契约」，再 /task start ${task.id}`,
  ])
}

/** Render the model-visible dispatch message for one started Task. */
export function dispatchText(task) {
  const acceptance = task.acceptance.length === 0
    ? '（无验收条目）'
    : task.acceptance.map((item, index) => `${index + 1}. ${item}`).join('\n')
  return [
    `<task_dispatch id="${task.id}">`,
    `任务：${task.title}`,
    `文件：${task.relPath}`,
    '验收契约：',
    acceptance,
    '</task_dispatch>',
    '',
    '请执行该 Task。先调用 task_context 读取固定上下文；完成后优先调用 task_submit 提交 verify/证据，不要直接改 stage。',
    '如果 task_submit 不可用，再按旧约定：',
    '1. 把该文件 frontmatter 的 turn 从 agent 改回 human；',
    '2. 在 ## 执行记录 追加改动文件、验证命令与结果；',
    '3. 不要修改上面的契约。',
  ].join('\n')
}

/** Render the mechanical `check` result without hiding the first failures. */
export function checkResult(task, report) {
  const lines = [`${task.id}  stage: ${task.stage}  type: ${task.type}`]
  if (report.errors.length === 0) lines.push('✓ 契约检查通过')
  else {
    lines.push(`✗ ${report.errors.length} 个错误`)
    for (const error of report.errors.slice(0, 5)) lines.push(`  - ${error}`)
    if (report.errors.length > 5) lines.push(`  … 还有 ${report.errors.length - 5} 个错误`)
  }
  for (const warning of report.warnings.slice(0, 3)) lines.push(`⚠ ${warning}`)
  return lines.join('\n')
}

/** Render one stage transition. */
export function stage(task, from, to, options = {}) {
  return clamp([
    `▸ ${task.id}  stage: ${from} → ${to}`,
    ...(options.note === undefined ? [] : [options.note]),
    ...(options.warning === undefined ? [] : [`⚠ ${truncate(options.warning, 100)}`]),
  ])
}

/** Render the human review checklist for the current gate. */
export function reviewTask(task, report, options = {}) {
  const lines = [
    `${task.id}  ${task.stage}  ${task.title}`,
    `契约：${report.errors.length === 0 ? '✓ 通过' : `✗ ${report.errors.length} 个错误`}`,
    `SOP：${task.sop === '' ? '未绑定' : task.sop}`,
    `受保护路径：${options.protected ?? '未记录基线'}`,
    `证据：${options.records ?? 0} 条执行记录`,
    `门禁动作：${options.actions ?? '—'}`,
  ]
  for (const error of report.errors.slice(0, 3)) lines.push(`  - ${error}`)
  for (const warning of report.warnings.slice(0, 2)) lines.push(`⚠ ${warning}`)
  return lines.join('\n')
}

/** Confirmation of a turn transition. */
export function moved(task, from, to, options = {}) {
  const lines = [`▸ ${task.id}  turn: ${from} → ${to}${options.suffix ?? ''}`]
  if (options.relPath !== undefined) lines.push(`位置：${options.relPath}`)
  if (options.reason !== undefined) lines.push(`原因：${truncate(options.reason, 80)}`)
  if (options.next !== undefined) lines.push(`下一步：${options.next}`)
  if (options.warning !== undefined) lines.push(`⚠ ${truncate(options.warning, 100)}`)
  return clamp(lines)
}

/** Confirmation that a review reason was recorded. */
export function rejected(task, options) {
  return clamp([
    `▸ ${task.id}  turn: human → agent（已追加评审意见）`,
    `位置：${options.relPath}「## ${options.heading}」`,
    `原因：${truncate(options.reason, 80)}`,
  ])
}

/** Result of `/task init`. */
export function initResult(result) {
  const lines = []
  if (result.created.length > 0) lines.push(`已创建：${result.created.join(' / ')}`)
  if (result.skipped.length > 0) lines.push(`已存在：${result.skipped.join(' / ')}`)
  if (lines.length === 0) lines.push('没有需要创建的项')
  lines.push('下一步：/task new <标题>')
  return clamp(lines)
}

/** A project without a Task directory. */
export function noTasksDir(tasksDir) {
  const label = String(tasksDir).replace(/[\\/]+$/u, '')
  return `没有 ${label}/。先跑 /task init`
}

/** An initialized project with no Tasks. */
export function noTasks() {
  return '还没有 Task。下一步：/task new <标题>'
}

/** One-line command usage. */
export function usage() {
  return '用法：/task [list [human|agent|closed] | next | init [项目名] | new <标题> | show <id> | check <id> | migrate | submit <id> | review <id> | approve <id> | return <id> <原因> | start <id> | close <id> | accept <id> | reject <id> <原因>]'
}
