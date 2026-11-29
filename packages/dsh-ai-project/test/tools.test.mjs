import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { boot, project, writeTask } from './helpers.mjs'

/** Execute one registered tool as the model would. */
function call(tool, args, dir) {
  return tool.execute(args, { agent: { session: { header: { cwd: dir } } } })
}

test('registers task_list and task_show with model-facing schemas', async t => {
  const dir = await project(t)
  const app = boot({ root: dir })
  assert.deepEqual(app.toolDefinitions.map(tool => tool.name), ['task_list', 'task_show'])
  const list = app.toolDefinitions[0]
  const show = app.toolDefinitions[1]
  assert.equal(list.parameters.type, 'object')
  assert.equal(show.parameters.required[0], 'id')
  assert.match(list.description, /List Tasks/u)
  assert.match(show.description, /Task contract/u)
  assert.equal(typeof list.isConcurrencySafe, 'function')
})

test('task_list returns all turns by default and supports filter/limit', async t => {
  const dir = await project(t)
  await writeTask(dir, { id: 'task-20261129-a', title: 'Alpha', turn: 'human', acceptance: ['x'] })
  await writeTask(dir, { id: 'task-20261129-b', title: 'Beta', turn: 'agent', acceptance: ['x'] })
  await writeTask(dir, { id: 'task-20261129-c', title: 'Closed', turn: 'closed' })
  const app = boot({ root: dir })
  const list = app.toolDefinitions.find(tool => tool.name === 'task_list')

  const all = await call(list, {}, dir)
  assert.match(all.text, /^共 3 个 · 待你 1 · 执行中 1 · 已关闭 1$/mu)
  assert.match(all.text, /task-20261129-a/u)
  assert.match(all.text, /task-20261129-b/u)
  assert.match(all.text, /task-20261129-c/u)

  const human = await call(list, { turn: 'human' }, dir)
  assert.match(human.text, /^human 共 1 个$/mu)
  assert.doesNotMatch(human.text, /task-20261129-b|task-20261129-c/u)

  const limited = await call(list, { limit: 1 }, dir)
  assert.match(limited.text, /… 还有 2 条/u)

  await assert.rejects(call(list, { turn: 'doing' }, dir), /turn must be one of/u)
  await assert.rejects(call(list, { limit: 0 }, dir), /limit must be an integer/u)
})

test('task_list reports an empty or uninitialized project as a tool error', async t => {
  const empty = await project(t)
  await mkdir(join(empty, 'tasks'))
  const app = boot({ root: empty })
  const list = app.toolDefinitions.find(tool => tool.name === 'task_list')
  const missing = await call(list, {}, empty)
  assert.match(missing.text, /还没有 Task/u)

  const other = await project(t)
  const app2 = boot({ root: other })
  const list2 = app2.toolDefinitions.find(tool => tool.name === 'task_list')
  await assert.rejects(call(list2, {}, other), /没有 tasks\/。先跑 \/task init/u)
})

test('task_show returns the exact Task file and rejects unknown ids', async t => {
  const dir = await project(t)
  await writeTask(dir, {
    id: 'task-20261129-show',
    title: 'Show me',
    turn: 'human',
    acceptance: ['first acceptance', 'second acceptance'],
    records: ['done'],
  })
  const app = boot({ root: dir })
  const show = app.toolDefinitions.find(tool => tool.name === 'task_show')
  const result = await call(show, { id: 'task-20261129-show' }, dir)
  assert.match(result.text, /^文件：tasks\/task-20261129-show\.md$/mu)
  assert.match(result.text, /^turn: human$/mu)
  assert.match(result.text, /^状态：待判定$/mu)
  assert.match(result.text, /1\. first acceptance/u)
  assert.match(result.text, /2\. second acceptance/u)
  assert.match(result.text, /- done/u)

  await assert.rejects(call(show, { id: 'missing' }, dir), /没有匹配 "missing" 的 Task/u)
  await assert.rejects(call(show, {}, dir), /id is required/u)
})
