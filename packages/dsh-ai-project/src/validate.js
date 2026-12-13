/**
 * Mechanical Task contract checks. No model judgment: every error is a
 * field/file/relationship fact the caller can show and fix.
 *
 * @module dsh-ai-project/src/validate
 */

import { STAGES, TASK_TYPES } from './model.js'

/** `A1: command` acceptance command entries. */
const VERIFY = /^[A-Z][A-Z0-9]*\s*:\s*\S/u
/** `name@version` SOP pin. */
const SOP = /^[a-z0-9][a-z0-9-]*@\d+$/u

/**
 * Validate one normalized Task. Relationship checks across Tasks live in
 * {@link validateTasks}; this function stays pure and reusable.
 *
 * @param {object} task - buildTask result.
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function validateTask(task) {
  const errors = []
  const warnings = []
  if (typeof task.id !== 'string' || task.id.trim() === '') errors.push('缺少 id')
  if (typeof task.title !== 'string' || task.title.trim() === '') errors.push('缺少 title')
  if (!TASK_TYPES.includes(task.type)) errors.push(`type 非法：${task.type}（可用 ${TASK_TYPES.join(' / ')}）`)
  const rawStage = (task.fields?.get('stage') ?? '').trim().toLowerCase()
  if (rawStage !== '' && !STAGES.includes(rawStage)) errors.push(`stage 非法：${rawStage}`)
  else if (!STAGES.includes(task.stage)) errors.push(`stage 非法：${task.stage}`)
  if (task.acceptance.length === 0) errors.push('验收契约为空：至少写一条编号验收')
  if (task.number === 0) warnings.push('缺少 number：旧 Task 可按幂等迁移补齐')
  if (task.sop === '') warnings.push('缺少 sop：旧 Task 可不填，新 Task 应绑定版本')
  else if (!SOP.test(task.sop)) errors.push(`sop 格式应为 name@version：${task.sop}`)
  if (task.verify.length === 0) {
    if (task.number > 0) errors.push('缺少 verify：新 Task 至少声明一条 A1: <command>')
    else warnings.push('缺少 verify：旧 Task 可先不填')
  }
  for (const entry of task.verify) {
    if (!VERIFY.test(entry)) errors.push(`verify 格式应为 A1: <command>：${entry}`)
  }
  for (const spec of task.specs) {
    if (/[\\/]/u.test(spec) === false) errors.push(`specs 应是相对路径：${spec}`)
  }
  return { errors, warnings }
}

/** Depth-first dependency cycle check. */
function hasCycle(tasks, deps, id, seen, stack) {
  if (stack.has(id)) return true
  if (seen.has(id)) return false
  seen.add(id)
  stack.add(id)
  for (const dep of deps.get(id) ?? []) {
    if (!tasks.has(dep)) continue
    if (hasCycle(tasks, deps, dep, seen, stack)) return true
  }
  stack.delete(id)
  return false
}

/**
 * Validate the whole Task set: duplicate ids/numbers, missing/cyclic deps.
 *
 * @param {object[]} tasks - normalized Tasks.
 * @returns {{ errors: string[], warnings: string[] }}
 */
export function validateTasks(tasks) {
  const errors = []
  const warnings = []
  const byId = new Map()
  const numbers = new Map()
  for (const task of tasks) {
    if (byId.has(task.id)) errors.push(`id 重复：${task.id}`)
    byId.set(task.id, task)
    if (task.number > 0) {
      if (numbers.has(task.number)) errors.push(`number 重复：${task.number}（${numbers.get(task.number)} / ${task.id}）`)
      numbers.set(task.number, task.id)
    }
  }
  const deps = new Map(tasks.map(task => [task.id, task.deps]))
  for (const task of tasks) {
    for (const dep of task.deps) {
      if (!byId.has(dep)) errors.push(`${task.id} 依赖不存在的 Task：${dep}`)
    }
    if (hasCycle(byId, deps, task.id, new Set(), new Set())) {
      errors.push(`${task.id} 存在依赖环`)
    }
  }
  return { errors, warnings }
}
