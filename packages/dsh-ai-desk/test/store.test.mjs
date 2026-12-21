/**
 * Store model: project → task → optional one-level subtasks, with one
 * sessionId slot, a user-owned status and context per task node. Tests also cover
 * the v1/v2/v3 migrations, persistence, and corruption recovery with a real temp directory.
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

function setupProject() {
  return applyAction(emptyState(), { action: 'createProject', name: 'project' })
}

test('state file resolves under $DSH_HOME, else ~/.dsh', () => {
  assert.ok(stateFileFromEnv({ DSH_HOME: '/custom/home' }, '/home/user').endsWith(join('custom', 'home', 'ai-desk', 'state.json')))
  assert.ok(stateFileFromEnv({}, '/home/user').endsWith(join('.dsh', 'ai-desk', 'state.json')))
})

test('create task and subtask, then link / replace / unlink the single session slot', () => {
  let state = applyAction(setupProject(), { action: 'createProject', name: 'next' })
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: '统一侧栏' })
  assert.equal(state.version, 7)
  assert.equal(state.tasks[0].parentTaskId, null)
  assert.equal(state.tasks[0].sessionId, null)
  assert.equal(state.tasks[0].status, 'todo')
  assert.equal(state.projects[0].context, '')
  assert.equal(state.tasks[0].goal, '')
  assert.equal(state.tasks[0].context, '')
  assert.equal(state.tasks[0].acceptance, '')
  const taskId = state.tasks[0].id

  state = applyAction(state, { action: 'createSubtask', parentTaskId: taskId, title: '整理接口' })
  const subtask = state.tasks.find((task) => task.parentTaskId === taskId)
  assert.equal(subtask.sessionId, null)
  assert.equal(subtask.projectId, projectId)

  state = applyAction(state, { action: 'linkSession', taskId, sessionId: 'session-a' })
  assert.equal(state.tasks.find((task) => task.id === taskId).sessionId, 'session-a')
  // Linking the same session is idempotent.
  state = applyAction(state, { action: 'linkSession', taskId, sessionId: 'session-a' })
  assert.equal(state.tasks.find((task) => task.id === taskId).sessionId, 'session-a')
  // A task has one slot: linking another session replaces the old association.
  state = applyAction(state, { action: 'linkSession', taskId, sessionId: 'session-b' })
  assert.equal(state.tasks.find((task) => task.id === taskId).sessionId, 'session-b')

  state = applyAction(state, { action: 'linkSession', taskId: subtask.id, sessionId: 'session-a' })
  assert.equal(state.tasks.find((task) => task.id === subtask.id).sessionId, 'session-a')
  state = applyAction(state, { action: 'unlinkSession', taskId: subtask.id, sessionId: 'session-a' })
  assert.equal(state.tasks.find((task) => task.id === subtask.id).sessionId, null)
})

test('a subtask cannot be nested further, and missing owners are rejected', () => {
  let state = setupProject()
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'task' })
  const taskId = state.tasks[0].id
  state = applyAction(state, { action: 'createSubtask', parentTaskId: taskId, title: 'child' })
  const subtaskId = state.tasks.find((task) => task.parentTaskId === taskId).id
  assert.throws(() => applyAction(state, { action: 'createSubtask', parentTaskId: subtaskId, title: 'grandchild' }), /子任务下不能再创建子任务/)
  assert.throws(() => applyAction(state, { action: 'createSubtask', parentTaskId: 'missing', title: 'x' }), /找不到该任务/)
  assert.throws(() => applyAction(state, { action: 'createSubtask', parentTaskId: taskId, title: '   ' }), /子任务名称不能为空/)
})

test('one session belongs to one task node; inputs are not mutated', () => {
  let state = setupProject()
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

test('moveSession reassigns a session to exactly one task node', () => {
  let state = setupProject()
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'first' })
  state = applyAction(state, { action: 'createTask', projectId, title: 'second' })
  const [first, second] = state.tasks
  state = applyAction(state, { action: 'linkSession', taskId: first.id, sessionId: 'session-a' })
  state = applyAction(state, { action: 'moveSession', taskId: second.id, sessionId: 'session-a' })
  assert.equal(state.tasks.find((task) => task.id === first.id).sessionId, null)
  assert.equal(state.tasks.find((task) => task.id === second.id).sessionId, 'session-a')
  // Moving an unlinked session is the same association.
  state = applyAction(state, { action: 'moveSession', taskId: first.id, sessionId: 'session-b' })
  assert.equal(state.tasks.find((task) => task.id === first.id).sessionId, 'session-b')
})

test('reorderTask reorders only same-project siblings; roots and subtasks are separate groups', () => {
  let state = setupProject()
  const projectId = state.projects[0].id
  for (const title of ['a', 'b', 'c']) state = applyAction(state, { action: 'createTask', projectId, title })
  const titles = () => state.tasks.filter((task) => task.parentTaskId === null).map((task) => task.title)
  // New tasks are inserted first: creates a,b,c → c,b,a.
  assert.deepEqual(titles(), ['c', 'b', 'a'])
  let a = state.tasks.find((task) => task.title === 'a')
  let b = state.tasks.find((task) => task.title === 'b')
  let c = state.tasks.find((task) => task.title === 'c')
  const before = structuredClone(state)
  state = applyAction(state, { action: 'reorderTask', taskId: c.id, targetTaskId: a.id, position: 'before' })
  assert.deepEqual(titles(), ['b', 'c', 'a'])
  assert.deepEqual(before.tasks.map((task) => task.title), ['c', 'b', 'a'])
  state = applyAction(state, { action: 'reorderTask', taskId: a.id, targetTaskId: b.id, position: 'after' })
  assert.deepEqual(titles(), ['b', 'a', 'c'])

  state = applyAction(state, { action: 'createSubtask', parentTaskId: a.id, title: 'a1' })
  state = applyAction(state, { action: 'createSubtask', parentTaskId: a.id, title: 'a2' })
  const childTitles = () => state.tasks.filter((task) => task.parentTaskId === a.id).map((task) => task.title)
  assert.deepEqual(childTitles(), ['a2', 'a1'])
  const a1 = state.tasks.find((task) => task.title === 'a1')
  const a2 = state.tasks.find((task) => task.title === 'a2')
  state = applyAction(state, { action: 'reorderTask', taskId: a1.id, targetTaskId: a2.id, position: 'before' })
  assert.deepEqual(childTitles(), ['a1', 'a2'])

  state = applyAction(state, { action: 'createProject', name: 'other' })
  const otherProject = state.projects.find((project) => project.name === 'other')
  state = applyAction(state, { action: 'createTask', projectId: otherProject.id, title: 'otherTask' })
  const otherTask = state.tasks.find((task) => task.title === 'otherTask')
  assert.throws(() => applyAction(state, { action: 'reorderTask', taskId: a.id, targetTaskId: otherTask.id, position: 'before' }), /只能在同一个项目内的同级任务之间排序/)
  assert.throws(() => applyAction(state, { action: 'reorderTask', taskId: a.id, targetTaskId: a1.id, position: 'before' }), /只能在同一个项目内的同级任务之间排序/)
  assert.throws(() => applyAction(state, { action: 'reorderTask', taskId: a.id, targetTaskId: b.id, position: 'middle' }), /无效的排序位置/)
})

test('new root tasks and subtasks are inserted first among their siblings', () => {
  let state = setupProject()
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'older' })
  state = applyAction(state, { action: 'createTask', projectId, title: 'newest' })
  const roots = state.tasks.filter((task) => task.parentTaskId === null)
  assert.deepEqual(roots.map((task) => task.title), ['newest', 'older'])
  state = applyAction(state, { action: 'createSubtask', parentTaskId: roots[0].id, title: 'first child' })
  state = applyAction(state, { action: 'createSubtask', parentTaskId: roots[0].id, title: 'newer child' })
  const children = state.tasks.filter((task) => task.parentTaskId === roots[0].id)
  assert.deepEqual(children.map((task) => task.title), ['newer child', 'first child'])
})

test('moveTask carries its subtasks and their sessions; a subtask cannot move', () => {
  let state = setupProject()
  state = applyAction(state, { action: 'createTask', projectId: state.projects[0].id, title: 'movable' })
  state = applyAction(state, { action: 'createProject', name: 'to' })
  const from = state.projects.find((project) => project.name === 'project')
  const to = state.projects.find((project) => project.name === 'to')
  const task = state.tasks.find((candidate) => candidate.title === 'movable')
  state = applyAction(state, { action: 'createSubtask', parentTaskId: task.id, title: 'child' })
  const child = state.tasks.find((candidate) => candidate.parentTaskId === task.id)
  state = applyAction(state, { action: 'linkSession', taskId: task.id, sessionId: 'session-m' })
  state = applyAction(state, { action: 'linkSession', taskId: child.id, sessionId: 'session-c' })
  state = applyAction(state, { action: 'moveTask', taskId: task.id, projectId: to.id })
  for (const node of state.tasks.filter((candidate) => candidate.id === task.id || candidate.parentTaskId === task.id)) {
    assert.equal(node.projectId, to.id)
  }
  assert.equal(state.tasks.find((candidate) => candidate.id === task.id).sessionId, 'session-m')
  assert.equal(state.tasks.find((candidate) => candidate.id === child.id).sessionId, 'session-c')
  assert.equal(state.projects.find((project) => project.id === from.id) !== undefined, true)
  assert.throws(() => applyAction(state, { action: 'moveTask', taskId: child.id, projectId: from.id }), /子任务不能移动到其他项目/)
  assert.throws(() => applyAction(state, { action: 'moveTask', taskId: task.id, projectId: 'missing' }), /找不到该项目/)
})

test('deleteTask cascades subtasks; deleteProject removes every task node', () => {
  let state = setupProject()
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'task' })
  const taskId = state.tasks[0].id
  state = applyAction(state, { action: 'createSubtask', parentTaskId: taskId, title: 'child' })
  state = applyAction(state, { action: 'renameTask', taskId: state.tasks.find((task) => task.parentTaskId === taskId).id, title: 'renamed child' })
  assert.equal(state.tasks.find((task) => task.parentTaskId === taskId).title, 'renamed child')
  state = applyAction(state, { action: 'deleteTask', taskId })
  assert.equal(state.tasks.length, 0)

  state = applyAction(state, { action: 'createTask', projectId, title: 'another' })
  state = applyAction(state, { action: 'createSubtask', parentTaskId: state.tasks[0].id, title: 'another child' })
  state = applyAction(state, { action: 'deleteProject', projectId })
  assert.equal(state.projects.length, 0)
  assert.equal(state.tasks.length, 0)
})

test('setTaskStatus updates only the chosen task node and rejects unknown statuses', () => {
  let state = setupProject()
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'task' })
  const taskId = state.tasks[0].id
  state = applyAction(state, { action: 'createSubtask', parentTaskId: taskId, title: 'child' })
  const child = state.tasks.find((task) => task.parentTaskId === taskId)
  const before = structuredClone(state)
  state = applyAction(state, { action: 'setTaskStatus', taskId, status: 'doing' })
  assert.equal(state.tasks.find((task) => task.id === taskId).status, 'doing')
  assert.equal(state.tasks.find((task) => task.id === child.id).status, 'todo')
  state = applyAction(state, { action: 'setTaskStatus', taskId: child.id, status: 'done' })
  assert.equal(state.tasks.find((task) => task.id === child.id).status, 'done')
  assert.throws(() => applyAction(state, { action: 'setTaskStatus', taskId, status: 'nope' }), /无效的任务状态/)
  assert.deepEqual(before.tasks.map((task) => task.status), ['todo', 'todo'])
})

test('setProjectContext and setTaskContext persist user-owned context text', () => {
  let state = setupProject()
  const project = state.projects[0]
  assert.equal(project.context, '')
  state = applyAction(state, { action: 'setProjectContext', projectId: project.id, context: '  项目背景：统一项目区与工作台。  ' })
  assert.equal(state.projects[0].context, '项目背景：统一项目区与工作台。')
  state = applyAction(state, { action: 'createTask', projectId: project.id, title: 'task' })
  const task = state.tasks[0]
  state = applyAction(state, { action: 'setTaskContext', taskId: task.id, goal: '  把上下文接上  ', context: '详见项目背景', acceptance: '- 新会话草稿包含目标' })
  const saved = state.tasks[0]
  assert.equal(saved.goal, '把上下文接上')
  assert.equal(saved.context, '详见项目背景')
  assert.equal(saved.acceptance, '- 新会话草稿包含目标')
  // Partial updates leave the other fields untouched; an empty string clears a field.
  state = applyAction(state, { action: 'setTaskContext', taskId: task.id, acceptance: '' })
  assert.equal(state.tasks[0].goal, '把上下文接上')
  assert.equal(state.tasks[0].context, '详见项目背景')
  assert.equal(state.tasks[0].acceptance, '')
  assert.throws(() => applyAction(state, { action: 'setProjectContext', projectId: project.id, context: 1 }), /项目背景必须是文本/)
  assert.throws(() => applyAction(state, { action: 'setTaskContext', taskId: task.id, goal: 1 }), /任务目标必须是文本/)
})

test('a version-1 file migrates: first session stays, extras become subtasks', () => {
  const { dir, file } = tempFile()
  try {
    const v1 = {
      version: 1,
      projects: [{ id: 'p1', name: 'legacy', createdAt: '', updatedAt: '' }],
      tasks: [
        { id: 't1', projectId: 'p1', title: 'two sessions', sessionIds: ['s1', 's2', 's2'], createdAt: '', updatedAt: '' },
        { id: 't2', projectId: 'p1', title: 'no session', sessionIds: [], createdAt: '', updatedAt: '' },
      ],
    }
    writeFileSync(file, JSON.stringify(v1), 'utf8')
    const migrated = readState(file)
    assert.equal(migrated.version, 7)
    const root = migrated.tasks.find((task) => task.id === 't1')
    assert.equal(root.sessionId, 's1')
    assert.equal(root.parentTaskId, null)
    assert.equal(root.status, 'todo')
    assert.equal(migrated.projects[0].context, '')
    assert.equal(root.goal, '')
    const child = migrated.tasks.find((task) => task.parentTaskId === 't1')
    assert.equal(child.id, 't1__sub_1')
    assert.equal(child.sessionId, 's2')
    assert.equal(child.title, '子任务 1')
    assert.equal(migrated.tasks.find((task) => task.id === 't2').sessionId, null)
    // Deterministic ids let repeated reads (and later writes) refer to the same subtask.
    assert.deepEqual(readState(file), migrated)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a version-2 file gains the optional status field with todo default', () => {
  const { dir, file } = tempFile()
  try {
    const v2 = {
      version: 2,
      projects: [{ id: 'p1', name: 'v2', createdAt: '', updatedAt: '' }],
      tasks: [{ id: 't1', projectId: 'p1', parentTaskId: null, title: 'old v2 task', sessionId: null, createdAt: '', updatedAt: '' }],
    }
    writeFileSync(file, JSON.stringify(v2), 'utf8')
    const migrated = readState(file)
    assert.equal(migrated.version, 7)
    assert.equal(migrated.tasks[0].status, 'todo')
    assert.equal(migrated.tasks[0].title, 'old v2 task')
    assert.equal(migrated.projects[0].context, '')
    assert.equal(migrated.tasks[0].goal, '')
    assert.equal(migrated.tasks[0].context, '')
    assert.equal(migrated.tasks[0].acceptance, '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a version-3 file gains empty project/task context fields', () => {
  const { dir, file } = tempFile()
  try {
    const v3 = {
      version: 3,
      projects: [{ id: 'p1', name: 'v3', createdAt: '', updatedAt: '' }],
      tasks: [{ id: 't1', projectId: 'p1', parentTaskId: null, title: 'old v3 task', sessionId: null, status: 'doing', createdAt: '', updatedAt: '' }],
    }
    writeFileSync(file, JSON.stringify(v3), 'utf8')
    const migrated = readState(file)
    assert.equal(migrated.version, 7)
    assert.equal(migrated.projects[0].context, '')
    assert.equal(migrated.tasks[0].status, 'doing')
    assert.equal(migrated.tasks[0].goal, '')
    assert.equal(migrated.tasks[0].context, '')
    assert.equal(migrated.tasks[0].acceptance, '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('archive and restore project/task timestamps without deleting anything', () => {
  let state = setupProject()
  const project = state.projects[0]
  assert.equal(project.archivedAt, null)
  state = applyAction(state, { action: 'createTask', projectId: project.id, title: 'task' })
  const task = state.tasks[0]
  assert.equal(task.archivedAt, null)
  state = applyAction(state, { action: 'archiveTask', taskId: task.id })
  assert.ok(typeof state.tasks[0].archivedAt === 'string')
  const archivedAt = state.tasks[0].archivedAt
  state = applyAction(state, { action: 'archiveTask', taskId: task.id })
  assert.equal(state.tasks[0].archivedAt, archivedAt)
  state = applyAction(state, { action: 'restoreTask', taskId: task.id })
  assert.equal(state.tasks[0].archivedAt, null)
  state = applyAction(state, { action: 'archiveProject', projectId: project.id })
  assert.ok(typeof state.projects[0].archivedAt === 'string')
  state = applyAction(state, { action: 'restoreProject', projectId: project.id })
  assert.equal(state.projects[0].archivedAt, null)
  assert.equal(state.tasks.length, 1)
  assert.throws(() => applyAction(state, { action: 'archiveTask', taskId: 'missing' }), /找不到该任务/)
})

test('a version-4 file gains archivedAt defaults for projects and tasks', () => {
  const { dir, file } = tempFile()
  try {
    const v4 = {
      version: 4,
      projects: [{ id: 'p1', name: 'v4', context: 'bg', createdAt: '', updatedAt: '' }],
      tasks: [{ id: 't1', projectId: 'p1', parentTaskId: null, title: 'old v4 task', sessionId: null, status: 'todo', goal: 'g', context: 'c', acceptance: 'a', createdAt: '', updatedAt: '' }],
    }
    writeFileSync(file, JSON.stringify(v4), 'utf8')
    const migrated = readState(file)
    assert.equal(migrated.version, 7)
    assert.equal(migrated.projects[0].context, 'bg')
    assert.equal(migrated.projects[0].archivedAt, null)
    assert.equal(migrated.tasks[0].goal, 'g')
    assert.equal(migrated.tasks[0].archivedAt, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('rejects empty names and unknown actions', () => {
  assert.throws(() => applyAction(emptyState(), { action: 'createProject', name: '   ' }), /项目名称不能为空/)
  assert.throws(() => applyAction(emptyState(), { action: 'createTask', projectId: 'missing', title: 'x' }), /找不到该项目/)
  assert.throws(() => applyAction(emptyState(), { action: 'nope' }), /未知操作/)
})

test('round-trips through the state file and treats a missing file as empty', () => {
  const { dir, file } = tempFile()
  try {
    assert.deepEqual(readState(file), emptyState())
    let state = setupProject()
    const projectId = state.projects[0].id
    state = applyAction(state, { action: 'createTask', projectId, title: 'saved task' })
    const taskId = state.tasks[0].id
    state = applyAction(state, { action: 'createSubtask', parentTaskId: taskId, title: 'saved child' })
    state = applyAction(state, { action: 'linkSession', taskId, sessionId: 'session-x' })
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

test('pinTask / unpinTask set and clear only the task-level pinnedAt timestamp', () => {
  let state = setupProject()
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: 'pinned task' })
  assert.equal(state.tasks[0].pinnedAt, null)
  state = applyAction(state, { action: 'pinTask', taskId: state.tasks[0].id })
  assert.ok(typeof state.tasks[0].pinnedAt === 'string')
  const pinnedAt = state.tasks[0].pinnedAt
  state = applyAction(state, { action: 'pinTask', taskId: state.tasks[0].id })
  assert.equal(state.tasks[0].pinnedAt, pinnedAt)
  state = applyAction(state, { action: 'unpinTask', taskId: state.tasks[0].id })
  assert.equal(state.tasks[0].pinnedAt, null)
  assert.equal(state.tasks[0].title, 'pinned task')
})

test('a version-5 file gains task pinnedAt null default', () => {
  const { dir, file } = tempFile()
  try {
    const v5 = {
      version: 5,
      projects: [{ id: 'p1', name: 'v5', context: '', archivedAt: null, createdAt: '', updatedAt: '' }],
      tasks: [{ id: 't1', projectId: 'p1', parentTaskId: null, title: 'old v5 task', sessionId: null, status: 'todo', goal: '', context: '', acceptance: '', archivedAt: null, createdAt: '', updatedAt: '' }],
    }
    writeFileSync(file, JSON.stringify(v5), 'utf8')
    const migrated = readState(file)
    assert.equal(migrated.version, 7)
    assert.equal(migrated.tasks[0].pinnedAt, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('one project main conversation: link, replace, unlink, and ownership conflicts', () => {
  let state = setupProject()
  const project = state.projects[0]
  assert.equal(project.mainSessionId, null)
  state = applyAction(state, { action: 'linkMainSession', projectId: project.id, sessionId: 'main-1' })
  assert.equal(state.projects[0].mainSessionId, 'main-1')
  state = applyAction(state, { action: 'linkMainSession', projectId: project.id, sessionId: 'main-1' })
  assert.equal(state.projects[0].mainSessionId, 'main-1')
  state = applyAction(state, { action: 'linkMainSession', projectId: project.id, sessionId: 'main-2' })
  assert.equal(state.projects[0].mainSessionId, 'main-2')
  state = applyAction(state, { action: 'createTask', projectId: project.id, title: 'task' })
  const taskId = state.tasks[0].id
  assert.throws(() => applyAction(state, { action: 'linkSession', taskId, sessionId: 'main-2' }), /项目会话/)
  state = applyAction(state, { action: 'linkSession', taskId, sessionId: 'task-session' })
  assert.throws(() => applyAction(state, { action: 'linkMainSession', projectId: project.id, sessionId: 'task-session' }), /已属于任务/)
  state = applyAction(state, { action: 'unlinkMainSession', projectId: project.id, sessionId: 'main-2' })
  assert.equal(state.projects[0].mainSessionId, null)
  state = applyAction(state, { action: 'linkMainSession', projectId: project.id, sessionId: 'main-3' })
  state = applyAction(state, { action: 'moveSession', taskId, sessionId: 'main-3' })
  assert.equal(state.projects[0].mainSessionId, null)
  assert.equal(state.tasks[0].sessionId, 'main-3')
})

test('a version-6 file gains project mainSessionId null default', () => {
  const { dir, file } = tempFile()
  try {
    const v6 = {
      version: 6,
      projects: [{ id: 'p1', name: 'v6', context: '', archivedAt: null, createdAt: '', updatedAt: '' }],
      tasks: [{ id: 't1', projectId: 'p1', parentTaskId: null, title: 'old task', sessionId: null, status: 'todo', goal: '', context: '', acceptance: '', archivedAt: null, pinnedAt: null, createdAt: '', updatedAt: '' }],
    }
    writeFileSync(file, JSON.stringify(v6), 'utf8')
    const migrated = readState(file)
    assert.equal(migrated.version, 7)
    assert.equal(migrated.projects[0].mainSessionId, null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
