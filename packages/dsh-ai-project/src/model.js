/**
 * Task model: turn normalization, contract counting, ranking and `next`.
 *
 * Pure functions over the parsed file shape. `turn` is the only authoritative
 * state; the human-facing workflow state (draft / ready / judging) is derived
 * read-only from the contract and the execution log — never stored.
 *
 * @module dsh-ai-project/src/model
 */

import { parseFrontmatter, parseList, section } from './frontmatter.js'

/** Canonical turn values, in lifecycle order. */
export const TURNS = Object.freeze(['human', 'agent', 'closed'])

/** Authoritative workflow stages. */
export const STAGES = Object.freeze([
  'draft', 'spec-review', 'ready', 'executing', 'evidence', 'br-review', 'merged', 'closed',
])

/** Task kinds. */
export const TASK_TYPES = Object.freeze(['feature', 'bug', 'refactor', 'research'])

/** Legacy `status` values mapped to `turn` (read-only compatibility). */
const LEGACY_STATUS = Object.freeze({
  pending: 'human',
  ready: 'human',
  running: 'agent',
  review: 'human',
  done: 'closed',
})

/** Human-facing labels per derived state. */
export const STATE_LABELS = Object.freeze({
  'needs-contract': '待写验收',
  'needs-start': '待派发',
  'needs-judgement': '待判定',
  dispatched: '已派发',
  closed: '已关闭',
})

/** Priority sort weight; absent or malformed ranks after P3. */
function priorityWeight(priority) {
  const match = /^P([0-3])$/u.exec(priority ?? '')
  return match === null ? 4 : Number(match[1])
}

/**
 * Resolve a Task's authoritative turn.
 *
 * @param {Map<string, string>} fields - parsed frontmatter fields.
 * @returns {{ turn: string, warning?: string }} normalized turn plus an
 *   advisory warning when the file needed a fallback.
 */
export function normalizeTurn(fields) {
  const rawTurn = fields.get('turn')
  if (rawTurn !== undefined && rawTurn.trim() !== '') {
    const turn = rawTurn.trim().toLowerCase()
    if (TURNS.includes(turn)) return { turn }
    return {
      turn: 'human',
      warning: `turn 值非法（${rawTurn.trim()}），按 human 处理；请手改为 human / agent / closed`,
    }
  }

  const status = fields.get('status')
  if (status !== undefined && status.trim() !== '') {
    const mapped = LEGACY_STATUS[status.trim().toLowerCase()]
    if (mapped !== undefined) {
      return { turn: mapped, warning: `缺少 turn，按 status: ${status.trim()} 映射为 ${mapped}；建议补 turn` }
    }
    return { turn: 'human', warning: `缺少 turn，status（${status.trim()}）无法映射，按 human 处理` }
  }

  return { turn: 'human', warning: '缺少 turn，按 human 处理' }
}

/** Current turn implied by one stage. */
export function turnForStage(stage) {
  if (stage === 'executing' || stage === 'evidence') return 'agent'
  if (stage === 'closed') return 'closed'
  return 'human'
}

/** Legacy stage derivation when frontmatter has no valid `stage`. */
export function deriveStage(turn, acceptance, records) {
  if (turn === 'closed') return 'closed'
  if (turn === 'agent') return 'executing'
  if (acceptance.length === 0) return 'draft'
  if (records === 0) return 'ready'
  return 'br-review'
}

/** Parse one positive integer field, or 0 when absent/invalid. */
function positiveInteger(value) {
  const number = Number.parseInt(String(value ?? '').trim(), 10)
  return Number.isInteger(number) && number > 0 ? number : 0
}

/** Numbered acceptance items under `## 验收契约`.
 *
 * @param {string} body - Markdown after the frontmatter.
 * @returns {string[]} item texts, in file order.
 */
export function acceptanceItems(body) {
  const text = section(body, '验收契约')
  if (text === undefined) return []
  const items = []
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*(\d+)[.)]\s+(.+?)\s*$/u.exec(line)
    if (match !== null) items.push(match[2])
  }
  return items
}

/** Count bullet or ordered lines in one section. */
function countEntries(body, heading) {
  const text = section(body, heading)
  if (text === undefined) return 0
  let count = 0
  for (const line of text.split(/\r?\n/u)) {
    if (/^\s*(?:[-*+]|\d+[.)])\s+\S/u.test(line)) count += 1
  }
  return count
}

/**
 * Count execution-log entries under `## 执行记录`.
 *
 * An entry is a bullet/numbered line or a `###` heading; HTML comments and
 * prose are ignored so the template's guidance line is not an entry.
 *
 * @param {string} body - Markdown after the frontmatter.
 * @returns {number} record count.
 */
export function countExecutionRecords(body) {
  const text = section(body, '执行记录')
  if (text === undefined) return 0
  let count = 0
  for (const line of text.split(/\r?\n/u)) {
    if (/^###\s+\S/u.test(line)) count += 1
    else if (/^\s*(?:[-*+]|\d+[.)])\s+\S/u.test(line)) count += 1
  }
  return count
}

/**
 * Count deliverable bullets under `## 产出物`.
 *
 * @param {string} body - Markdown after the frontmatter.
 * @returns {number} deliverable count.
 */
export function countOutputs(body) {
  return countEntries(body, '产出物')
}

/**
 * Build the normalized Task view from one file.
 *
 * Unsupported or unknown frontmatter keys are kept in `fields`; the raw text
 * is kept for in-place edits. The real filesystem path is kept in `path` and
 * is the only path a mutation may touch.
 *
 * @param {{
 *   text: string,
 *   file: string,
 *   target: object,
 *   displayPath: string,
 *   version: string,
 *   size: number,
 * }} input - one scanned file.
 * @returns {object} normalized Task.
 */
export function buildTask(input) {
  const parsed = parseFrontmatter(input.text)
  const normalized = normalizeTurn(parsed.fields)
  const warnings = []
  if (normalized.warning !== undefined) warnings.push(normalized.warning)

  const declaredId = (parsed.fields.get('id') ?? '').trim()
  const fileStem = input.file.replace(/\.md$/iu, '')
  if (declaredId === '') warnings.push('缺少 id，按文件名处理')
  else if (/[\\/]/u.test(declaredId)) warnings.push('id 含路径分隔符，仅用于展示')
  const id = declaredId === '' ? fileStem : declaredId

  const title = (parsed.fields.get('title') ?? '').trim() || id
  const acceptance = acceptanceItems(parsed.body)
  const records = countExecutionRecords(parsed.body)
  const rawStage = (parsed.fields.get('stage') ?? '').trim().toLowerCase()
  const hasStage = STAGES.includes(rawStage)
  if (!hasStage && rawStage !== '') warnings.push(`stage 值非法（${rawStage}），按 turn 推导`)
  // A valid stage is authoritative; turn is derived. Without a stage, keep the
  // legacy turn and derive a compatibility stage from the contract.
  if (hasStage && parsed.fields.get('turn') === undefined) {
    const index = warnings.indexOf('缺少 turn，按 human 处理')
    if (index !== -1) warnings.splice(index, 1)
  }
  const stage = hasStage ? rawStage : deriveStage(normalized.turn, acceptance, records)
  const turn = hasStage ? turnForStage(stage) : normalized.turn
  if (hasStage && normalized.turn !== turn) {
    warnings.push(`turn（${normalized.turn}）与 stage（${stage}）不一致，按 stage 推导为 ${turn}`)
  }
  const type = ((parsed.fields.get('type') ?? '').trim().toLowerCase()) || 'feature'

  return {
    id,
    title,
    number: positiveInteger(parsed.fields.get('number')),
    type,
    stage,
    idDeclared: declaredId !== '',
    declaredId,
    file: input.file,
    fileStem,
    target: input.target,
    displayPath: input.displayPath,
    path: input.displayPath,
    version: input.version,
    size: input.size,
    raw: input.text,
    body: parsed.body,
    fields: parsed.fields,
    turn,
    warnings,
    priority: (parsed.fields.get('priority') ?? '').trim(),
    createdAt: (parsed.fields.get('created_at') ?? '').trim(),
    session: (parsed.fields.get('session') ?? '').trim(),
    protectedHash: (parsed.fields.get('protected_hash') ?? '').trim(),
    sop: (parsed.fields.get('sop') ?? '').trim(),
    specs: parseList(parsed.fields.get('specs')),
    deps: parseList(parsed.fields.get('deps')),
    verify: parseList(parsed.fields.get('verify')),
    acceptance,
    outputs: countOutputs(parsed.body),
    records,
  }
}

/**
 * Derive the human-facing workflow state of one Task.
 *
 * @param {object} task - normalized Task.
 * @returns {'needs-contract'|'needs-start'|'needs-judgement'|'dispatched'|'closed'}
 */
export function taskState(task) {
  if (task.turn === 'closed') return 'closed'
  if (task.turn === 'agent') return 'dispatched'
  if (task.acceptance.length === 0) return 'needs-contract'
  if (task.records === 0) return 'needs-start'
  return 'needs-judgement'
}

/**
 * One-line next action hint for a Task.
 *
 * @param {object} task - normalized Task.
 * @returns {string} hint text.
 */
export function stateHint(task) {
  switch (taskState(task)) {
    case 'needs-contract': return `补完「验收契约」再 /task start ${task.id}`
    case 'needs-start': return `确认契约后 /task start ${task.id}`
    case 'needs-judgement': return `/task accept ${task.id} 或 /task reject ${task.id} <原因>`
    case 'dispatched': return '已派发，等 agent 把 turn 改回 human'
    default: return '已关闭'
  }
}

/**
 * Rank Tasks deterministically: priority, then created date, then id.
 *
 * @param {object[]} tasks - normalized Tasks.
 * @returns {object[]} a new sorted array.
 */
export function rank(tasks) {
  return [...tasks].sort((left, right) => {
    const byPriority = priorityWeight(left.priority) - priorityWeight(right.priority)
    if (byPriority !== 0) return byPriority
    if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1
    if (left.id === right.id) return 0
    return left.id < right.id ? -1 : 1
  })
}

/**
 * Pick the Task the human should act on now.
 *
 * Only `human`-owned Tasks are candidates; `agent` and `closed` are never
 * "next". Returns undefined when nothing waits for a human.
 *
 * @param {object[]} tasks - normalized Tasks.
 * @returns {object | undefined} the first ranked human Task.
 */
export function pickNext(tasks) {
  return rank(tasks.filter(task => task.turn === 'human'))[0]
}

/**
 * Count Tasks per turn.
 *
 * @param {object[]} tasks - normalized Tasks.
 * @returns {{ human: number, agent: number, closed: number }} counts.
 */
export function countByTurn(tasks) {
  const counts = { human: 0, agent: 0, closed: 0 }
  for (const task of tasks) counts[task.turn] += 1
  return counts
}

/**
 * Group Tasks that declare the same id.
 *
 * @param {object[]} tasks - normalized Tasks.
 * @returns {Map<string, object[]>} only ids carried by more than one file.
 */
export function duplicateIds(tasks) {
  const grouped = new Map()
  for (const task of tasks) {
    const key = task.id.toLowerCase()
    const list = grouped.get(key)
    if (list === undefined) grouped.set(key, [task])
    else list.push(task)
  }
  return new Map([...grouped].filter(([, list]) => list.length > 1))
}
