/**
 * Durable store for the 项目区 tree.
 *
 * The data lives outside every workspace: a project is a long-lived container
 * for tasks; a task may have one level of user-defined subtasks. Every task
 * node (task or subtask) owns at most one sessionId — the conversation that
 * executes that goal. No workspace id is stored here; a session already
 * carries its own cwd.
 *
 * State is one small JSON file under `$DSH_HOME/ai-desk`. Every mutation is a
 * pure `applyAction` call followed by an atomic write by the caller, so tests
 * can exercise the whole model without HTTP or the filesystem. Version-1 files
 * (`task.sessionIds[]`, unlimited sessions) are migrated in memory by
 * `normalizeState`: the first session stays on the task, extra sessions become
 * "子任务 N" subtasks so no session link is lost. Version-3 files gain the
 * user-owned context fields (empty defaults) on the same read/migration path.
 *
 * @module dsh-ai-desk/src/store
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Current state-file schema. */
export const STATE_VERSION = 7

/** User-owned task status; never derived from AI TODOs. */
export const TASK_STATUSES = Object.freeze(['todo', 'doing', 'done'])

/** A new empty store. */
export function emptyState() {
  return { version: STATE_VERSION, projects: [], tasks: [] }
}

/**
 * Resolve the state file from the DSH home directory.
 *
 * @param {NodeJS.ProcessEnv} [env] environment (defaults to `process.env`).
 * @param {string} [home] user home override for tests.
 * @returns {string} absolute state-file path.
 */
export function stateFileFromEnv(env = process.env, home = homedir()) {
  const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  const root = configured !== '' ? configured : join(home, '.dsh')
  return join(root, 'ai-desk', 'state.json')
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function requireString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${label}不能为空`)
  }
  return value.trim()
}

function normalizeProjects(value) {
  if (!Array.isArray(value)) throw new Error('invalid ai-desk state shape')
  const projects = value.map((project) => {
    if (!isRecord(project) || typeof project.id !== 'string' || typeof project.name !== 'string') {
      throw new Error('invalid ai-desk project row')
    }
    return {
      ...project,
      context: typeof project.context === 'string' ? project.context : '',
      archivedAt: typeof project.archivedAt === 'string' && project.archivedAt !== '' ? project.archivedAt : null,
      mainSessionId: typeof project.mainSessionId === 'string' && project.mainSessionId !== '' ? project.mainSessionId : null,
      createdAt: typeof project.createdAt === 'string' ? project.createdAt : '',
      updatedAt: typeof project.updatedAt === 'string' ? project.updatedAt : '',
    }
  })
  return projects
}

/**
 * Version-1 files stored `task.sessionIds[]`. Keep the first as the task's
 * session and turn each extra into a subtask. Subtask ids are deterministic so
 * reading the same v1 file twice yields the same tree before a write occurs.
 */
function migrateV1(value) {
  if (!Array.isArray(value.tasks)) throw new Error('invalid ai-desk state shape')
  const projects = normalizeProjects(value.projects)
  const projectsById = new Map(projects.map((project) => [project.id, project]))
  const tasks = []
  for (const task of value.tasks) {
    if (!isRecord(task) || typeof task.id !== 'string' || typeof task.title !== 'string'
      || typeof task.projectId !== 'string' || !Array.isArray(task.sessionIds)
      || task.sessionIds.some((id) => typeof id !== 'string')) {
      throw new Error('invalid ai-desk task row')
    }
    if (!projectsById.has(task.projectId)) throw new Error('ai-desk task references a missing project')
    const sessionIds = Array.from(new Set(task.sessionIds))
    tasks.push({
      id: task.id,
      projectId: task.projectId,
      parentTaskId: null,
      title: task.title,
      sessionId: sessionIds[0] ?? null,
      createdAt: typeof task.createdAt === 'string' ? task.createdAt : '',
      updatedAt: typeof task.updatedAt === 'string' ? task.updatedAt : '',
    })
    for (let index = 1; index < sessionIds.length; index += 1) {
      tasks.push({
        id: `${task.id}__sub_${index}`,
        projectId: task.projectId,
        parentTaskId: task.id,
        title: `子任务 ${index}`,
        sessionId: sessionIds[index],
        createdAt: typeof task.createdAt === 'string' ? task.createdAt : '',
        updatedAt: typeof task.updatedAt === 'string' ? task.updatedAt : '',
      })
    }
  }
  return { version: 2, projects, tasks }
}

function normalizeState(value) {
  if (!isRecord(value) || typeof value.version !== 'number') {
    throw new Error('invalid ai-desk state shape')
  }
  if (value.version === 1) value = migrateV1(value)
  if (value.version === 2 || value.version === 3 || value.version === 4 || value.version === 5 || value.version === 6) value = { ...value, version: STATE_VERSION }
  if (value.version !== STATE_VERSION) throw new Error('unsupported ai-desk state version')
  if (!Array.isArray(value.projects) || !Array.isArray(value.tasks)) {
    throw new Error('invalid ai-desk state shape')
  }
  const projects = normalizeProjects(value.projects)
  const projectsById = new Map(projects.map((project) => [project.id, project]))
  const tasks = value.tasks.map((task) => {
    if (!isRecord(task) || typeof task.id !== 'string' || typeof task.title !== 'string'
      || typeof task.projectId !== 'string'
      || (task.sessionId !== null && typeof task.sessionId !== 'string')
      || (task.parentTaskId !== null && task.parentTaskId !== undefined && typeof task.parentTaskId !== 'string')) {
      throw new Error('invalid ai-desk task row')
    }
    if (!projectsById.has(task.projectId)) throw new Error('ai-desk task references a missing project')
    const status = task.status === undefined ? 'todo' : task.status
    if (!TASK_STATUSES.includes(status)) throw new Error('invalid ai-desk task status')
    return {
      ...task,
      status,
      goal: typeof task.goal === 'string' ? task.goal : '',
      context: typeof task.context === 'string' ? task.context : '',
      acceptance: typeof task.acceptance === 'string' ? task.acceptance : '',
      archivedAt: typeof task.archivedAt === 'string' && task.archivedAt !== '' ? task.archivedAt : null,
      pinnedAt: typeof task.pinnedAt === 'string' && task.pinnedAt !== '' ? task.pinnedAt : null,
      sessionId: task.sessionId === '' ? null : task.sessionId,
      parentTaskId: typeof task.parentTaskId === 'string' && task.parentTaskId !== '' ? task.parentTaskId : null,
      createdAt: typeof task.createdAt === 'string' ? task.createdAt : '',
      updatedAt: typeof task.updatedAt === 'string' ? task.updatedAt : '',
    }
  })
  const tasksById = new Map()
  for (const task of tasks) {
    if (tasksById.has(task.id)) throw new Error('invalid ai-desk duplicate task id')
    tasksById.set(task.id, task)
  }
  for (const task of tasks) {
    if (task.parentTaskId !== null) {
      const parent = tasksById.get(task.parentTaskId)
      if (parent === undefined) throw new Error('ai-desk subtask references a missing task')
      if (parent.parentTaskId !== null) throw new Error('ai-desk subtasks can only be one level deep')
      if (parent.projectId !== task.projectId) throw new Error('ai-desk subtask belongs to a different project')
    }
  }
  const sessions = new Set()
  for (const task of tasks) {
    if (task.sessionId === null) continue
    if (sessions.has(task.sessionId)) throw new Error('ai-desk session is assigned to more than one task')
    sessions.add(task.sessionId)
  }
  for (const project of projects) {
    if (project.mainSessionId === null) continue
    if (sessions.has(project.mainSessionId)) throw new Error('ai-desk main conversation session is also assigned to a task')
    sessions.add(project.mainSessionId)
  }
  return { version: STATE_VERSION, projects, tasks }
}

/**
 * Read the store. A missing file is an empty store. An unreadable state is
 * moved aside as `state.json.corrupt-<timestamp>` so the next write cannot
 * silently destroy the damaged bytes. Version-1 files are migrated in memory;
 * the next action persists the current shape.
 *
 * @param {string} file absolute state-file path.
 * @returns {{version:number, projects:object[], tasks:object[]}} validated state.
 */
export function readState(file) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyState()
    throw error
  }
  try {
    return normalizeState(JSON.parse(raw))
  } catch (error) {
    const quarantine = file + '.corrupt-' + Date.now()
    try {
      renameSync(file, quarantine)
      console.warn(`dsh-ai-desk: state file was invalid; moved it to ${quarantine}`)
    } catch {
      console.warn('dsh-ai-desk: state file was invalid and could not be moved aside')
    }
    return emptyState()
  }
}

/**
 * Write the store atomically: a sibling temp file followed by rename.
 *
 * @param {string} file absolute state-file path.
 * @param {{version:number, projects:object[], tasks:object[]}} state validated state.
 */
export function writeState(file, state) {
  mkdirSync(dirname(file), { recursive: true })
  const body = JSON.stringify(state, null, 2) + '\n'
  const temporary = `${file}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(temporary, body, 'utf8')
  renameSync(temporary, file)
}

function findProject(state, projectId) {
  const project = state.projects.find((candidate) => candidate.id === projectId)
  if (project === undefined) throw new Error('找不到该项目')
  return project
}

function findTask(state, taskId) {
  const task = state.tasks.find((candidate) => candidate.id === taskId)
  if (task === undefined) throw new Error('找不到该任务')
  return task
}

/**
 * Apply one state action without mutating the input.
 *
 * Actions: createProject, renameProject, deleteProject, createTask,
 * createSubtask, renameTask, setTaskStatus, setProjectContext, setTaskContext,
 * archiveProject, restoreProject, archiveTask, restoreTask, pinTask, unpinTask,
 * reorderTask, deleteTask, moveTask, linkSession, moveSession, unlinkSession.
 *
 * A task node has one `sessionId` slot. linkSession replaces the task's
 * previous session (the old session is unlinked, not deleted) and rejects a
 * session owned by another task; moveSession does the one-step reassignment
 * used by the session context menu. moveTask only accepts a top-level task
 * and carries its subtasks to the target project. Deleting a task also deletes
 * its subtasks; deleting a project deletes all of its task nodes. reorderTask
 * only reorders siblings with the same projectId and parentTaskId — it can
 * never change a task’s project, parent, session or status.
 *
 * Context fields are user-owned text: a project has one `context`; a task has
 * `goal`, `context` and `acceptance`; projects also carry `mainSessionId`
 * (one optional project-level main conversation). Projects and tasks carry an
 * `archivedAt` timestamp (null when active), and tasks carry `pinnedAt`
 * (null when not in the task pin list). setTaskContext updates only the fields
 * present in the action, so a form can save them independently.
 *
 * @param {{version:number, projects:object[], tasks:object[]}} previous state.
 * @param {{action:string} & Record<string, unknown>} action action payload.
 * @returns {{version:number, projects:object[], tasks:object[]}} next state.
 */
export function applyAction(previous, action) {
  if (!isRecord(action) || typeof action.action !== 'string') throw new Error('无效操作')
  const base = previous.version === STATE_VERSION ? previous : normalizeState(previous)
  const state = {
    version: STATE_VERSION,
    projects: base.projects.map((project) => ({ ...project })),
    tasks: base.tasks.map((task) => ({ ...task })),
  }
  const at = new Date().toISOString()

  switch (action.action) {
    case 'createProject': {
      const name = requireString(action.name, '项目名称')
      const project = { id: 'p_' + randomUUID(), name, context: '', archivedAt: null, mainSessionId: null, createdAt: at, updatedAt: at }
      state.projects.push(project)
      return state
    }
    case 'renameProject': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      project.name = requireString(action.name, '项目名称')
      project.updatedAt = at
      return state
    }
    case 'setProjectContext': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      if (typeof action.context !== 'string') throw new Error('项目背景必须是文本')
      project.context = action.context.trim()
      project.updatedAt = at
      return state
    }
    case 'archiveProject': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      if (project.archivedAt === null) {
        project.archivedAt = at
        project.updatedAt = at
      }
      return state
    }
    case 'restoreProject': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      if (project.archivedAt !== null) {
        project.archivedAt = null
        project.updatedAt = at
      }
      return state
    }
    case 'deleteProject': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      state.projects = state.projects.filter((candidate) => candidate.id !== project.id)
      state.tasks = state.tasks.filter((task) => task.projectId !== project.id)
      return state
    }
    case 'createTask': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      const title = requireString(action.title, '任务名称')
      state.tasks.unshift({
        id: 't_' + randomUUID(),
        projectId: project.id,
        parentTaskId: null,
        title,
        sessionId: null,
        status: 'todo',
        goal: '',
        context: '',
        acceptance: '',
        archivedAt: null,
        pinnedAt: null,
        createdAt: at,
        updatedAt: at,
      })
      return state
    }
    case 'createSubtask': {
      const parent = findTask(state, requireString(action.parentTaskId, '任务'))
      if (parent.parentTaskId !== null) throw new Error('子任务下不能再创建子任务')
      const title = requireString(action.title, '子任务名称')
      state.tasks.unshift({
        id: 't_' + randomUUID(),
        projectId: parent.projectId,
        parentTaskId: parent.id,
        title,
        sessionId: null,
        status: 'todo',
        goal: '',
        context: '',
        acceptance: '',
        archivedAt: null,
        pinnedAt: null,
        createdAt: at,
        updatedAt: at,
      })
      parent.updatedAt = at
      return state
    }
    case 'renameTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      task.title = requireString(action.title, '任务名称')
      task.updatedAt = at
      return state
    }
    case 'setTaskContext': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      let changed = false
      for (const [field, label] of [['goal', '任务目标'], ['context', '任务上下文'], ['acceptance', '验收标准']]) {
        if (action[field] === undefined) continue
        if (typeof action[field] !== 'string') throw new Error(label + '必须是文本')
        task[field] = action[field].trim()
        changed = true
      }
      if (changed) task.updatedAt = at
      return state
    }
    case 'setTaskStatus': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      if (!TASK_STATUSES.includes(action.status)) throw new Error('无效的任务状态')
      task.status = action.status
      task.updatedAt = at
      return state
    }
    case 'reorderTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const target = findTask(state, requireString(action.targetTaskId, '目标任务'))
      if (action.position !== 'before' && action.position !== 'after') throw new Error('无效的排序位置')
      if (task.id === target.id) return state
      if (task.projectId !== target.projectId || task.parentTaskId !== target.parentTaskId) {
        throw new Error('只能在同一个项目内的同级任务之间排序')
      }
      const moving = state.tasks.find((candidate) => candidate.id === task.id)
      state.tasks = state.tasks.filter((candidate) => candidate.id !== task.id)
      const targetIndex = state.tasks.findIndex((candidate) => candidate.id === target.id)
      if (targetIndex === -1) throw new Error('找不到目标任务')
      state.tasks.splice(targetIndex + (action.position === 'after' ? 1 : 0), 0, moving)
      moving.updatedAt = at
      return state
    }
    case 'moveTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      if (task.parentTaskId !== null) throw new Error('子任务不能移动到其他项目')
      const project = findProject(state, requireString(action.projectId, '项目'))
      for (const candidate of state.tasks) {
        if (candidate.id === task.id || candidate.parentTaskId === task.id) {
          candidate.projectId = project.id
          candidate.updatedAt = at
        }
      }
      return state
    }
    case 'pinTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      if (task.pinnedAt === null) {
        task.pinnedAt = at
        task.updatedAt = at
      }
      return state
    }
    case 'unpinTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      if (task.pinnedAt !== null) {
        task.pinnedAt = null
        task.updatedAt = at
      }
      return state
    }
    case 'archiveTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      if (task.archivedAt === null) {
        task.archivedAt = at
        task.updatedAt = at
      }
      return state
    }
    case 'restoreTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      if (task.archivedAt !== null) {
        task.archivedAt = null
        task.updatedAt = at
      }
      return state
    }
    case 'deleteTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const removed = new Set(state.tasks.filter((candidate) => candidate.parentTaskId === task.id).map((candidate) => candidate.id))
      removed.add(task.id)
      state.tasks = state.tasks.filter((candidate) => !removed.has(candidate.id))
      return state
    }
    case 'linkSession': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const sessionId = requireString(action.sessionId, '会话')
      const owner = state.tasks.find((candidate) => candidate.id !== task.id && candidate.sessionId === sessionId)
      if (owner !== undefined) throw new Error(`该会话已属于任务「${owner.title}」`)
      const mainOwner = state.projects.find((candidate) => candidate.mainSessionId === sessionId)
      if (mainOwner !== undefined) throw new Error(`该会话已属于项目「${mainOwner.name}」的项目会话`)
      if (task.sessionId !== sessionId) {
        task.sessionId = sessionId
        task.updatedAt = at
      }
      return state
    }
    case 'moveSession': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const sessionId = requireString(action.sessionId, '会话')
      for (const candidate of state.tasks) {
        if (candidate.sessionId === sessionId) candidate.sessionId = null
      }
      for (const candidate of state.projects) {
        if (candidate.mainSessionId === sessionId) candidate.mainSessionId = null
      }
      task.sessionId = sessionId
      task.updatedAt = at
      return state
    }
    case 'unlinkSession': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const sessionId = requireString(action.sessionId, '会话')
      if (task.sessionId === sessionId) {
        task.sessionId = null
        task.updatedAt = at
      }
      return state
    }
    case 'linkMainSession': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      const sessionId = requireString(action.sessionId, '会话')
      const taskOwner = state.tasks.find((candidate) => candidate.sessionId === sessionId)
      if (taskOwner !== undefined) throw new Error(`该会话已属于任务「${taskOwner.title}」`)
      const mainOwner = state.projects.find((candidate) => candidate.id !== project.id && candidate.mainSessionId === sessionId)
      if (mainOwner !== undefined) throw new Error(`该会话已属于项目「${mainOwner.name}」的项目会话`)
      if (project.mainSessionId !== sessionId) {
        project.mainSessionId = sessionId
        project.updatedAt = at
      }
      return state
    }
    case 'unlinkMainSession': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      const sessionId = requireString(action.sessionId, '会话')
      if (project.mainSessionId === sessionId) {
        project.mainSessionId = null
        project.updatedAt = at
      }
      return state
    }
    default:
      throw new Error(`未知操作：${action.action}`)
  }
}
