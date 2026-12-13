import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { boot, project, run, writeTask } from './helpers.mjs'

/** Execute one registered tool as the model would. */
function call(tool, args, dir) {
  return tool.execute(args, { agent: { session: { header: { cwd: dir } } } })
}

test('registers task_list and task_show with model-facing schemas', async t => {
  const dir = await project(t)
  const app = boot({ root: dir })
  assert.deepEqual(app.toolDefinitions.map(tool => tool.name), ['task_list', 'task_show', 'task_context', 'task_submit'])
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

test('task_context returns the fixed Task context', async t => {
  const { mkdir, writeFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const dir = await project(t)
  await run(dir, 'init')
  await mkdir(join(dir, 'specs'), { recursive: true })
  await writeFile(join(dir, 'specs', 'auth.md'), '# auth spec\n')
  const made = await run(dir, 'new Context task')
  const id = /T\d{4}-[a-z0-9-]+/u.exec(made.text)[0]
  const path = join(dir, 'tasks', `${id}.md`)
  const text = (await (await import('node:fs/promises')).readFile(path, 'utf8'))
    .replace('（待补：每条一个可机械判定的验收；补完再 /task start）', '1. one')
    .replace('verify: []', 'verify: ["A1: node --test tests/a.test.mjs"]')
    .replace('created_at:', 'sop: bugfix@1\nspecs: [specs/auth.md]\ncreated_at:')
  await writeFile(path, text)
  const app = boot({ root: dir })
  const tool = app.toolDefinitions.find(definition => definition.name === 'task_context')
  const result = await tool.execute({ id }, { agent: { session: { id: 'child', header: { cwd: dir } } } })
  assert.match(result.text, /AGENTS\.md/u)
  assert.match(result.text, /auth spec/u)
  assert.match(result.text, /bugfix/u)
  assert.match(result.text, new RegExp(id, 'u'))
})

test('task_submit runs verify, writes evidence, advances and notifies parent', async t => {
  const { access, readFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const dir = await project(t)
  await run(dir, 'init')
  const made = await run(dir, 'new Submit task')
  const id = /T\d{4}-[a-z0-9-]+/u.exec(made.text)[0]
  const path = join(dir, 'tasks', `${id}.md`)
  await writeFile(path, (await readFile(path, 'utf8'))
    .replace('（待补：每条一个可机械判定的验收；补完再 /task start）', '1. one')
    .replace('verify: []', 'verify: ["A1: node --test tests/a.test.mjs"]')
    .replace('created_at:', 'sop: bugfix@1\ncreated_at:'))
  await run(dir, `submit ${id}`)
  await run(dir, `approve ${id}`)
  await run(dir, `start ${id}`)

  const followups = []
  const parent = { followup(message) { followups.push(message) } }
  const shell = {
    resolve: request => request,
    async run() { return { exitCode: 0, timedOut: false, stdout: { text: 'ok' }, stderr: { text: '' }, signal: null } },
  }
  const app = boot({ root: dir }, { shell, agents: { get: id => id === 'parent' ? parent : undefined } })
  const tool = app.toolDefinitions.find(definition => definition.name === 'task_submit')
  const result = await tool.execute({ id, summary: 'fixed login' }, {
    agent: { session: { id: 'child', header: { cwd: dir, parentSession: 'parent' } } },
  })
  assert.match(result.text, /stage → br-review/u)
  const text = await readFile(path, 'utf8')
  assert.match(text, /^stage: br-review$/mu)
  assert.match(text, /fixed login/u)
  assert.match(text, /verify A1 通过/u)
  const evidence = text.match(/evidence\/[^；\s]+\/verify-[^；\s]+\.json/u)
  assert.ok(evidence !== null)
  await access(join(dir, evidence[0]))
  assert.equal(followups.length, 1)
  assert.equal(followups[0].source.kind, 'plugin:dsh-ai-project')
  assert.match(followups[0].content[0].text, /stop="submitted"/u)
})

test('task_submit failure leaves the Task executing and writes failed evidence', async t => {
  const { readFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const dir = await project(t)
  await run(dir, 'init')
  const made = await run(dir, 'new Fail verify')
  const id = /T\d{4}-[a-z0-9-]+/u.exec(made.text)[0]
  const path = join(dir, 'tasks', `${id}.md`)
  await writeFile(path, (await readFile(path, 'utf8'))
    .replace('（待补：每条一个可机械判定的验收；补完再 /task start）', '1. one')
    .replace('verify: []', 'verify: ["A1: false"]')
    .replace('created_at:', 'sop: bugfix@1\ncreated_at:'))
  await run(dir, `submit ${id}`)
  await run(dir, `approve ${id}`)
  await run(dir, `start ${id}`)
  const shell = {
    resolve: request => request,
    async run() { return { exitCode: 1, timedOut: false, stdout: { text: '' }, stderr: { text: 'no' }, signal: null } },
  }
  const app = boot({ root: dir }, { shell, agents: { get: () => undefined } })
  const tool = app.toolDefinitions.find(definition => definition.name === 'task_submit')
  await assert.rejects(tool.execute({ id, summary: 'bad' }, {
    agent: { session: { id: 'child', header: { cwd: dir } } },
  }), /verify 失败/u)
  assert.match(await readFile(path, 'utf8'), /^stage: executing$/mu)
})
