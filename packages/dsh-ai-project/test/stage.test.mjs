import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { project, run, writeTask } from './helpers.mjs'

async function newReady(dir, title = 'Stage task') {
  await run(dir, 'init')
  const made = await run(dir, `new ${title}`)
  const id = /T\d{4}-[a-z0-9-]+/u.exec(made.text)[0]
  const path = join(dir, 'tasks', `${id}.md`)
  const text = (await readFile(path, 'utf8')).replace(
    '（待补：每条一个可机械判定的验收；补完再 /task start）',
    '1. one',
  ).replace('verify: []', 'verify: ["A1: node --test tests/a.test.mjs"]')
  await writeFile(path, text)
  assert.equal((await run(dir, `submit ${id}`)).kind, 'success')
  assert.equal((await run(dir, `approve ${id}`)).kind, 'success')
  return { id, path }
}

test('stage machine walks draft → spec-review → ready → executing → br-review → merged → closed', async t => {
  const dir = await project(t)
  const { id, path } = await newReady(dir)
  assert.match(await readFile(path, 'utf8'), /^stage: ready$/mu)
  assert.equal((await run(dir, `start ${id}`)).kind, 'success')
  assert.match(await readFile(path, 'utf8'), /^stage: executing$/mu)
  assert.match(await readFile(path, 'utf8'), /^protected_hash: [0-9a-f]{64}$/mu)
  // Agent hand-back (P1 will automate this via task_submit).
  await writeFile(path, (await readFile(path, 'utf8')).replace('stage: executing', 'stage: br-review')
    .replace('<!-- Agent', '- verified locally\n\n<!-- Agent'))
  const review = await run(dir, `review ${id}`)
  assert.match(review.text, /受保护路径：✓ 未变化/u)
  assert.match(review.text, /approve \/ return/u)
  assert.equal((await run(dir, `approve ${id}`)).kind, 'success')
  assert.match(await readFile(path, 'utf8'), /^stage: merged$/mu)
  assert.equal((await run(dir, `close ${id}`)).kind, 'success')
  assert.match(await readFile(path, 'utf8'), /^stage: closed$/mu)
})

test('illegal stage transitions are rejected without writing', async t => {
  const dir = await project(t)
  await run(dir, 'init')
  const made = await run(dir, 'new Draft task')
  const id = /T\d{4}-[a-z0-9-]+/u.exec(made.text)[0]
  const path = join(dir, 'tasks', `${id}.md`)
  const before = await readFile(path, 'utf8')
  for (const command of [`approve ${id}`, `start ${id}`, `return ${id} no`, `close ${id}`]) {
    const result = await run(dir, command)
    assert.equal(result.kind, 'error', command)
  }
  assert.equal(await readFile(path, 'utf8'), before)
})

test('return from br-review goes back to executing and records the reason', async t => {
  const dir = await project(t)
  const { id, path } = await newReady(dir, 'Return task')
  await run(dir, `start ${id}`)
  await writeFile(path, (await readFile(path, 'utf8')).replace('stage: executing', 'stage: br-review')
    .replace('<!-- Agent', '- verified locally\n\n<!-- Agent'))
  const returned = await run(dir, `return ${id} 缺少异常路径证据`)
  assert.equal(returned.kind, 'success')
  const text = await readFile(path, 'utf8')
  assert.match(text, /^stage: executing$/mu)
  assert.match(text, /## 评审意见/u)
  assert.match(text, /缺少异常路径证据/u)
})

test('protected specs/sops/skills changes block br approval', async t => {
  const dir = await project(t)
  const { id, path } = await newReady(dir, 'Protected task')
  await run(dir, `start ${id}`)
  await writeFile(join(dir, 'specs', 'changed.md'), '# changed\n')
  await writeFile(path, (await readFile(path, 'utf8')).replace('stage: executing', 'stage: br-review')
    .replace('<!-- Agent', '- verified locally\n\n<!-- Agent'))
  const blocked = await run(dir, `approve ${id}`)
  assert.equal(blocked.kind, 'error')
  assert.match(blocked.text, /受保护路径/u)
})

test('SOP must resolve for check/submit', async t => {
  const dir = await project(t)
  await run(dir, 'init')
  const made = await run(dir, 'new SOP task')
  const id = /T\d{4}-[a-z0-9-]+/u.exec(made.text)[0]
  const path = join(dir, 'tasks', `${id}.md`)
  const text = (await readFile(path, 'utf8'))
    .replace('verify: []', 'verify: ["A1: node --test tests/a.test.mjs"]')
    .replace('created_at:', 'sop: bugfix@99\ncreated_at:')
    .replace('（待补：每条一个可机械判定的验收；补完再 /task start）', '1. one')
  await writeFile(path, text)
  const check = await run(dir, `check ${id}`)
  assert.match(check.text, /SOP 不存在：bugfix@99/u)
  assert.equal((await run(dir, `submit ${id}`)).kind, 'error')
})

test('legacy manual Tasks still start from derived ready', async t => {
  const dir = await project(t)
  await writeTask(dir, { id: 'task-20260101-legacy', title: 'Legacy', turn: 'human', acceptance: ['one'] })
  const result = await run(dir, 'start task-20260101-legacy')
  assert.equal(result.kind, 'success')
})

test('br approve refuses a Task with no execution evidence', async t => {
  const dir = await project(t)
  await writeTask(dir, {
    id: 'task-20261214-no-evidence',
    title: 'No evidence',
    turn: 'human',
    acceptance: ['one'],
  })
  // Force the br-review stage with a valid protected baseline but no record.
  const path = join(dir, 'tasks', 'task-20261214-no-evidence.md')
  await writeFile(path, (await readFile(path, 'utf8'))
    .replace('turn: human', 'stage: br-review\nturn: human'))
  const result = await run(dir, 'approve task-20261214-no-evidence')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /需要 evidence\/执行记录/u)
})
