/**
 * Composite filesystem bridge for remote-device mount paths.
 *
 * `ctx.fs` is one host-facing `FileSystem`. For a session whose cwd is a
 * device mount (`…/.dsh-remote-dev/<device>/<remote path>`), a plain local
 * backend would read and write the empty mirror. This bridge keeps the one
 * service but routes **mount paths and remote targets** to the device, and
 * delegates every other path to the original provider unchanged.
 *
 * The world is encoded in `FsTarget.targetKey` (`remote-dev:<device>:<path>`),
 * so target-shaped operations do not need the session cwd again. `resolve`
 * uses the caller's cwd (the kernel tools pass the session workspace) to map
 * relative and POSIX-absolute paths into the mount's device.
 *
 * Phase A is read-only: resolve/stat/lstat/read/list/contains/processPath/
 * fileUrl. Writes delegate local and reject remote until the write phase lands.
 *
 * @module dsh-remote-dev/fs-bridge
 */

import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { isAbsolute, normalize } from 'node:path'
import { writeText as writeRemoteText } from './fsops.js'
import { patchPrototypeMethod } from './patch.js'
import { mountOptionsOf } from './world-paths.js'
import { deviceIdOfMount, mountToRemote, normalizeRemote, remoteToMount } from './mount.js'
import { buildListScript, buildReadScript, buildStatScript, parseListing, parseRead, parseStat } from './scripts.js'

const REMOTE_TARGET = /^remote-dev:([A-Za-z0-9_-]+):(\/.*)$/u
const REMOTE_TARGET_PREFIX = 'remote-dev:'

/** A typed filesystem error matching the kernel's `FsErrorCode` vocabulary. */
function fsError(code, message) {
  const error = new Error(message)
  error.name = 'FsError'
  error.code = code
  return error
}

/** First stderr line of a failed remote command. */
function detail(result) {
  const line = String(result?.stderr ?? '').split('\n').find(value => value.trim() !== '')
  return line === undefined ? 'exit code ' + String(result?.code ?? '?') : line.trim()
}

/** Encode one remote target. */
function remoteTarget(deviceId, remotePath, displayPath) {
  return {
    targetKey: REMOTE_TARGET_PREFIX + deviceId + ':' + remotePath,
    displayPath,
  }
}

/** Decode one remote target, or undefined for a host/local target. */
function remoteOf(target) {
  const key = String(target?.targetKey ?? '')
  const match = REMOTE_TARGET.exec(key)
  if (match === null) return undefined
  return { deviceId: match[1], remotePath: match[2] }
}

/** A base64-quoted POSIX path for the remote scripts. */
function remotePathWord(path) {
  return "'" + Buffer.from(String(path), 'utf8').toString('base64') + "'"
}

/** Build a no-follow stat script matching the mounted `lstat` contract. */
function buildLstatScript(path) {
  return [
    'file="$(printf %s ' + remotePathWord(path) + ' | base64 -d)"',
    'case "$file" in /*) ;; *) exit 2 ;; esac',
    '[ -e "$file" ] || [ -L "$file" ] || exit 3',
    'if [ -L "$file" ]; then kind=symlink',
    'elif [ -d "$file" ]; then kind=directory',
    'elif [ -f "$file" ]; then kind=file',
    'else kind=other; fi',
    'size=$(stat -c "%s" -- "$file" 2>/dev/null); [ -n "$size" ] || size=0',
    'mtime=$(stat -c "%Y" -- "$file" 2>/dev/null); [ -n "$mtime" ] || mtime=0',
    'printf "__RD_LSTAT__%s\\t%s\\t%s\\n" "$kind" "$size" "$mtime"',
  ].join('\n')
}

/** Parse {@link buildLstatScript}'s output. */
function parseLstat(stdout) {
  const match = /__RD_LSTAT__([a-z]+)\t(\d+)\t(\d+)/u.exec(String(stdout))
  if (match === null) return null
  return {
    type: match[1] === 'directory' ? 'directory' : match[1] === 'file' ? 'file' : match[1] === 'symlink' ? 'symlink' : 'other',
    size: Number.parseInt(match[2], 10),
    mtime: Number.parseInt(match[3], 10),
  }
}

/** Resolve a request path into the remote world, or undefined for local. */
function remoteForPath(requested, cwd, options) {
  if (typeof requested !== 'string' || requested === '') return undefined
  // A host absolute path under a mount root names its device. This check must
  // come before the POSIX-absolute branch: on a POSIX host a mount path also
  // starts with '/'.
  if (isAbsolute(requested)) {
    const deviceId = deviceIdOfMount(requested, options)
    if (deviceId !== undefined) {
      const remotePath = mountToRemote(deviceId, requested, options)
      if (remotePath !== undefined) {
        return { deviceId, remotePath, displayPath: normalize(requested) }
      }
    }
  }

  const cwdId = typeof cwd === 'string' && cwd !== '' ? deviceIdOfMount(cwd, options) : undefined

  // A POSIX absolute path in a mounted session is a remote path (the mount is
  // a host path, so `C:\…` and `/home/…` are distinguishable by shape).
  const posixAbsolute = requested.startsWith('/') && !/^[A-Za-z]:[\\/]/u.test(requested)
  if (cwdId !== undefined && posixAbsolute) {
    const remotePath = normalizeRemote(requested)
    return { deviceId: cwdId, remotePath, displayPath: remoteToMount(cwdId, remotePath, options) }
  }

  // A relative path in a mounted session resolves against the remote workspace.
  if (cwdId !== undefined && !isAbsolute(requested)) {
    const base = mountToRemote(cwdId, cwd, options) ?? '/'
    const remotePath = normalizeRemote(posix.join(base, requested.replace(/\\/gu, '/')))
    return { deviceId: cwdId, remotePath, displayPath: remoteToMount(cwdId, remotePath, options) }
  }
  return undefined
}

/** Resolve one remote device and fail closed when it is gone or disabled. */
async function deviceFor(deps, deviceId) {
  const device = await deps.store.get(deviceId)
  if (device === undefined) {
    throw fsError('FS_NOT_FOUND', 'device "' + deviceId + '" is no longer configured')
  }
  if (device.enabled !== true) {
    throw fsError('FS_PERMISSION_DENIED', 'device "' + device.name + '" is disabled in Settings')
  }
  return device
}

/** Run one remote script and return stdout, or a status-shaped failure. */
async function runScript(deps, device, script, timeoutMs) {
  return deps.runner.runDevice(device, script, { timeoutMs })
}

/** Read one remote text file. */
async function readRemoteText(deps, device, remotePath, maxBytes) {
  const result = await runScript(deps, device, buildReadScript(remotePath, maxBytes), deps.config.readTimeoutMs)
  if (result.ok !== true) {
    if (result.code === 3) throw fsError('FS_NOT_FOUND', 'cannot read "' + remotePath + '": not found')
    throw fsError('FS_IO_ERROR', 'cannot read "' + remotePath + '": ' + detail(result))
  }
  const parsed = parseRead(result.stdout)
  if (parsed === null) throw fsError('FS_IO_ERROR', 'cannot read "' + remotePath + '": unrecognized output')
  if (parsed.size > maxBytes) {
    throw fsError('FS_TOO_LARGE', 'cannot read "' + remotePath + '": file is larger than ' + String(maxBytes) + ' bytes')
  }
  const bytes = Buffer.from(parsed.base64, 'base64')
  if (bytes.includes(0)) throw fsError('FS_NOT_TEXT', 'cannot read "' + remotePath + '": binary file')
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), bytes: parsed.size }
  } catch {
    throw fsError('FS_NOT_TEXT', 'cannot read "' + remotePath + '": invalid UTF-8 text')
  }
}

/** Read one remote byte file without text decoding. */
async function readRemoteBytes(deps, device, remotePath, maxBytes) {
  const result = await runScript(deps, device, buildReadScript(remotePath, maxBytes), deps.config.readTimeoutMs)
  if (result.ok !== true) {
    if (result.code === 3) throw fsError('FS_NOT_FOUND', 'cannot read "' + remotePath + '": not found')
    throw fsError('FS_IO_ERROR', 'cannot read "' + remotePath + '": ' + detail(result))
  }
  const parsed = parseRead(result.stdout)
  if (parsed === null) throw fsError('FS_IO_ERROR', 'cannot read "' + remotePath + '": unrecognized output')
  if (parsed.size > maxBytes) {
    throw fsError('FS_TOO_LARGE', 'cannot read "' + remotePath + '": file is larger than ' + String(maxBytes) + ' bytes')
  }
  return new Uint8Array(Buffer.from(parsed.base64, 'base64'))
}

/** Map the kernel's `FsInfo` from one parsed stat result. */
function statInfo(info) {
  const version = String(info.size) + ':' + String(info.mtime)
  return {
    version,
    type: info.directory ? 'directory' : 'file',
    ...(info.directory ? {} : { size: info.size }),
  }
}

/** Hex sha256 of one UTF-8 text. */
function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

/** Honor an abort before a remote mutation. */
function throwIfAborted(signal) {
  if (signal?.aborted === true) throw fsError('FS_ABORTED', 'remote filesystem operation aborted')
}

/** Whether `child` is inside the host-visible `root` path. */
function pathInside(child, root) {
  if (typeof child !== 'string' || typeof root !== 'string' || root === '') return false
  const normalizedRoot = root.replace(/[\\/]+$/u, '')
  if (normalizedRoot === '') return child.startsWith('/')
  return child === normalizedRoot || child.startsWith(normalizedRoot + '/') || child.startsWith(normalizedRoot + '\\')
}

/** Enforce the kernel's per-call sandbox policy for a remote mutation. */
function assertWriteAllowed(target, sandboxPolicy) {
  if (sandboxPolicy === undefined || sandboxPolicy === null) return
  if (sandboxPolicy.mode === 'read-only') {
    throw fsError('FS_SANDBOX_DENIED', 'remote writes are denied in read-only mode: ' + target.displayPath)
  }
  if (sandboxPolicy.mode === 'workspace-write' && !pathInside(target.displayPath, sandboxPolicy.workspaceRoot)) {
    throw fsError('FS_SANDBOX_DENIED', 'remote write is outside the workspace: ' + target.displayPath)
  }
}

/** The runner adapter `fsops.writeText` expects. */
function runFor(deps, device) {
  return (script, options) => deps.runner.runDevice(device, script, {
    timeoutMs: options?.timeoutMs,
    input: options?.input,
  })
}

/** Stat one remote path, returning undefined when absent. */
async function statRemote(deps, device, remotePath) {
  const result = await runScript(deps, device, buildStatScript(remotePath), deps.config.fileTimeoutMs)
  if (result.ok !== true) {
    if (result.code === 3) return undefined
    throw fsError('FS_IO_ERROR', 'cannot stat "' + remotePath + '": ' + detail(result))
  }
  const info = parseStat(result.stdout)
  if (info === null) throw fsError('FS_IO_ERROR', 'cannot stat "' + remotePath + '": unrecognized output')
  return info
}

/**
 * Install the remote fs bridge on a live `ctx.fs` service.
 *
 * @param {object|undefined} logger
 * @param {object|undefined} service - `ctx.fs`
 * @param {{store: object, runner: object, config: object}} deps
 * @returns {() => void} restoration
 */
export function installFsBridge(logger, service, deps) {
  if (service === undefined || service === null) return () => {}
  const options = mountOptionsOf(deps.config)
  const restores = [
    patchPrototypeMethod(service, 'resolve', original => async function resolve(path, opts) {
      const remote = remoteForPath(path, opts?.cwd, options)
      if (remote === undefined) return original.call(this, path, opts)
      await deviceFor(deps, remote.deviceId)
      return remoteTarget(remote.deviceId, remote.remotePath, remote.displayPath)
    }),

    patchPrototypeMethod(service, 'stat', original => async function stat(target, signal) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target, signal)
      throwIfAborted(signal)
      const device = await deviceFor(deps, remote.deviceId)
      const result = await runScript(deps, device, buildStatScript(remote.remotePath), deps.config.fileTimeoutMs)
      if (result.ok !== true) {
        if (result.code === 3) return undefined
        throw fsError('FS_IO_ERROR', 'cannot stat "' + remote.remotePath + '": ' + detail(result))
      }
      const info = parseStat(result.stdout)
      if (info === null) throw fsError('FS_IO_ERROR', 'cannot stat "' + remote.remotePath + '": unrecognized output')
      return statInfo(info)
    }),

    patchPrototypeMethod(service, 'lstat', original => async function lstat(path, opts, signal) {
      const remote = remoteForPath(path, opts?.cwd, options)
      if (remote === undefined) return original.call(this, path, opts, signal)
      throwIfAborted(signal)
      const device = await deviceFor(deps, remote.deviceId)
      const result = await runScript(deps, device, buildLstatScript(remote.remotePath), deps.config.fileTimeoutMs)
      if (result.ok !== true) {
        if (result.code === 3) return undefined
        throw fsError('FS_IO_ERROR', 'cannot lstat "' + remote.remotePath + '": ' + detail(result))
      }
      const info = parseLstat(result.stdout)
      if (info === null) throw fsError('FS_IO_ERROR', 'cannot lstat "' + remote.remotePath + '": unrecognized output')
      return {
        version: String(info.size) + ':' + String(info.mtime),
        type: info.type,
        ...(info.type === 'file' ? { size: info.size } : {}),
      }
    }),

    patchPrototypeMethod(service, 'readText', original => async function readText(target, signal) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target, signal)
      throwIfAborted(signal)
      const device = await deviceFor(deps, remote.deviceId)
      const read = await readRemoteText(deps, device, remote.remotePath, deps.config.maxFileBytes)
      throwIfAborted(signal)
      return read.text
    }),

    patchPrototypeMethod(service, 'readBytes', original => async function readBytes(target, signal, maxBytes) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target, signal, maxBytes)
      throwIfAborted(signal)
      const device = await deviceFor(deps, remote.deviceId)
      const cap = Math.max(1, Math.trunc(Number(maxBytes) || deps.config.maxFileBytes))
      const bytes = await readRemoteBytes(deps, device, remote.remotePath, cap)
      throwIfAborted(signal)
      return bytes
    }),

    patchPrototypeMethod(service, 'streamText', original => async function streamText(target, signal) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target, signal)
      throwIfAborted(signal)
      const device = await deviceFor(deps, remote.deviceId)
      const read = await readRemoteText(deps, device, remote.remotePath, deps.config.maxFileBytes)
      throwIfAborted(signal)
      return (async function* stream() { yield read.text })()
    }),

    patchPrototypeMethod(service, 'listDir', original => async function listDir(target, signal) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target, signal)
      throwIfAborted(signal)
      const device = await deviceFor(deps, remote.deviceId)
      const result = await runScript(deps, device, buildListScript(remote.remotePath, deps.config.maxListEntries), deps.config.listTimeoutMs)
      if (result.ok !== true) {
        if (result.code === 3) throw fsError('FS_NOT_FOUND', 'cannot list "' + remote.remotePath + '": not found')
        throw fsError('FS_IO_ERROR', 'cannot list "' + remote.remotePath + '": ' + detail(result))
      }
      const listing = parseListing(result.stdout)
      if (listing === null) throw fsError('FS_IO_ERROR', 'cannot list "' + remote.remotePath + '": unrecognized output')
      return listing.entries.map(entry => ({
        name: entry.name,
        type: entry.kind === 'dir' ? 'directory' : entry.kind === 'file' ? 'file' : 'other',
        target: remoteTarget(device.id, entry.path, remoteToMount(device.id, entry.path, options)),
        version: String(entry.size) + ':' + String(entry.mtime),
        ...(entry.kind === 'file' ? { size: entry.size } : {}),
      }))
    }),

    patchPrototypeMethod(service, 'contains', original => function contains(parent, child) {
      const parentRemote = remoteOf(parent)
      const childRemote = remoteOf(child)
      if (parentRemote === undefined && childRemote === undefined) return original.call(this, parent, child)
      if (parentRemote === undefined || childRemote === undefined) return false
      if (parentRemote.deviceId !== childRemote.deviceId) return false
      const relative = posix.relative(parentRemote.remotePath, childRemote.remotePath)
      return relative === '' || (relative !== '..' && !relative.startsWith('../') && !posix.isAbsolute(relative))
    }),

    // A mount target's process path is its **host spelling** (the mount path),
    // not the remote POSIX path: the kernel records a new Session's cwd as
    // `processPath(resolve(cwd))` (kernel >= 0.3) and the Workspace registry
    // validates that header against the directory it registered — a remote
    // POSIX path never resolves on the host, so the Session would fail to
    // attach. Tools inside the remote session reach the device through the
    // target key, so nothing on the remote side depends on this spelling.
    patchPrototypeMethod(service, 'processPath', original => function processPath(target) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target)
      return remoteToMount(remote.deviceId, remote.remotePath, options)
    }),

    patchPrototypeMethod(service, 'fileUrl', original => function fileUrl(target) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target)
      const encoded = remote.remotePath.split('/').map(segment => encodeURIComponent(segment)).join('/')
      return 'file://' + encoded
    }),

    patchPrototypeMethod(service, 'processPathFromHostPath', original => function processPathFromHostPath(hostPath) {
      if (typeof hostPath === 'string' && isAbsolute(hostPath)) {
        const deviceId = deviceIdOfMount(hostPath, options)
        if (deviceId !== undefined) return mountToRemote(deviceId, hostPath, options)
      }
      return original.call(this, hostPath)
    }),

    patchPrototypeMethod(service, 'writeText', original => async function writeText(target, content, expected, signal, sandboxPolicy) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target, content, expected, signal, sandboxPolicy)
      assertWriteAllowed(target, sandboxPolicy)
      throwIfAborted(signal)
      const device = await deviceFor(deps, remote.deviceId)
      const current = await statRemote(deps, device, remote.remotePath)
      if (expected?.kind === 'createIfAbsent' && current !== undefined) {
        throw fsError('FS_NOT_OBSERVED', 'cannot create "' + remote.remotePath + '": target already exists')
      }
      if (expected?.kind === 'replaceIfVersion'
        && (current === undefined || statInfo(current).version !== expected.version)) {
        throw fsError('FS_STALE_VERSION', 'cannot write "' + remote.remotePath + '": version changed')
      }
      if (current !== undefined && current.directory) {
        throw fsError('FS_NOT_REGULAR_FILE', 'cannot write "' + remote.remotePath + '": target is a directory')
      }

      let before = null
      if (current !== undefined) {
        try {
          before = (await readRemoteText(deps, device, remote.remotePath, deps.config.maxFileBytes)).text
        } catch (error) {
          // A binary/oversized prior file is not a contextual diff basis; any
          // other failure (abort, device gone, permission) must abort the write.
          const code = typeof error?.code === 'string' ? error.code : ''
          if (code !== 'FS_NOT_TEXT' && code !== 'FS_TOO_LARGE') throw error
        }
      }
      const text = String(content)
      let written
      try {
        written = await writeRemoteText(runFor(deps, device), {
          path: remote.remotePath,
          text,
          expectedSha256: before === null ? '' : sha256(before),
          timeoutMs: deps.config.fileTimeoutMs,
          createParents: true,
        })
      } catch (error) {
        throw fsError('FS_IO_ERROR', String(error?.message ?? error))
      }
      if (written.ok !== true) {
        throw fsError('FS_STALE_VERSION', 'cannot write "' + remote.remotePath + '": content changed')
      }
      throwIfAborted(signal)
      let after
      try {
        after = await statRemote(deps, device, remote.remotePath)
      } catch (error) {
        throw fsError('FS_IO_ERROR', 'write completed but its version could not be read: ' + String(error?.message ?? error))
      }
      if (after === undefined) throw fsError('FS_IO_ERROR', 'write completed but "' + remote.remotePath + '" is absent')
      return {
        operation: current === undefined ? 'create' : 'update',
        version: statInfo(after).version,
        before,
        after: text,
      }
    }),

    patchPrototypeMethod(service, 'editText', original => async function editText(target, edit, expected, signal, sandboxPolicy) {
      const remote = remoteOf(target)
      if (remote === undefined) return original.call(this, target, edit, expected, signal, sandboxPolicy)
      assertWriteAllowed(target, sandboxPolicy)
      throwIfAborted(signal)
      const device = await deviceFor(deps, remote.deviceId)
      const current = await statRemote(deps, device, remote.remotePath)
      if (current === undefined) throw fsError('FS_NOT_FOUND', 'cannot edit "' + remote.remotePath + '": not found')
      if (current.directory) {
        throw fsError('FS_NOT_REGULAR_FILE', 'cannot edit "' + remote.remotePath + '": target is a directory')
      }
      if (expected?.version !== undefined && statInfo(current).version !== expected.version) {
        throw fsError('FS_STALE_VERSION', 'cannot edit "' + remote.remotePath + '": version changed')
      }
      const before = (await readRemoteText(deps, device, remote.remotePath, deps.config.maxFileBytes)).text
      const oldString = String(edit?.oldString ?? '')
      const newString = String(edit?.newString ?? '')
      if (oldString === '') throw fsError('FS_EDIT_NOT_FOUND', 'cannot edit: oldString must not be empty')
      const occurrences = before.split(oldString).length - 1
      if (occurrences === 0) {
        throw fsError('FS_EDIT_NOT_FOUND', 'cannot edit "' + remote.remotePath + '": oldString was not found')
      }
      if (occurrences > 1 && edit?.replaceAll !== true) {
        throw fsError('FS_AMBIGUOUS_EDIT', 'cannot edit "' + remote.remotePath + '": oldString matched '
          + String(occurrences) + ' times')
      }
      const after = edit?.replaceAll === true
        ? before.split(oldString).join(newString)
        : before.replace(oldString, () => newString)
      let written
      try {
        written = await writeRemoteText(runFor(deps, device), {
          path: remote.remotePath,
          text: after,
          expectedSha256: sha256(before),
          timeoutMs: deps.config.fileTimeoutMs,
          createParents: true,
        })
      } catch (error) {
        throw fsError('FS_IO_ERROR', String(error?.message ?? error))
      }
      if (written.ok !== true) {
        throw fsError('FS_STALE_VERSION', 'cannot edit "' + remote.remotePath + '": content changed')
      }
      throwIfAborted(signal)
      const updated = await statRemote(deps, device, remote.remotePath)
      if (updated === undefined) throw fsError('FS_IO_ERROR', 'edit completed but "' + remote.remotePath + '" is absent')
      return { version: statInfo(updated).version, before, after }
    }),
  ]

  logger?.info?.('dsh-remote-dev: filesystem of remote mounts is served from the device')
  return () => {
    for (const restore of restores.reverse()) restore()
  }
}
