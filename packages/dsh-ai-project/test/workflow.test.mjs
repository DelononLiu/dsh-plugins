import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  acceptanceItems,
  buildTask,
  countByTurn,
  countExecutionRecords,
  countOutputs,
  duplicateIds,
  normalizeTurn,
  pickNext,
  rank,
  taskState,
} from '../src/model.js'
import { showTask, MAX_LINES, overview } from '../src/format.js'
import { makeTaskText, newTaskId } from '../src/project.js'
import { parseFrontmatter } from '../src/frontmatter.js'
import { NOW } from './helpers.mjs'

test('normalizeTurn: valid, legacy, invalid, and missing values', () => {
  assert.deepEqual(normalizeTurn(new Map([['turn', 'agent']])), { turn: 'agent' })
  assert.deepEqual(normalizeTurn(new Map([['status', 'running']])), {
    turn: 'agent',
    warning: '缺少 turn，按 status: running 映射为 agent；建议补 turn',
  })
  const invalid = normalizeTurn(new Map([['turn', 'doing']]))
  assert.equal(invalid.turn, 'human')
  assert.match(invalid.warning, /turn 值非法/u)
  const missing = normalizeTurn(new Map())
  assert.equal(missing.turn, 'human')
  assert.match(missing.warning, /缺少 turn/u)
})

test('acceptanceItems: numbered items only, stopping at the next section', () => {
  const body = [
    '## 验收契约',
    '',
    '1. POST /api/login 返回 200',
    '2) 错误密码返回 401',
    '3. 成功签发 2h JWT',
    '',
    '## 约束',
    '',
    '1. 不是验收',
  ].join('\n')
  assert.deepEqual(acceptanceItems(body), [
    'POST /api/login 返回 200',
    '错误密码返回 401',
    '成功签发 2h JWT',
  ])
})

test('countOutputs and countExecutionRecords: bullets and ### headings', () => {
  const body = [
    '## 执行记录',
    '',
    '<!-- comment ignored -->',
    'some prose is not a record',
    '- 2026-11-29 10:30 完成接口',
    '### 2026-11-29 11:00 补测试',
    '1. ordered record',
    '',
    '## 产出物',
    '',
    '- src/handler/login.go',
    '- tests/login_test.go',
  ].join('\n')
  assert.equal(countExecutionRecords(body), 3)
  assert.equal(countOutputs(body), 2)
})

test('buildTask: falls back to the file stem and warns when id is missing', () => {
  const target = { targetKey: '/tmp/task-20261129-manual.md', displayPath: '/tmp/task-20261129-manual.md' }
  const task = buildTask({
    text: '---\ntitle: 手写任务\nturn: human\n---\n',
    file: 'task-20261129-manual.md',
    target,
    displayPath: target.displayPath,
    version: '1:10',
    size: 10,
  })
  assert.equal(task.id, 'task-20261129-manual')
  assert.equal(task.title, '手写任务')
  assert.ok(task.warnings.some(warning => warning.includes('缺少 id')))
})

test('taskState: five derived states', () => {
  const base = {
    id: 'task-20261129-x',
    turn: 'human',
    acceptance: [],
    records: 0,
    priority: '',
    createdAt: '2026-11-29',
  }
  assert.equal(taskState(base), 'needs-contract')
  assert.equal(taskState({ ...base, acceptance: ['x'] }), 'needs-start')
  assert.equal(taskState({ ...base, acceptance: ['x'], records: 1 }), 'needs-judgement')
  assert.equal(taskState({ ...base, turn: 'agent' }), 'dispatched')
  assert.equal(taskState({ ...base, turn: 'closed' }), 'closed')
})

test('rank: priority then created_at then id', () => {
  const tasks = [
    { id: 'b', priority: 'P2', createdAt: '2026-11-29' },
    { id: 'a', priority: 'P0', createdAt: '2026-11-30' },
    { id: 'c', priority: '', createdAt: '2026-11-01' },
    { id: 'd', priority: 'P2', createdAt: '2026-11-01' },
  ]
  assert.deepEqual(rank(tasks).map(task => task.id), ['a', 'd', 'b', 'c'])
})

test('pickNext: only human Tasks, and countByTurn stays authoritative', () => {
  const tasks = [
    { id: 'a', turn: 'agent', acceptance: ['x'], records: 0, priority: '', createdAt: '2026-11-01' },
    { id: 'b', turn: 'human', acceptance: ['x'], records: 0, priority: '', createdAt: '2026-11-02' },
    { id: 'c', turn: 'human', acceptance: [], records: 0, priority: '', createdAt: '2026-11-03' },
    { id: 'd', turn: 'closed', acceptance: [], records: 0, priority: '', createdAt: '2026-11-04' },
  ]
  assert.equal(pickNext(tasks).id, 'b')
  assert.deepEqual(countByTurn(tasks), { human: 2, agent: 1, closed: 1 })
  assert.equal(duplicateIds(tasks).size, 0)
})

test('duplicateIds reports only repeated ids', () => {
  const tasks = [
    { id: 'x' }, { id: 'x' }, { id: 'y' },
  ]
  const duplicates = duplicateIds(tasks)
  assert.equal(duplicates.size, 1)
  assert.equal(duplicates.get('x').length, 2)
})

test('newTaskId: ascii slug, dedupe, Chinese fallback, and long titles', () => {
  const now = NOW()
  assert.equal(newTaskId('Add Login API', now), 'task-20261129-add-login-api')
  assert.equal(
    newTaskId('Add Login API', now, ['task-20261129-add-login-api']),
    'task-20261129-add-login-api-2',
  )
  assert.equal(newTaskId('增加账号密码登录接口', now), 'task-20261129-1030')
  assert.equal(
    newTaskId('增加账号密码登录接口', now, ['task-20261129-1030']),
    'task-20261129-1030-2',
  )
  const long = newTaskId('a'.repeat(100), now)
  assert.ok(long.length <= 47, long)
  assert.match(long, /^task-20261129-a+$/u)
})

test('makeTaskText: round-trips fields, keeps the contract empty, and escapes a quoted title', () => {
  const text = makeTaskText({
    id: 'task-20261129-add-login',
    title: '登录: "账号密码"',
    createdAt: '2026-11-29',
  })
  const parsed = parseFrontmatter(text)
  assert.equal(parsed.fields.get('id'), 'task-20261129-add-login')
  assert.equal(parsed.fields.get('title'), '登录: "账号密码"')
  assert.equal(parsed.fields.get('turn'), 'human')
  assert.equal(parsed.fields.get('created_at'), '2026-11-29')
  assert.equal(acceptanceItems(parsed.body).length, 0)
  assert.equal(countExecutionRecords(parsed.body), 0)
  assert.equal(countOutputs(parsed.body), 0)
  assert.match(parsed.body, /Agent：只在本节追加记录/u)
})

test('overview: counts, candidates, skipped files, and the eight-line cap', () => {
  const tasks = Array.from({ length: 30 }, (_, index) => ({
    id: `task-20261129-t${String(index).padStart(2, '0')}`,
    turn: 'human',
    acceptance: ['x'],
    records: 0,
    priority: '',
    createdAt: '2026-11-29',
  }))
  const text = overview({ tasks, nextLimit: 10, skipped: 2 })
  const lines = text.split('\n')
  assert.equal(lines.length, MAX_LINES)
  assert.match(lines[0], /^待你 30 · 执行中 0 · 已关闭 0$/u)
  assert.equal(lines.at(-1).startsWith('… 还有'), true)
})

test('overview: duplicate-id and skipped warnings fit the budget', () => {
  const tasks = [
    { id: 'x', turn: 'human', acceptance: ['a'], records: 0, priority: '', createdAt: '' },
    { id: 'x', turn: 'human', acceptance: ['a'], records: 0, priority: '', createdAt: '' },
  ]
  const text = overview({ tasks, nextLimit: 3, skipped: 1 })
  assert.match(text, /id 重复/u)
  assert.match(text, /跳过 1 个无法解析的文件/u)
})

test('showTask: three header lines plus at most five acceptance items', () => {
  const task = {
    id: 'task-20261129-long',
    title: '很长的任务标题',
    turn: 'human',
    priority: 'P2',
    acceptance: Array.from({ length: 9 }, (_, index) => `验收条目 ${index + 1}`),
    outputs: 2,
    records: 1,
    warnings: ['缺少 turn，按 human 处理'],
  }
  const text = showTask(task)
  const lines = text.split('\n')
  assert.equal(lines.length, MAX_LINES)
  assert.match(lines[0], /turn: human  P2/u)
  assert.match(text, /验收 9 条 · 产出 2 项 · 执行记录 1 条/u)
  assert.match(text, /… 还有 6 条/u)
  assert.match(text, /⚠ 缺少 turn/u)
})
