/**
 * Loopback-only HTTP surface for dsh-remote-dev.
 *
 * The Settings page and the remote file browser are browser halves, so they
 * talk to the Host over the page origin. Four routes:
 *
 *   GET  /api/dsh-remote-dev/devices      profiles + protocol capabilities
 *   POST /api/dsh-remote-dev/devices/op   save | delete | test
 *   GET  /api/dsh-remote-dev/list         one remote directory
 *   GET  /api/dsh-remote-dev/read         one remote file (base64, bounded)
 *   GET  /api/dsh-remote-dev/probe        connection probe (user/host/home)
 *
 * Every route answers loopback requests only; every path is validated before a
 * shell script is built; every shell script carries its path base64-encoded.
 *
 * @module dsh-remote-dev/routes
 */
import {
  describeFailure,
  normalizeRemotePath,
  buildListScript,
  buildProbeScript,
  buildReadScript,
  failureDetail,
  parseListing,
  parseProbe,
  parseRead,
  remoteParent,
} from './scripts.js'
import { normalizeDevice } from './devices.js'
import { readSshConfigHosts } from './ssh-config.js'

/** All routes live under one prefix the Host webserver can own. */
export const ROUTE_PATH = '/api/dsh-remote-dev'

const MAX_BODY_BYTES = 1024 * 1024

/**
 * Build the webserver route.
 *
 * @param {{store: object, runner: object, config: object, mountWorkspace?: Function}} deps
 * @returns {{kind: string, path: string, handler: Function}}
 */
export function createRoute({ store, runner, config, mountWorkspace }) {
  return {
    kind: 'prefix',
    path: ROUTE_PATH,
    handler(req, res) {
      handle(req, res, { store, runner, config, mountWorkspace }).catch((error) => {
        if (!res.headersSent) writeJson(res, 500, { ok: false, error: messageOf(error) })
      })
    },
  }
}

/**
 * @param {object} req
 * @param {object} res
 * @param {{store: object, runner: object, config: object}} deps
 */
async function handle(req, res, deps) {
  if (!isLoopback(req)) {
    writeJson(res, 403, { ok: false, error: 'forbidden' })
    return
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const path = url.pathname

  if (path === ROUTE_PATH + '/devices') {
    if (req.method !== 'GET') return methodNotAllowed(res)
    const devices = await deps.store.list()
    const capabilities = await deps.runner.availability()
    writeJson(res, 200, { ok: true, devices, capabilities, mountRootName: deps.config.mountRootName })
    return
  }

  if (path === ROUTE_PATH + '/devices/op') {
    if (req.method !== 'POST') return methodNotAllowed(res)
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      writeJson(res, 400, { ok: false, error: messageOf(error) })
      return
    }
    const action = body?.action
    if (action === 'save') {
      let saved
      try {
        saved = await deps.store.upsert(body.device)
      } catch (error) {
        writeJson(res, 400, { ok: false, error: messageOf(error) })
        return
      }
      writeJson(res, 200, { ok: true, device: saved })
      return
    }
    if (action === 'delete') {
      const removed = await deps.store.remove(body?.id)
      if (!removed) {
        writeJson(res, 404, { ok: false, error: 'unknown device' })
        return
      }
      writeJson(res, 200, { ok: true })
      return
    }
    if (action === 'test') {
      let device
      try {
        device = await resolveTestDevice(deps.store, body?.device)
      } catch (error) {
        writeJson(res, 400, { ok: false, error: messageOf(error) })
        return
      }
      if (device === undefined) {
        writeJson(res, 400, { ok: false, error: 'device is required' })
        return
      }
      const info = await probeDevice(deps, device)
      writeJson(res, 200, info.ok === true ? info : { ...info })
      return
    }
    writeJson(res, 400, { ok: false, error: "action must be 'save', 'delete' or 'test'" })
    return
  }

  if (path === ROUTE_PATH + '/mount') {
    if (req.method !== 'POST') return methodNotAllowed(res)
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      writeJson(res, 400, { ok: false, error: messageOf(error) })
      return
    }
    const device = await requireDevice(deps.store, res, body?.device)
    if (device === undefined) return
    if (device.enabled !== true) {
      writeJson(res, 200, { ok: false, error: 'device is disabled' })
      return
    }
    const requested = body?.path === undefined || body.path === '' ? '' : normalizeRemotePath(body.path)
    if (requested === null) {
      writeJson(res, 400, { ok: false, error: 'path must be an absolute POSIX path' })
      return
    }
    if (typeof deps.mountWorkspace !== 'function') {
      writeJson(res, 200, { ok: false, error: 'the workspace registry is unavailable; mount from a Desktop session' })
      return
    }
    const remotePath = requested === '' ? (device.defaultPath === '' ? '/' : device.defaultPath) : requested
    try {
      const mounted = await deps.mountWorkspace(device, remotePath)
      writeJson(res, 200, { ok: true, deviceId: device.id, remotePath, ...mounted })
    } catch (error) {
      writeJson(res, 200, { ok: false, error: messageOf(error) })
    }
    return
  }

  if (path === ROUTE_PATH + '/list') {
    if (req.method !== 'GET') return methodNotAllowed(res)
    const device = await requireDevice(deps.store, res, url.searchParams.get('device'))
    if (device === undefined) return
    if (device.enabled !== true) {
      writeJson(res, 200, { ok: false, error: 'device is disabled' })
      return
    }
    const requested = normalizeRemotePath(url.searchParams.get('path') ?? '')
    if (requested === null) {
      writeJson(res, 400, { ok: false, error: 'path must be an absolute POSIX path' })
      return
    }
    const result = await deps.runner.runDevice(device, buildListScript(requested, deps.config.maxListEntries), {
      timeoutMs: deps.config.listTimeoutMs,
    })
    if (result.ok !== true) {
      writeJson(res, 200, { ok: false, error: listFailure(result) })
      return
    }
    const listing = parseListing(result.stdout)
    if (listing === null) {
      writeJson(res, 200, { ok: false, error: describeFailure(result, 'list') })
      return
    }
    writeJson(res, 200, {
      ok: true,
      listing: {
        ...listing,
        parent: remoteParent(listing.path),
      },
    })
    return
  }

  if (path === ROUTE_PATH + '/read') {
    if (req.method !== 'GET') return methodNotAllowed(res)
    const device = await requireDevice(deps.store, res, url.searchParams.get('device'))
    if (device === undefined) return
    if (device.enabled !== true) {
      writeJson(res, 200, { ok: false, error: 'device is disabled' })
      return
    }
    const filePath = normalizeRemotePath(url.searchParams.get('path') ?? '')
    if (filePath === null || filePath === '' || filePath === '/') {
      writeJson(res, 400, { ok: false, error: 'path must be an absolute file path' })
      return
    }
    const requestedBytes = Number.parseInt(url.searchParams.get('maxBytes') ?? '', 10)
    const maxBytes = Number.isSafeInteger(requestedBytes) && requestedBytes > 0
      ? Math.min(requestedBytes, deps.config.maxPreviewBytes)
      : deps.config.maxPreviewBytes
    const result = await deps.runner.runDevice(device, buildReadScript(filePath, maxBytes), {
      timeoutMs: deps.config.readTimeoutMs,
    })
    if (result.ok !== true) {
      writeJson(res, 200, { ok: false, error: readFailure(result) })
      return
    }
    const parsed = parseRead(result.stdout)
    if (parsed === null) {
      writeJson(res, 200, { ok: false, error: describeFailure(result, 'read') })
      return
    }
    writeJson(res, 200, {
      ok: true,
      file: {
        path: filePath,
        size: parsed.size,
        returned: Math.ceil((parsed.base64.length * 3) / 4),
        truncated: parsed.size > maxBytes,
        base64: parsed.base64,
      },
    })
    return
  }

  if (path === ROUTE_PATH + '/ssh-config') {
    if (req.method !== 'GET') return methodNotAllowed(res)
    const listed = await readSshConfigHosts(
      typeof deps.config.sshConfigFile === 'string' && deps.config.sshConfigFile !== ''
        ? { file: deps.config.sshConfigFile }
        : {},
    )
    writeJson(res, 200, { ok: true, ...listed })
    return
  }

  if (path === ROUTE_PATH + '/probe') {
    if (req.method !== 'GET') return methodNotAllowed(res)
    const device = await requireDevice(deps.store, res, url.searchParams.get('device'))
    if (device === undefined) return
    writeJson(res, 200, await probeDevice(deps, device))
    return
  }

  writeJson(res, 404, { ok: false, error: 'not found' })
}

/**
 * Resolve a device named by one query parameter, answering 404/400 itself.
 *
 * @param {object} store
 * @param {object} res
 * @param {string|null} id
 * @returns {Promise<object|undefined>}
 */
async function requireDevice(store, res, id) {
  if (typeof id !== 'string' || id === '') {
    writeJson(res, 400, { ok: false, error: 'device is required' })
    return undefined
  }
  const device = await store.get(id)
  if (device === undefined) {
    writeJson(res, 404, { ok: false, error: 'unknown device' })
    return undefined
  }
  return device
}

/**
 * Resolve the device a `test` action probes: a saved id or an unsaved draft.
 *
 * @param {object} store
 * @param {unknown} input
 * @returns {Promise<object|undefined>}
 */
async function resolveTestDevice(store, input) {
  if (typeof input !== 'object' || input === null) return undefined
  if (typeof input.id === 'string' && input.id !== '') {
    const saved = await store.get(input.id)
    if (saved !== undefined) return saved
  }
  return normalizeDevice({ ...input, id: undefined })
}

/**
 * Probe one device and return the JSON body for the route.
 *
 * @param {{runner: object, config: object}} deps
 * @param {object} device
 * @returns {Promise<object>}
 */
async function probeDevice(deps, device) {
  const startedAt = Date.now()
  const result = await deps.runner.runDevice(device, buildProbeScript(), {
    timeoutMs: deps.config.probeTimeoutMs,
  })
  if (result.ok !== true) {
    return { ok: false, error: describeFailure(result, 'probe') }
  }
  const info = parseProbe(result.stdout)
  if (info === null) {
    return { ok: false, error: describeFailure(result, 'probe') }
  }
  const effective = await resolveEffective(deps, device)
  return { ok: true, info, effective, durationMs: Date.now() - startedAt }
}

/**
 * Resolve the connection facts the local SSH client will actually use.
 *
 * `ssh -G` is offline: it prints the merged config without connecting, so the
 * panel can show the effective user/host/port/key next to a successful probe.
 *
 * @param {{runner: object}} deps
 * @param {object} device
 * @returns {Promise<object|undefined>}
 */
async function resolveEffective(deps, device) {
  if (device?.protocol === 'wsl') {
    return {
      kind: 'wsl',
      distro: device.wsl?.distro === '' ? '' : device.wsl?.distro,
      user: device.wsl?.user === '' ? '' : device.wsl?.user,
    }
  }
  if (device?.protocol !== 'ssh') return undefined
  if (typeof deps.runner.runArgv !== 'function') return undefined
  const result = await deps.runner.runArgv(['ssh', '-G', device.ssh.host], { timeoutMs: 10_000 })
  if (result.ok !== true) return undefined
  const fields = {}
  for (const line of String(result.stdout).split(/\r?\n/u)) {
    const match = /^([a-z]+)\s+(.*)$/u.exec(line.trim())
    if (match === null) continue
    if (fields[match[1]] === undefined && match[2] !== '') fields[match[1]] = match[2]
  }
  return {
    kind: 'ssh',
    hostname: fields.hostname ?? '',
    user: fields.user ?? '',
    port: fields.port ?? '',
    identityFile: fields.identityfile ?? '',
    proxyJump: fields.proxyjump ?? '',
  }
}

/**
 * Operator-facing error for a failed listing.
 *
 * @param {object} result
 * @returns {string}
 */
function listFailure(result) {
  if (result.missing === true) return describeFailure(result, 'list')
  if (result.timedOut === true) return 'listing timed out'
  if (result.code === 2) return 'path is not absolute'
  if (result.code === 3) return 'not a directory (or it does not exist)'
  return failureDetail(result.stderr) || describeFailure(result, 'list')
}

/**
 * Operator-facing error for a failed read.
 *
 * @param {object} result
 * @returns {string}
 */
function readFailure(result) {
  if (result.missing === true) return describeFailure(result, 'read')
  if (result.timedOut === true) return 'read timed out'
  if (result.code === 2) return 'path is not absolute'
  if (result.code === 3) return 'not a regular file'
  if (result.code === 4) return 'permission denied'
  return failureDetail(result.stderr) || describeFailure(result, 'read')
}

/**
 * @param {object} res
 * @returns {void}
 */
function methodNotAllowed(res) {
  writeJson(res, 405, { ok: false, error: 'method not allowed' })
}

/**
 * Read one bounded JSON body.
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
    if (error instanceof SyntaxError) throw new Error('body is not valid JSON')
    throw error
  }
}

/**
 * @param {object} res
 * @param {number} status
 * @param {object} body
 * @returns {void}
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

/**
 * @param {object|undefined} req
 * @returns {boolean}
 */
export function isLoopback(req) {
  const address = req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
