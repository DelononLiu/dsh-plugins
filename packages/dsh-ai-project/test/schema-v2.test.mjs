import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildTask, deriveStage } from '../src/model.js'
import { validateTask, validateTasks } from '../src/validate.js'
import { project, run } from './helpers.mjs'

function taskText(fields, body = '') {
  return ['---', ...fields, '---', '', body].join('\n')
}

function task(input, extra = {}) {
  return buildTask({
    text: input,
    file: extra.file ?? 'T0001-example.md',
    target: { displayPath: '/project/tasks/T0001-example.md' },
    displayPath: '/project/tasks/T0001-example.md',
    version: 'v1',
    size: input.length,
  })
}

const V2 = [
  'id: T0001-example',
  'number: 1',
  'type: bug',
  'title: Example',
  'stage: br-review',
  'turn: agent',
  'sop: bugfix@1',
  'specs: [specs/auth.md]',
  'deps: [T0000]',
  'verify: ["A1: node --test tests/auth.test.mjs"]',
]

test('buildTask parses schema v2 and lets stage drive turn', () => {
  const t = task(taskText(V2, '## 验收契约\n\n1. one\n'))
  assert.equal(t.number, 1)
  assert.equal(t.type, 'bug')
  assert.equal(t.stage, 'br-review')
  assert.equal(t.turn, 'human')
  assert.equal(t.sop, 'bugfix@1')
  assert.deepEqual(t.specs, ['specs/auth.md'])
  assert.deepEqual(t.deps, ['T0000'])
  assert.deepEqual(t.verify, ['A1: node --test tests/auth.test.mjs'])
  assert.match(t.warnings.join('\n'), /turn.*stage/u)
})

test('legacy Tasks derive a compatibility stage from turn and contract', () => {
  assert.equal(deriveStage('human', [], 0), 'draft')
  assert.equal(deriveStage('human', ['one'], 0), 'ready')
  assert.equal(deriveStage('human', ['one'], 1), 'br-review')
  assert.equal(deriveStage('agent', ['one'], 0), 'executing')
  assert.equal(deriveStage('closed', [], 0), 'closed')
  const legacy = task(taskText(['id: old', 'title: Old', 'turn: human'], '## 验收契约\n\n1. one\n'))
  assert.equal(legacy.stage, 'ready')
  assert.equal(legacy.turn, 'human')
})

test('validateTask accepts a complete v2 Task and rejects contract violations', () => {
  const ok = task(taskText(V2, '## 验收契约\n\n1. one\n'))
  assert.deepEqual(validateTask(ok).errors, [])
  const bad = task(taskText([
    'id: T0002-bad', 'number: 2', 'type: chore', 'stage: nope', 'sop: bugfix',
    'verify: ["bad command"]',
  ], '## 验收契约\n\n'))
  const errors = validateTask(bad).errors.join('\n')
  assert.match(errors, /type 非法/u)
  assert.match(errors, /stage 非法/u)
  assert.match(errors, /验收契约为空/u)
  assert.match(errors, /sop 格式/u)
  assert.match(errors, /verify 格式/u)
})

test('validateTasks rejects duplicate numbers, missing deps, and cycles', () => {
  const a = task(taskText(['id: T0001-a', 'number: 1', 'title: A', 'deps: [T0002-b]'], '## 验收契约\n\n1. a\n'))
  const b = task(taskText(['id: T0002-b', 'number: 1', 'title: B', 'deps: [T0001-a]'], '## 验收契约\n\n1. b\n'))
  const errors = validateTasks([a, b]).errors.join('\n')
  assert.match(errors, /number 重复/u)
  assert.match(errors, /依赖环/u)
})

test('check reports success and field errors through the command layer', async t => {
  const dir = await project(t)
  await mkdir(join(dir, 'tasks'), { recursive: true })
  const good = taskText([
    'id: T0001-good', 'number: 1', 'type: feature', 'title: Good', 'stage: draft',
    'sop: bugfix@1', 'verify: ["A1: node --test tests/good.test.mjs"]',
  ], '## 验收契约\n\n1. one\n')
  await writeFile(join(dir, 'tasks', 'T0001-good.md'), good)
  const passed = await run(dir, 'check T0001-good')
  assert.equal(passed.kind, 'success')
  assert.match(passed.text, /✓ 契约检查通过/u)

  const bad = taskText(['id: T0002-bad', 'title: Bad', 'type: bug'], '## 验收契约\n\n')
  await writeFile(join(dir, 'tasks', 'T0002-bad.md'), bad)
  const failed = await run(dir, 'check T0002-bad')
  assert.equal(failed.kind, 'success')
  assert.match(failed.text, /✗ .*个错误/u)
  assert.match(failed.text, /验收契约为空/u)
})

test('new assigns T#### and the next number', async t => {
  const dir = await project(t)
  await run(dir, 'init')
  const first = await run(dir, 'new First Task')
  assert.match(first.text, /T0001-first-task/u)
  const second = await run(dir, 'new Second Task')
  assert.match(second.text, /T0002-second-task/u)
  const text = await (await import('node:fs/promises')).readFile(
    join(dir, 'tasks', 'T0001-first-task.md'), 'utf8')
  assert.match(text, /^number: 1$/mu)
  assert.match(text, /^stage: draft$/mu)
  assert.match(text, /^verify: \[\]$/mu)
})

test('migrate is idempotent and new continues after legacy numbers', async t => {
  const { readFile } = await import('node:fs/promises')
  const dir = await project(t)
  await run(dir, 'init')
  await writeFile(join(dir, 'tasks', 'task-20260101-a.md'), [
    '---', 'id: task-20260101-a', 'title: A', 'turn: human', 'created_at: 2026-01-01',
    '---', '', '## 验收契约', '', '1. a', '',
  ].join('\n'))
  await writeFile(join(dir, 'tasks', 'task-20260102-b.md'), [
    '---', 'id: task-20260102-b', 'title: B', 'turn: agent', 'created_at: 2026-01-02',
    '---', '', '## 验收契约', '', '1. b', '',
  ].join('\n'))
  const first = await run(dir, 'migrate')
  assert.equal(first.kind, 'success')
  assert.match(first.text, /2 个文件更新/u)
  const a = await readFile(join(dir, 'tasks', 'task-20260101-a.md'), 'utf8')
  const b = await readFile(join(dir, 'tasks', 'task-20260102-b.md'), 'utf8')
  assert.match(a, /^number: 1$/mu)
  assert.match(a, /^stage: ready$/mu)
  assert.match(b, /^number: 2$/mu)
  assert.match(b, /^stage: executing$/mu)
  const second = await run(dir, 'migrate')
  assert.match(second.text, /0 个文件更新/u)
  const created = await run(dir, 'new Third')
  assert.match(created.text, /T0003-third/u)
})

test('init creates the governance directories', async t => {
  const { access } = await import('node:fs/promises')
  const dir = await project(t)
  const result = await run(dir, 'init')
  assert.equal(result.kind, 'success')
  for (const name of ['tasks', 'src', 'tests', 'specs', 'sops', 'skills', 'evidence']) {
    await access(join(dir, name))
  }
})

test('check verifies spec files and never writes the Task', async t => {
  const { readFile } = await import('node:fs/promises')
  const dir = await project(t)
  await mkdir(join(dir, 'tasks'), { recursive: true })
  const path = join(dir, 'tasks', 'T0003-spec.md')
  const text = taskText([
    'id: T0003-spec', 'number: 3', 'type: feature', 'title: Spec', 'stage: draft',
    'specs: [specs/missing.md]', 'sop: bugfix@1',
    'verify: ["A1: node --test tests/spec.test.mjs"]',
  ], '## 验收契约\n\n1. one\n')
  await writeFile(path, text)
  const before = await readFile(path, 'utf8')
  const missing = await run(dir, 'check T0003-spec')
  assert.match(missing.text, /specs 文件不存在/u)
  await mkdir(join(dir, 'specs'), { recursive: true })
  await writeFile(join(dir, 'specs', 'missing.md'), '# spec\n')
  const passed = await run(dir, 'check T0003-spec')
  assert.match(passed.text, /✓ 契约检查通过/u)
  assert.equal(await readFile(path, 'utf8'), before)
})
