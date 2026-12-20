/**
 * Durable store for the 项目区 tree.
 *
 * The data lives outside every workspace: a project is a long-lived container
 * for tasks, and a task links the sessions (threads) that execute it. No
 * workspace id is stored here — a session already carries its own cwd.
 *
 * State is one small JSON file under `$DSH_HOME/ai-desk`. Every mutation is a
 * pure `applyAction` call followed by an atomic write by the caller, so tests
 * can exercise the whole model without HTTP or the filesystem.
 *
 * @module dsh-ai-desk/src/store
 */

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Current state-file schema. */
export const STATE_VERSION = 1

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

function normalizeState(value) {
  if (!isRecord(value) || typeof value.version !== 'number' || !Array.isArray(value.projects) || !Array.isArray(value.tasks)) {
    throw new Error('invalid ai-desk state shape')
  }
  const projects = value.projects.map((project) => {
    if (!isRecord(project) || typeof project.id !== 'string' || typeof project.name !== 'string') {
      throw new Error('invalid ai-desk project row')
    }
    return {
      ...project,
      createdAt: typeof project.createdAt === 'string' ? project.createdAt : '',
      updatedAt: typeof project.updatedAt === 'string' ? project.updatedAt : '',
    }
  })
  const projectsById = new Map(projects.map((project) => [project.id, project]))
  const tasks = value.tasks.map((task) => {
    if (!isRecord(task) || typeof task.id !== 'string' || typeof task.title !== 'string'
      || typeof task.projectId !== 'string' || !Array.isArray(task.sessionIds)
      || task.sessionIds.some((id) => typeof id !== 'string')) {
      throw new Error('invalid ai-desk task row')
    }
    if (!projectsById.has(task.projectId)) throw new Error('ai-desk task references a missing project')
    return {
      ...task,
      sessionIds: Array.from(new Set(task.sessionIds)),
      createdAt: typeof task.createdAt === 'string' ? task.createdAt : '',
      updatedAt: typeof task.updatedAt === 'string' ? task.updatedAt : '',
    }
  })
  return { version: value.version, projects, tasks }
}

/**
 * Read the store. A missing file is an empty store. An unreadable state is
 * moved aside as `state.json.corrupt-<timestamp>` so the next write cannot
 * silently destroy the damaged bytes.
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
 * Actions: createProject, renameProject, deleteProject, createTask, renameTask,
 * deleteTask, moveTask, linkSession, moveSession, unlinkSession. linkSession
 * keeps the one-task-per-session invariant strict; moveSession performs the
 * one-step reassignment used by the session context menu; moveTask changes a
 * task's owning project.
 *
 * @param {{version:number, projects:object[], tasks:object[]}} previous state.
 * @param {{action:string} & Record<string, unknown>} action action payload.
 * @returns {{version:number, projects:object[], tasks:object[]}} next state.
 */
export function applyAction(previous, action) {
  if (!isRecord(action) || typeof action.action !== 'string') throw new Error('无效操作')
  const state = {
    version: previous.version,
    projects: previous.projects.map((project) => ({ ...project })),
    tasks: previous.tasks.map((task) => ({ ...task, sessionIds: [...task.sessionIds] })),
  }
  const at = new Date().toISOString()

  switch (action.action) {
    case 'createProject': {
      const name = requireString(action.name, '项目名称')
      const project = { id: 'p_' + randomUUID(), name, createdAt: at, updatedAt: at }
      state.projects.push(project)
      return state
    }
    case 'renameProject': {
      const project = findProject(state, requireString(action.projectId, '项目'))
      project.name = requireString(action.name, '项目名称')
      project.updatedAt = at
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
      state.tasks.push({
        id: 't_' + randomUUID(),
        projectId: project.id,
        title,
        sessionIds: [],
        createdAt: at,
        updatedAt: at,
      })
      return state
    }
    case 'renameTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      task.title = requireString(action.title, '任务名称')
      task.updatedAt = at
      return state
    }
    case 'moveTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const project = findProject(state, requireString(action.projectId, '项目'))
      task.projectId = project.id
      task.updatedAt = at
      return state
    }
    case 'deleteTask': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      state.tasks = state.tasks.filter((candidate) => candidate.id !== task.id)
      return state
    }
    case 'linkSession': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const sessionId = requireString(action.sessionId, '会话')
      const owner = state.tasks.find((candidate) => candidate.id !== task.id && candidate.sessionIds.includes(sessionId))
      if (owner !== undefined) throw new Error(`该会话已属于任务「${owner.title}」`)
      if (!task.sessionIds.includes(sessionId)) task.sessionIds.push(sessionId)
      task.updatedAt = at
      return state
    }
    case 'moveSession': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const sessionId = requireString(action.sessionId, '会话')
      for (const candidate of state.tasks) {
        if (candidate.id === task.id) continue
        if (candidate.sessionIds.includes(sessionId)) {
          candidate.sessionIds = candidate.sessionIds.filter((id) => id !== sessionId)
        }
      }
      if (!task.sessionIds.includes(sessionId)) task.sessionIds.push(sessionId)
      task.updatedAt = at
      return state
    }
    case 'unlinkSession': {
      const task = findTask(state, requireString(action.taskId, '任务'))
      const sessionId = requireString(action.sessionId, '会话')
      task.sessionIds = task.sessionIds.filter((id) => id !== sessionId)
      task.updatedAt = at
      return state
    }
    default:
      throw new Error(`未知操作：${action.action}`)
  }
}
