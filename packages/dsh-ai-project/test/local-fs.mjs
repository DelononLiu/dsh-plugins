/**
 * Test-only local `ctx.fs` adapter: the subset of the kernel FileSystem API
 * dsh-ai-project consumes, backed by node:fs. Production uses the kernel's
 * fs-local / composite provider; tests use this to stay dependency-free.
 *
 * @module dsh-ai-project/test/local-fs
 */

import { promises as fs } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

function versionOf(info) {
  return `${Math.trunc(info.mtimeMs)}:${info.size}`
}

function targetOf(path) {
  const absolute = resolve(path)
  return { targetKey: absolute, displayPath: absolute }
}

function fsError(code, message) {
  const error = new Error(message)
  error.name = 'FsError'
  error.code = code
  return error
}

function isInside(parent, child) {
  const rel = relative(parent.targetKey, child.targetKey)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/**
 * Create one local filesystem adapter.
 *
 * @returns {object} the fs subset.
 */
export function createLocalFs() {
  const api = {
    async resolve(path, options = {}) {
      const absolute = isAbsolute(String(path))
        ? String(path)
        : resolve(options.cwd ?? process.cwd(), String(path))
      try {
        const real = await fs.realpath(absolute)
        return targetOf(real)
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
        // Resolve the nearest existing ancestor like the kernel local provider:
        // a symlinked ancestor must move the target out of the root, not be
        // hidden behind the lexical path.
        let current = absolute
        const tail = []
        for (;;) {
          try {
            const real = await fs.realpath(current)
            return targetOf(join(real, ...tail.reverse()))
          } catch (nested) {
            if (nested?.code !== 'ENOENT') throw nested
            const parent = dirname(current)
            if (parent === current) return targetOf(absolute)
            tail.push(basename(current))
            current = parent
          }
        }
      }
    },

    async stat(target) {
      try {
        const info = await fs.stat(target.targetKey)
        return {
          version: versionOf(info),
          type: info.isDirectory() ? 'directory' : info.isFile() ? 'file' : 'other',
          ...(info.isFile() ? { size: info.size } : {}),
        }
      } catch (error) {
        if (error?.code === 'ENOENT') return undefined
        throw error
      }
    },

    async lstat(pathOrTarget, options) {
      const target = typeof pathOrTarget === 'string'
        ? await api.resolve(pathOrTarget, options)
        : pathOrTarget
      try {
        const info = await fs.lstat(target.targetKey)
        return {
          version: versionOf(info),
          type: info.isSymbolicLink() ? 'symlink' : info.isDirectory() ? 'directory' : info.isFile() ? 'file' : 'other',
          ...(info.isFile() ? { size: info.size } : {}),
        }
      } catch (error) {
        if (error?.code === 'ENOENT') return undefined
        throw error
      }
    },

    async listDir(target) {
      let entries
      try {
        entries = await fs.readdir(target.targetKey, { withFileTypes: true })
      } catch (error) {
        if (error?.code === 'ENOENT') throw fsError('FS_NOT_FOUND', 'directory not found: ' + target.displayPath)
        throw error
      }
      const results = []
      for (const entry of entries) {
        let child
        let info
        try {
          child = await api.resolve(join(target.targetKey, entry.name))
          info = await fs.stat(child.targetKey)
        } catch {
          continue
        }
        results.push({
          name: entry.name,
          type: info.isDirectory() ? 'directory' : info.isFile() ? 'file' : 'other',
          target: child,
          version: versionOf(info),
          ...(info.isFile() ? { size: info.size } : {}),
        })
      }
      return results
    },

    async readText(target) {
      try {
        return await fs.readFile(target.targetKey, 'utf8')
      } catch (error) {
        if (error?.code === 'ENOENT') throw fsError('FS_NOT_FOUND', 'file not found: ' + target.displayPath)
        throw error
      }
    },

    async readBytes(target, signal, maxBytes) {
      const bytes = await fs.readFile(target.targetKey)
      const cap = Math.max(1, Number(maxBytes) || bytes.length)
      if (bytes.length > cap) throw fsError('FS_TOO_LARGE', 'file too large: ' + target.displayPath)
      return new Uint8Array(bytes)
    },

    async streamText(target) {
      const text = await api.readText(target)
      return (async function* stream() { yield text })()
    },

    async writeText(target, content, expected) {
      const path = target.targetKey
      let before = null
      try {
        before = await fs.readFile(path, 'utf8')
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error
      }
      if (expected?.kind === 'createIfAbsent' && before !== null) {
        throw fsError('FS_NOT_OBSERVED', 'target exists: ' + target.displayPath)
      }
      if (expected?.kind === 'replaceIfVersion') {
        if (before === null) throw fsError('FS_STALE_VERSION', 'target is absent: ' + target.displayPath)
        const info = await fs.stat(path)
        if (versionOf(info) !== expected.version) {
          throw fsError('FS_STALE_VERSION', 'version changed: ' + target.displayPath)
        }
      }
      const text = String(content)
      await fs.mkdir(resolve(path, '..'), { recursive: true })
      const temp = join(resolve(path, '..'), `.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`)
      await fs.writeFile(temp, text, 'utf8')
      await fs.rename(temp, path)
      const info = await fs.stat(path)
      return {
        operation: before === null ? 'create' : 'update',
        version: versionOf(info),
        before,
        after: text,
      }
    },

    async editText(target, edit, expected) {
      const before = await api.readText(target)
      const info = await fs.stat(target.targetKey)
      if (expected?.version !== undefined && versionOf(info) !== expected.version) {
        throw fsError('FS_STALE_VERSION', 'version changed: ' + target.displayPath)
      }
      const oldString = String(edit?.oldString ?? '')
      const newString = String(edit?.newString ?? '')
      const occurrences = before.split(oldString).length - 1
      if (occurrences === 0) throw fsError('FS_EDIT_NOT_FOUND', 'oldString not found')
      if (occurrences > 1 && edit?.replaceAll !== true) throw fsError('FS_AMBIGUOUS_EDIT', 'ambiguous edit')
      const after = edit?.replaceAll === true
        ? before.split(oldString).join(newString)
        : before.replace(oldString, () => newString)
      const written = await api.writeText(target, after)
      return { version: written.version, before, after }
    },

    contains(parent, child) {
      return parent.targetKey === child.targetKey || isInside(parent, child)
    },

    processPath(target) {
      return target.targetKey
    },

    fileUrl(target) {
      return 'file://' + target.targetKey
    },

    processPathFromHostPath(path) {
      return path
    },
  }
  return api
}
