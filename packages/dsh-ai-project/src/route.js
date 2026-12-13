/**
 * Loopback-only read API for the Task Operations client.
 *
 * The client never reads project files directly; it asks this route for the
 * normalized list/detail and executes actions through the existing Host
 * slash commands (`ctx.remote.commands.execute`). No write route exists here.
 *
 * @module dsh-ai-project/src/route
 */

import { createProject } from './project.js'
import { countByTurn, taskState } from './model.js'
import { validateTask, validateTasks } from './validate.js'

export const ROUTE_PATH = '/api/dsh-ai-project'

function isLoopback(req) {
  const address = req.socket?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function writeJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function summary(task, project, root) {
  return {
    id: task.id,
    number: task.number,
    type: task.type,
    title: task.title,
    stage: task.stage,
    turn: task.turn,
    priority: task.priority,
    createdAt: task.createdAt,
    session: task.session,
    acceptance: task.acceptance.length,
    verify: task.verify.length,
    records: task.records,
    state: taskState(task),
    file: project.relativePath(root, task.target),
  }
}

async function readList(ctx, config, url) {
  const cwd = url.searchParams.get('cwd') ?? ''
  const project = createProject(ctx.fs)
  const root = await project.resolveRoot({ configRoot: config.root, cwd })
  const scan = await project.scanTasks(root, config.tasksDir)
  const report = validateTasks(scan.tasks)
  return {
    ok: true,
    dirExists: scan.dirExists,
    counts: countByTurn(scan.tasks),
    skipped: scan.skipped,
    errors: report.errors,
    tasks: scan.tasks.map(task => summary(task, project, root)),
  }
}

async function readDetail(ctx, config, url) {
  const cwd = url.searchParams.get('cwd') ?? ''
  const id = url.searchParams.get('id') ?? ''
  const project = createProject(ctx.fs)
  const root = await project.resolveRoot({ configRoot: config.root, cwd })
  const scan = await project.scanTasks(root, config.tasksDir)
  const needle = id.toLowerCase()
  const task = scan.tasks.find(candidate => candidate.id.toLowerCase() === needle
    || candidate.fileStem.toLowerCase() === needle)
  if (task === undefined) return { ok: false, error: `没有匹配 "${id}" 的 Task` }
  const report = validateTask(task)
  return {
    ok: true,
    task: {
      ...summary(task, project, root),
      raw: task.raw,
      body: task.body,
      specs: task.specs,
      deps: task.deps,
      verifyCommands: task.verify,
      protectedHash: task.protectedHash,
      acceptanceItems: task.acceptance,
      warnings: task.warnings,
      errors: report.errors,
    },
  }
}

/**
 * Build the webserver route for one plugin instance.
 * @param {{ config: object, fs: object }} deps
 */
export function createRoute({ config, fs }) {
  const ctx = { fs }
  return {
    kind: 'prefix',
    path: ROUTE_PATH,
    handler(req, res) {
      if (!isLoopback(req)) {
        writeJson(res, 403, { ok: false, error: 'forbidden' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname === `${ROUTE_PATH}/tasks` && req.method === 'GET') {
        readList(ctx, config, url).then(
          value => writeJson(res, 200, value),
          error => writeJson(res, 400, { ok: false, error: messageOf(error) }),
        )
        return
      }
      if (url.pathname === `${ROUTE_PATH}/task` && req.method === 'GET') {
        readDetail(ctx, config, url).then(
          value => writeJson(res, value.ok ? 200 : 404, value),
          error => writeJson(res, 400, { ok: false, error: messageOf(error) }),
        )
        return
      }
      writeJson(res, 404, { ok: false, error: 'not found' })
    },
  }
}
