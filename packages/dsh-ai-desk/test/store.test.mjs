/**
 * Store model: project → task → linked sessions, persistence, and corruption
 * recovery. These tests use a real temp directory, not a fake fs.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  applyAction, emptyState, readState, stateFileFromEnv, writeState,
} from '../src/store.js'

function tempFile() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ai-desk-'))
  return { dir, file: join(dir, 'state.json') }
}

test('state file resolves under $DSH_HOME, else ~/.dsh', () => {
  assert.ok(stateFileFromEnv({ DSH_HOME: '/custom/home' }, '/home/user').endsWith(join('custom', 'home', 'ai-desk', 'state.json')))
  assert.ok(stateFileFromEnv({}, '/home/user').endsWith(join('.dsh', 'ai-desk', 'state.json')))
})

test('create project → task → link session → unlink session', () => {
  let state = emptyState()
  state = applyAction(state, { action: 'createProject', name: 'dsh-plugins' })
  assert.equal(state.projects.length, 1)
  assert.equal(state.projects[0].name, 'dsh-plugins')
  const projectId = state.projects[0].id

  state = applyAction(state, { action: 'createTask', projectId, title: '统一侧栏' })
  assert.equal(state.tasks.length, 1)
  assert.equal(state.tasks[0].projectId, projectId)
  const taskId = state.tasks[0].id

  state = applyAction(state, { action: 'linkSession', taskId, sessionId: 'session-a' })
  assert.deepEqual(state.tasks[0].sessionIds, ['session-a'])
  state = applyAction(state, { action: 'linkSession', taskId, sessionId: 'session-a' })
  assert.deepEqual(state.tasks[0].sessionIds, ['session-a'])

  state = applyAction(state, { action: 'linkSession', taskId, sessionId: 'session-b' })
  assert.deepEqual(state.tasks[0].sessionIds, ['session-a', 'session-b'])

  state = applyAction(state, { action: 'unlinkSession', taskId, sessionId: 'session-a' })
  assert.deepEqual(state.tasks[0].sessionIds, ['session-b'])
})

test('the same session cannot belong to two tasks; inputs are not mutated', () => {
  let state = applyAction(emptyState(), { action: 'createProject', name: 'project' })
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'first' })
  state = applyAction(state, { action: 'createTask', projectId, title: 'second' })
  const [first, second] = state.tasks
  state = applyAction(state, { action: 'linkSession', taskId: first.id, sessionId: 'session-a' })

  const before = structuredClone(state)
  assert.throws(
    () => applyAction(state, { action: 'linkSession', taskId: second.id, sessionId: 'session-a' }),
    /已属于任务/,
  )
  assert.deepEqual(state, before)
})

test('moveSession reassigns a session to exactly one task', () => {
  let state = applyAction(emptyState(), { action: 'createProject', name: 'move' })
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'first' })
  state = applyAction(state, { action: 'createTask', projectId, title: 'second' })
  const [first, second] = state.tasks
  state = applyAction(state, { action: 'linkSession', taskId: first.id, sessionId: 'session-a' })
  state = applyAction(state, { action: 'moveSession', taskId: second.id, sessionId: 'session-a' })
  assert.deepEqual(state.tasks.find((task) => task.id === first.id).sessionIds, [])
  assert.deepEqual(state.tasks.find((task) => task.id === second.id).sessionIds, ['session-a'])
  // Moving an unlinked session is the same association, without duplicating it.
  state = applyAction(state, { action: 'moveSession', taskId: first.id, sessionId: 'session-b' })
  assert.deepEqual(state.tasks.find((task) => task.id === first.id).sessionIds, ['session-b'])
})

test('moveTask changes the owning project and keeps its session links', () => {
  let state = applyAction(emptyState(), { action: 'createProject', name: 'from' })
  state = applyAction(state, { action: 'createTask', projectId: state.projects[0].id, title: 'movable' })
  state = applyAction(state, { action: 'createProject', name: 'to' })
  const from = state.projects.find((project) => project.name === 'from')
  const to = state.projects.find((project) => project.name === 'to')
  const task = state.tasks[0]
  state = applyAction(state, { action: 'linkSession', taskId: task.id, sessionId: 'session-m' })
  state = applyAction(state, { action: 'moveTask', taskId: task.id, projectId: to.id })
  assert.equal(state.tasks[0].projectId, to.id)
  assert.deepEqual(state.tasks[0].sessionIds, ['session-m'])
  assert.equal(state.projects.find((project) => project.id === from.id) !== undefined, true)
  assert.throws(() => applyAction(state, { action: 'moveTask', taskId: task.id, projectId: 'missing' }), /找不到该项目/)
})

test('rename and delete actions keep task ownership consistent', () => {
  let state = applyAction(emptyState(), { action: 'createProject', name: 'one' })
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'task' })
  const taskId = state.tasks[0].id
  state = applyAction(state, { action: 'renameTask', taskId, title: 'renamed' })
  assert.equal(state.tasks[0].title, 'renamed')
  state = applyAction(state, { action: 'deleteTask', taskId })
  assert.equal(state.tasks.length, 0)

  state = applyAction(state, { action: 'createTask', projectId, title: 'another' })
  state = applyAction(state, { action: 'deleteProject', projectId })
  assert.equal(state.projects.length, 0)
  assert.equal(state.tasks.length, 0)
})

test('rejects empty names and missing owners', () => {
  assert.throws(() => applyAction(emptyState(), { action: 'createProject', name: '   ' }), /项目名称不能为空/)
  assert.throws(() => applyAction(emptyState(), { action: 'createTask', projectId: 'missing', title: 'x' }), /找不到该项目/)
  assert.throws(() => applyAction(emptyState(), { action: 'nope' }), /未知操作/)
})

test('round-trips through the state file and treats a missing file as empty', () => {
  const { dir, file } = tempFile()
  try {
    assert.deepEqual(readState(file), emptyState())
    let state = applyAction(emptyState(), { action: 'createProject', name: 'saved' })
    const projectId = state.projects[0].id
    state = applyAction(state, { action: 'createTask', projectId, title: 'saved task' })
    state = applyAction(state, { action: 'linkSession', taskId: state.tasks[0].id, sessionId: 'session-x' })
    writeState(file, state)
    assert.deepEqual(readState(file), state)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('an invalid state file is moved aside, not silently overwritten', () => {
  const { dir, file } = tempFile()
  try {
    writeFileSync(file, '{ not json', 'utf8')
    assert.deepEqual(readState(file), emptyState())
    assert.ok(readdirSync(dir).some((name) => name.startsWith('state.json.corrupt-')))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
