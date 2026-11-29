/**
 * Make the official right-Sidebar **workspace files** panel show remote trees.
 *
 * DSH's `workspaceFiles` Remote service lists, stats and reads the session
 * workspace on the host filesystem. A remote-dev workspace is a local mount
 * directory that stands in for a remote tree, so the unpatched service would
 * show an empty folder. This module wraps the live service's methods: any path
 * under a device's mount root is answered from the remote device instead, while
 * every other path keeps the original behavior.
 *
 * Because the wrapper sits behind the same Remote endpoints, the official Files
 * panel, its file previews and the resource system keep working with no client
 * changes.
 *
 * @module dsh-remote-dev/workspace-files
 */
import { createHash } from 'node:crypto'
import { isAbsolute, join, normalize, relative, sep } from 'node:path'
import {
  buildListScript,
  buildReadScript,
  buildStatScript,
  parseListing,
  parseRead,
  parseStat,
} from './scripts.js'
import { shellQuote } from './fsops.js'
import { deviceIdOfMount, mountToRemote } from './mount.js'
import { mountOptionsOf } from './world-paths.js'
import { patchPrototypeMethod } from './patch.js'

/** Default page size when the caller gives none. */
const DEFAULT_MAX_LINES = 2_000

/** Candidate files scanned by one workspace search. */
const SEARCH_SCAN_LIMIT = 50_000

/** Search results one workspace search returns. */
const SEARCH_RESULT_LIMIT = 200

/**
 * Install the workspace-files bridge on the live service.
 *
 * @param {object|undefined} logger
 * @param {object|undefined} service - the `ctx.workspaceFiles` service.
 * @param {{store: object, runner: object, config: object}} deps
 * @returns {() => void} restoration.
 */
export function installWorkspaceFilesBridge(logger, service, deps) {
  if (service === undefined || service === null) return () => {}
  const mountOptions = mountOptionsOf(deps.config)
  const restores = [
    patchPrototypeMethod(service, 'list', (original) => async function list(workspaceFileScope, path, signal) {
      const target = await deviceForPath(deps, mountOptions, path === '' || path === undefined ? workspaceFileScope?.workspaceRoot : path, workspaceFileScope)
      if (target === undefined) return original.call(this, workspaceFileScope, path, signal)
      const listing = await runList(deps, target.device, target.remotePath)
      const base = typeof workspaceFileScope?.workspaceRoot === 'string' ? workspaceFileScope.workspaceRoot : target.localPath
      return {
        path: relativeToWorkspace(base, target.localPath),
        entries: listing.entries.map((entry) => ({
          name: entry.name,
          type: entry.kind === 'dir' ? 'directory' : entry.kind === 'file' ? 'file' : 'other',
          ...(entry.kind === 'file' ? { size: entry.size } : {}),
        })),
        truncated: listing.truncated,
      }
    }),
    patchPrototypeMethod(service, 'stat', (original) => async function stat(workspaceFileScope, path, signal) {
      const target = await deviceForPath(deps, mountOptions, path, workspaceFileScope)
      if (target === undefined) return original.call(this, workspaceFileScope, path, signal)
      const info = await runStat(deps, target.device, target.remotePath)
      if (info === null) throw new Error('workspace-file/not-found: ' + target.localPath)
      return {
        absolutePath: target.localPath,
        version: String(info.size) + ':' + String(info.mtime),
        ...(info.directory ? {} : { bytes: info.size }),
      }
    }),
    patchPrototypeMethod(service, 'read', (original) => async function read(workspaceFileScope, path, range, signal) {
      const target = await deviceForPath(deps, mountOptions, path, workspaceFileScope)
      if (target === undefined) return original.call(this, workspaceFileScope, path, range, signal)
      return readRemoteText(deps, target, range)
    }),
    patchPrototypeMethod(service, 'readBytes', (original) => async function readBytes(workspaceFileScope, path, options, signal) {
      const resolved = resolveByteTarget(options, path, workspaceFileScope)
      const target = await deviceForPath(deps, mountOptions, resolved, workspaceFileScope)
      if (target === undefined) return original.call(this, workspaceFileScope, path, options, signal)
      return readRemoteBytes(deps, target, options?.range)
    }),
    patchPrototypeMethod(service, 'search', (original) => async function search(workspaceFileScope, request, signal) {
      const root = workspaceFileScope?.workspaceRoot
      const target = await deviceForPath(deps, mountOptions, root, workspaceFileScope)
      if (target === undefined) return original.call(this, workspaceFileScope, request, signal)
      return searchRemote(deps, target, request, workspaceFileScope)
    }),
  ]
  logger?.info?.('dsh-remote-dev: workspace files of remote mounts are served from the device')
  return () => {
    for (const restore of restores.reverse()) restore()
  }
}

/**
 * Resolve the device and remote path for one local request path.
 *
 * @param {{store: object, runner: object, config: object}} deps
 * @param {{home?: string, rootName?: string}} mountOptions
 * @param {unknown} value - local absolute, workspace-relative, or empty.
 * @param {object|undefined} scope - workspaceFileScope.
 * @returns {Promise<{device: object, remotePath: string, localPath: string}|undefined>}
 */
async function deviceForPath(deps, mountOptions, value, scope) {
  const localPath = localAbsolute(scope, value)
  if (localPath === undefined) return undefined
  const deviceId = deviceIdOfMount(localPath, mountOptions)
  if (deviceId === undefined) return undefined
  let device
  try {
    device = await deps.store.get(deviceId)
  } catch {
    return undefined
  }
  if (device === undefined) return undefined
  const remotePath = mountToRemote(deviceId, localPath, mountOptions)
  if (remotePath === undefined) return undefined
  return { device, remotePath, localPath }
}

/**
 * @param {object|undefined} scope
 * @param {unknown} value
 * @returns {string|undefined}
 */
function localAbsolute(scope, value) {
  const root = typeof scope?.workspaceRoot === 'string' ? scope.workspaceRoot : undefined
  if (value === undefined || value === null || value === '') return root
  if (typeof value !== 'string') return undefined
  if (isAbsolute(value)) return normalize(value)
  if (root === undefined) return undefined
  return normalize(join(root, value))
}

/**
 * A workspace-relative `/`-joined path for one local directory.
 *
 * @param {string|undefined} root
 * @param {string} localPath
 * @returns {string}
 */
function relativeToWorkspace(root, localPath) {
  if (typeof root !== 'string' || root === '') return ''
  const rel = relative(root, localPath)
  if (rel === '' || rel === '.') return ''
  return rel.split(sep).join('/')
}

/**
 * Resolve the target of one byte read (baseFile-relative when supplied).
 *
 * @param {object|undefined} options
 * @param {unknown} path
 * @param {object|undefined} scope
 * @returns {unknown}
 */
function resolveByteTarget(options, path, scope) {
  if (options?.baseFile === undefined || options.baseFile === '') return path
  const base = localAbsolute(scope, options.baseFile)
  if (base === undefined) return path
  const directory = base.slice(0, Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\')) + 1)
  return typeof path === 'string' && !isAbsolute(path) ? normalize(join(directory, path)) : path
}

/**
 * List one remote directory.
 *
 * @param {{runner: object, config: object}} deps
 * @param {object} device
 * @param {string} remotePath
 * @returns {Promise<object>}
 */
async function runList(deps, device, remotePath) {
  const result = await deps.runner.runDevice(device, buildListScript(remotePath, deps.config.maxListEntries), {
    timeoutMs: deps.config.listTimeoutMs,
  })
  if (result.ok !== true) throw new Error('workspace-file/listing-failed: ' + detail(result))
  const listing = parseListing(result.stdout)
  if (listing === null) throw new Error('workspace-file/listing-failed: unrecognized output')
  return listing
}

/**
 * Stat one remote path.
 *
 * @param {{runner: object, config: object}} deps
 * @param {object} device
 * @param {string} remotePath
 * @returns {Promise<object|null>}
 */
async function runStat(deps, device, remotePath) {
  const result = await deps.runner.runDevice(device, buildStatScript(remotePath), {
    timeoutMs: deps.config.fileTimeoutMs,
  })
  if (result.ok !== true) return null
  return parseStat(result.stdout)
}

/**
 * Read one page of a remote text file.
 *
 * @param {{runner: object, config: object}} deps
 * @param {object} target
 * @param {{offset?: number, limit?: number}|undefined} range
 * @returns {Promise<object>}
 */
async function readRemoteText(deps, target, range) {
  const result = await deps.runner.runDevice(target.device, buildReadScript(target.remotePath, deps.config.maxFileBytes), {
    timeoutMs: deps.config.readTimeoutMs,
  })
  if (result.ok !== true) throw new Error('workspace-file/read-failed: ' + detail(result))
  const parsed = parseRead(result.stdout)
  if (parsed === null) throw new Error('workspace-file/read-failed: unrecognized output')
  if (parsed.size > deps.config.maxFileBytes) {
    throw new Error('workspace-file/too-large: file is larger than the configured maxFileBytes')
  }
  const text = Buffer.from(parsed.base64, 'base64').toString('utf8')
  const lines = splitLines(text)
  const offset = Math.max(1, Math.trunc(Number(range?.offset ?? 1)) || 1)
  const limit = Math.max(1, Math.trunc(Number(range?.limit ?? DEFAULT_MAX_LINES)) || DEFAULT_MAX_LINES)
  const page = lines.slice(offset - 1, offset - 1 + limit)
  return {
    absolutePath: target.localPath,
    version: 'sha256:' + sha256(text),
    bytes: parsed.size,
    offset,
    text: page.join('\n'),
    lines: page.length,
    eof: offset - 1 + page.length >= lines.length,
  }
}

/**
 * Read one byte window of a remote file.
 *
 * @param {{runner: object, config: object}} deps
 * @param {object} target
 * @param {{offset?: number, length?: number}|undefined} range
 * @returns {Promise<object>}
 */
async function readRemoteBytes(deps, target, range) {
  const offset = Math.max(0, Math.trunc(Number(range?.offset ?? 0)) || 0)
  const length = Math.max(1, Math.trunc(Number(range?.length ?? deps.config.maxFileBytes)) || deps.config.maxFileBytes)
  const want = Math.min(deps.config.maxFileBytes, offset + length)
  const result = await deps.runner.runDevice(target.device, buildReadScript(target.remotePath, want), {
    timeoutMs: deps.config.readTimeoutMs,
  })
  if (result.ok !== true) throw new Error('workspace-file/read-failed: ' + detail(result))
  const parsed = parseRead(result.stdout)
  if (parsed === null) throw new Error('workspace-file/read-failed: unrecognized output')
  const full = Buffer.from(parsed.base64, 'base64')
  const data = full.subarray(Math.min(offset, full.length), Math.min(offset + length, full.length))
  return {
    absolutePath: target.localPath,
    version: String(parsed.size) + ':bytes',
    bytes: parsed.size,
    offset,
    data: new Uint8Array(data),
    eof: offset + data.length >= parsed.size,
  }
}

/**
 * Search the remote workspace root by name/path substring.
 *
 * @param {{runner: object, config: object}} deps
 * @param {object} target
 * @param {object} request
 * @param {object|undefined} scope
 * @returns {Promise<object>}
 */
async function searchRemote(deps, target, request, scope) {
  const query = String(request?.query ?? '').trim()
  if (query === '') throw new Error('workspace-file/search-failed: empty query')
  const remoteRoot = target.remotePath
  const command = 'find ' + shellQuote(remoteRoot) + ' -mindepth 1 \\( -name .git -o -name node_modules \\) -prune'
    + ' -o -type f -print | head -n ' + String(SEARCH_SCAN_LIMIT + 1)
  const result = await deps.runner.runDevice(target.device, command, { timeoutMs: deps.config.fileTimeoutMs })
  if (result.ok !== true) throw new Error('workspace-file/search-failed: ' + detail(result))
  const lines = String(result.stdout).split('\n').filter((line) => line !== '')
  const scanTruncated = lines.length > SEARCH_SCAN_LIMIT
  const exclusions = Array.isArray(request?.excludedPaths) ? request.excludedPaths : []
  const includeHidden = request?.includeHidden === true
  const needle = query.toLowerCase()
  const matches = []
  for (const full of lines.slice(0, SEARCH_SCAN_LIMIT)) {
    if (!full.startsWith(remoteRoot)) continue
    const rel = full.slice(remoteRoot === '/' ? 1 : remoteRoot.length + 1)
    if (rel === '') continue
    const segments = rel.split('/')
    if (!includeHidden && segments.some((segment) => segment.startsWith('.'))) continue
    if (exclusions.some((excluded) => matchesExclusion(rel, excluded))) continue
    const haystack = needle.includes('/') ? rel.toLowerCase() : segments[segments.length - 1].toLowerCase()
    if (!haystack.includes(needle)) continue
    matches.push({ path: rel, type: 'file' })
  }
  matches.sort((left, right) => {
    const depth = left.path.split('/').length - right.path.split('/').length
    return depth !== 0 ? depth : left.path.localeCompare(right.path)
  })
  return {
    matches: matches.slice(0, SEARCH_RESULT_LIMIT),
    truncated: scanTruncated || matches.length > SEARCH_RESULT_LIMIT,
    incomplete: scanTruncated,
  }
}

/**
 * @param {string} rel
 * @param {string} excluded
 * @returns {boolean}
 */
function matchesExclusion(rel, excluded) {
  const value = String(excluded ?? '')
  if (value === '') return false
  return value.includes('/') ? rel === value || rel.startsWith(value + '/') : rel.split('/').includes(value)
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function splitLines(text) {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/**
 * @param {string} text
 * @returns {string}
 */
function sha256(text) {
  return createHashHex(text)
}

/**
 * @param {string} text
 * @returns {string}
 */
function createHashHex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * @param {object} result
 * @returns {string}
 */
function detail(result) {
  const text = String(result?.stderr ?? '').trim()
  return text === '' ? 'exit ' + String(result?.code ?? '?') : text.split('\n')[0]
}
