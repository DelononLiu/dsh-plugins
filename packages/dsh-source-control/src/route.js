/**
 * Loopback-only HTTP surface for the Source Control panel.
 *
 * The Client half fetches these routes on the page origin, so it needs no
 * Typert Remote and no generated client. Routes answer on loopback only and
 * every path is validated before git runs.
 *
 * @module dsh-source-control/route
 */
import {
  isWorkspacePath, readBranch, readCommitDetail, readCommits, readDiff, readStatus, runOperation, safeRelativePath,
} from './git.js'

/** All routes live under one prefix the Host webserver can own. */
export const ROUTE_PATH = '/api/dsh-source-control'

const MAX_BODY_BYTES = 2 * 1024 * 1024

/**
 * Build the webserver route.
 *
 * @param {{ timeoutMs: number, maxDiffBytes: number }} config
 * @returns {{ kind: string, path: string, handler: Function }}
 */
export function createRoute(config) {
  return {
    kind: 'prefix',
    path: ROUTE_PATH,
    handler(req, res) {
      handle(req, res, config).catch((error) => {
        if (!res.headersSent) writeJson(res, 500, { ok: false, error: messageOf(error) })
      })
    },
  }
}

/**
 * @param {object} req
 * @param {object} res
 * @param {{ timeoutMs: number, maxDiffBytes: number }} config
 */
async function handle(req, res, config) {
  if (!isLoopback(req)) {
    writeJson(res, 403, { ok: false, error: 'forbidden' })
    return
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const path = url.pathname

  if (path === ROUTE_PATH + '/status') {
    if (req.method !== 'GET') {
      writeJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const cwd = url.searchParams.get('cwd') ?? ''
    if (!isWorkspacePath(cwd)) {
      writeJson(res, 400, { ok: false, error: '工作区目录不存在' })
      return
    }
    writeJson(res, 200, await readStatus(cwd, config.timeoutMs))
    return
  }

  if (path === ROUTE_PATH + '/branch') {
    if (req.method !== 'GET') {
      writeJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const cwd = url.searchParams.get('cwd') ?? ''
    if (!isWorkspacePath(cwd)) {
      writeJson(res, 400, { ok: false, error: '工作区目录不存在' })
      return
    }
    writeJson(res, 200, await readBranch(cwd, config.timeoutMs))
    return
  }

  if (path === ROUTE_PATH + '/commits') {
    if (req.method !== 'GET') {
      writeJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const cwd = url.searchParams.get('cwd') ?? ''
    if (!isWorkspacePath(cwd)) {
      writeJson(res, 400, { ok: false, error: '仓库目录不存在' })
      return
    }
    const limit = url.searchParams.get('limit')
    writeJson(res, 200, await readCommits(cwd, {
      limit: limit === null ? undefined : Number(limit),
      timeoutMs: config.timeoutMs,
    }))
    return
  }

  if (path === ROUTE_PATH + '/commit') {
    if (req.method !== 'GET') {
      writeJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const cwd = url.searchParams.get('cwd') ?? ''
    if (!isWorkspacePath(cwd)) {
      writeJson(res, 400, { ok: false, error: '仓库目录不存在' })
      return
    }
    writeJson(res, 200, await readCommitDetail(cwd, url.searchParams.get('hash') ?? '', {
      timeoutMs: config.timeoutMs,
      maxBytes: config.maxDiffBytes,
    }))
    return
  }

  if (path === ROUTE_PATH + '/diff') {
    if (req.method !== 'GET') {
      writeJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const cwd = url.searchParams.get('cwd') ?? ''
    const relPath = safeRelativePath(url.searchParams.get('path'))
    const staged = url.searchParams.get('staged') === '1'
    if (!isWorkspacePath(cwd) || relPath === null) {
      writeJson(res, 400, { ok: false, error: '参数无效' })
      return
    }
    writeJson(res, 200, await readDiff(cwd, relPath, staged, config.timeoutMs, config.maxDiffBytes))
    return
  }

  if (path === ROUTE_PATH + '/op') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      writeJson(res, 400, { ok: false, error: messageOf(error) })
      return
    }
    const cwd = typeof body?.cwd === 'string' ? body.cwd : ''
    if (!isWorkspacePath(cwd)) {
      writeJson(res, 400, { ok: false, error: '仓库目录不存在' })
      return
    }
    writeJson(res, 200, await runOperation(body?.op, cwd, body, { timeoutMs: config.timeoutMs }))
    return
  }

  writeJson(res, 404, { ok: false, error: 'not found' })
}

/**
 * Read a bounded JSON body.
 *
 * @param {object} req
 * @returns {Promise<object>}
 */
async function readJsonBody(req) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) throw new Error('empty request body')
  const text = Buffer.concat(chunks).toString('utf8')
  try {
    const value = JSON.parse(text)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('body must be an object')
    return value
  } catch (error) {
    throw new Error('invalid JSON body: ' + messageOf(error))
  }
}

/**
 * Whether the request came from the local machine.
 *
 * @param {object} req
 * @returns {boolean}
 */
export function isLoopback(req) {
  const address = req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/**
 * @param {object} res
 * @param {number} status
 * @param {object} body
 */
function writeJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

/** @param {unknown} error @returns {string} */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
