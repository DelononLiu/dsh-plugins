/**
 * Loopback-only HTTP surface for the 项目区.
 *
 * The browser half fetches the page origin's `/api/dsh-ai-desk/*` routes; the
 * same-origin cookie already authenticates the user. Like dsh-source-control,
 * every route additionally refuses non-loopback sockets. The state lives in
 * `$DSH_HOME/ai-desk/state.json` (see src/store.js), not in any workspace.
 *
 * @module dsh-ai-desk/src/route
 */

import { applyAction, readState, stateFileFromEnv, writeState } from './store.js'

/** All routes live under one prefix the Host webserver owns. */
export const ROUTE_PATH = '/api/dsh-ai-desk'

const MAX_BODY_BYTES = 64 * 1024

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

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/**
 * Build the webserver route for a state file.
 *
 * @param {{ stateFile?: string }} [options] test seam: the state file path.
 * @returns {{ kind: string, path: string, handler: Function }} webserver route.
 */
export function createRoute(options = {}) {
  const stateFile = options.stateFile ?? stateFileFromEnv()
  return {
    kind: 'prefix',
    path: ROUTE_PATH,
    handler(req, res) {
      handle(req, res, stateFile).catch((error) => {
        if (!res.headersSent) writeJson(res, 500, { ok: false, error: messageOf(error) })
      })
    },
  }
}

async function handle(req, res, stateFile) {
  if (!isLoopback(req)) {
    writeJson(res, 403, { ok: false, error: 'forbidden' })
    return
  }

  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const path = url.pathname

  if (path === ROUTE_PATH + '/state') {
    if (req.method !== 'GET') {
      writeJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    writeJson(res, 200, { ok: true, state: readState(stateFile) })
    return
  }

  if (path === ROUTE_PATH + '/action') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { ok: false, error: 'method not allowed' })
      return
    }
    try {
      const body = await readBody(req)
      const before = readState(stateFile)
      const after = applyAction(before, body)
      writeState(stateFile, after)
      writeJson(res, 200, { ok: true, state: after })
    } catch (error) {
      writeJson(res, 400, { ok: false, error: messageOf(error) })
    }
    return
  }

  writeJson(res, 404, { ok: false, error: 'not found' })
}
