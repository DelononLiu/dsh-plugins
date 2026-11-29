/**
 * Git plumbing for the Source Control panel.
 *
 * Every call shells out to the user's own `git` (system OpenSSH-style, no
 * library dependency). Arguments are passed as an array — never through a
 * shell — and the caller validates the working directory first.
 *
 * @module dsh-source-control/git
 */
import { readFileSync, statSync } from 'node:fs'
import { isAbsolute, normalize, sep } from 'node:path'
import { fromWslPath, toWslPath } from './paths.js'
import {
  buildRemoteGitArgv, configureRemoteGit, hostMountPath, joinRemote, readRemoteFile,
  remoteDevMountOf, runCommand, runRemoteCommand,
} from './remote-git.js'

const OUTPUT_CAP = 8 * 1024 * 1024
const MAX_UNTRACKED_LINES = 2000

/** Conflict status pairs of `git status --porcelain=v1`. */
const CONFLICT_PAIRS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

/** Row-configured git binary; empty means auto-detect. */
let configuredGitPath = ''

/** Cached resolution: `{ kind: 'native' | 'wsl' | 'missing', command?: string }`. */
let gitStrategy = null

/**
 * Apply the row's `gitPath` setting and forget the cached resolution.
 *
 * @param {{ gitPath?: string }} [settings]
 */
export function configureGit(settings) {
  const value = settings?.gitPath
  configuredGitPath = typeof value === 'string' ? value.trim() : ''
  gitStrategy = null
  configureRemoteGit(settings ?? {})
}

/**
 * Decide how git runs: a native binary when Windows has one, otherwise the
 * WSL distribution's git with paths translated. Resolution is cached for the
 * process; a row config change resets it through `configureGit`.
 *
 * @returns {{ kind: 'native' | 'wsl' | 'missing', command?: string }}
 */
export function resolveGitStrategy() {
  if (gitStrategy !== null) return gitStrategy
  if (configuredGitPath !== '') {
    gitStrategy = { kind: 'native', command: configuredGitPath }
    return gitStrategy
  }
  const native = findExecutable('git')
  if (native !== null) {
    gitStrategy = { kind: 'native', command: native }
    return gitStrategy
  }
  const wsl = findWsl()
  if (wsl !== null) {
    gitStrategy = { kind: 'wsl', command: wsl }
    return gitStrategy
  }
  gitStrategy = { kind: 'missing' }
  return gitStrategy
}

/**
 * Find an executable on PATH.
 *
 * @param {string} name
 * @returns {string | null}
 */
function findExecutable(name) {
  const pathValue = process.env.PATH ?? ''
  const separator = process.platform === 'win32' ? ';' : ':'
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : ['']
  for (const dir of pathValue.split(separator)) {
    if (dir === '') continue
    for (const extension of extensions) {
      const candidate = dir.replace(/[\\/]+$/u, '') + (process.platform === 'win32' ? '\\' : '/') + name + extension
      try {
        if (statSync(candidate).isFile()) return candidate
      } catch {
        // not here
      }
    }
  }
  return null
}

/**
 * Locate `wsl.exe` for the fallback strategy.
 *
 * @returns {string | null}
 */
function findWsl() {
  if (process.platform !== 'win32') return null
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  for (const candidate of [root + '\\System32\\wsl.exe', root + '\\Sysnative\\wsl.exe']) {
    try {
      if (statSync(candidate).isFile()) return candidate
    } catch {
      // not here
    }
  }
  return null
}

/**
 * Run one git command.
 *
 * @param {string} cwd working directory (validated by the caller).
 * @param {string[]} args git arguments.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ code: number, stdout: string, stderr: string, timedOut: boolean, failed: boolean }>}
 */
export function runGit(cwd, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30000
  const mount = remoteDevMountOf(cwd)
  if (mount !== undefined) {
    if (mount.device === undefined) {
      return Promise.resolve({
        code: -1,
        stdout: '',
        stderr: '这个工作区属于远程设备 "' + mount.deviceId + '"，但该设备未在设置中配置',
        timedOut: false,
        failed: true,
      })
    }
    if (mount.device.enabled !== true) {
      return Promise.resolve({
        code: -1,
        stdout: '',
        stderr: '远程设备 "' + String(mount.device.name ?? mount.deviceId) + '" 已在设置中停用',
        timedOut: false,
        failed: true,
      })
    }
    let invocation
    try {
      invocation = buildRemoteGitArgv(mount.device, mount.remotePath, args)
    } catch (error) {
      return Promise.resolve({ code: -1, stdout: '', stderr: messageOf(error), timedOut: false, failed: true })
    }
    return runCommand(invocation.command, invocation.args, {
      timeoutMs,
      cwd: process.env.SystemRoot ?? 'C:\\Windows',
    })
  }
  const strategy = resolveGitStrategy()
  if (strategy.kind === 'missing') {
    return Promise.resolve({
      code: -1,
      stdout: '',
      stderr: '找不到 git：Windows 未安装 Git，WSL 也不可用',
      timedOut: false,
      failed: true,
      missing: true,
    })
  }
  if (strategy.kind === 'wsl') {
    return runCommand(strategy.command, ['-e', 'git', '-C', toWslPath(cwd), ...args], {
      timeoutMs,
      cwd: process.env.SystemRoot ?? 'C:\\Windows',
    })
  }
  return runCommand(strategy.command, args, { timeoutMs, cwd })
}

/**
 * Whether a path names an existing directory.
 *
 * @param {string} path
 * @returns {boolean}
 */
export function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Whether a path can be a Source Control workspace: an existing local
 * directory, or a remote-dev mount path (whose mirror DSH created for the
 * session); the latter is listed and operated over the device connection.
 *
 * @param {string} path
 * @returns {boolean}
 */
/**
 * Detect a non-Git working copy the panel should acknowledge (currently SVN).
 *
 * SVN 1.7+ keeps a `.svn` directory in every working-copy directory, so the
 * session cwd is enough. Remote-dev mounts are checked over the device
 * connection.
 *
 * @param {string} cwd
 * @param {number} timeoutMs
 * @returns {Promise<'svn'|null>}
 */
export async function detectVcs(cwd, timeoutMs) {
  const mount = remoteDevMountOf(cwd)
  if (mount !== undefined && mount.device !== undefined) {
    const result = await runRemoteCommand(mount.device, 'test', ['-d', joinRemote(mount.remotePath, '.svn')], { timeoutMs })
    return result.code === 0 && result.failed !== true ? 'svn' : null
  }
  try {
    if (statSync(joinPath(cwd, '.svn')).isDirectory()) return 'svn'
  } catch {
    // not an SVN working copy
  }
  return null
}

export function isWorkspacePath(path) {
  return isDirectory(path) || remoteDevMountOf(path) !== undefined
}

/**
 * Reject absolute paths and `..` escapes in a repo-relative path.
 *
 * @param {unknown} value
 * @returns {string | null} the safe path, or null when rejected.
 */
export function safeRelativePath(value) {
  if (typeof value !== 'string' || value === '') return null
  if (isAbsolute(value)) return null
  const normalized = normalize(value)
  if (normalized === '.' || normalized.startsWith('..')) return null
  if (normalized.includes('\u0000')) return null
  return normalized.split(sep).join('/')
}

/**
 * Read repository state for the panel.
 *
 * `changes` are working-tree entries (including untracked, marked `untracked`),
 * `staged` are index entries, `conflicts` are unmerged paths.
 *
 * @param {string} cwd
 * @param {number} timeoutMs
 * @returns {Promise<{ ok: true, status: object } | { ok: false, error: string }>}
 */
export async function readStatus(cwd, timeoutMs) {
  const inside = await runGit(cwd, ['rev-parse', '--show-toplevel'], { timeoutMs })
  if (inside.failed) return { ok: false, error: 'Git 不可用：' + trimDetail(inside.stderr) }
  if (inside.code !== 0) {
    const vcs = await detectVcs(cwd, timeoutMs)
    return { ok: true, status: { isRepo: false, git: true, cwd, vcs } }
  }
  const insideRoot = inside.stdout.trim()
  const mount = remoteDevMountOf(cwd)
  const root = mount !== undefined
    ? hostMountPath(mount.deviceId, insideRoot)
    : resolveGitStrategy().kind === 'wsl' ? fromWslPath(insideRoot, cwd) : insideRoot

  const [branch, head, aheadBehind, porcelain, branches] = await Promise.all([
    runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { timeoutMs }),
    runGit(root, ['rev-parse', '--short', 'HEAD'], { timeoutMs }),
    runGit(root, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], { timeoutMs }),
    runGit(root, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignored=no'], { timeoutMs }),
    runGit(root, ['for-each-ref', '--format=%(refname:short)', '--sort=refname', 'refs/heads'], { timeoutMs }),
  ])

  const parsed = parsePorcelainZ(porcelain.stdout)
  const counts = /^(\d+)\s+(\d+)/u.exec(aheadBehind.stdout.trim())

  return {
    ok: true,
    status: {
      git: true,
      isRepo: true,
      vcs: 'git',
      cwd,
      root,
      branch: branch.code === 0 ? branch.stdout.trim() : null,
      detached: branch.code !== 0,
      head: head.code === 0 ? head.stdout.trim() : null,
      ahead: counts === null ? 0 : Number(counts[2]),
      behind: counts === null ? 0 : Number(counts[1]),
      staged: parsed.staged,
      changes: parsed.changes,
      conflicts: parsed.conflicts,
      branches: branches.stdout.split('\n').map((line) => line.trim()).filter((line) => line !== ''),
    },
  }
}

/**
 * Read only the current branch of a workspace, for the composer's branch pill.
 *
 * Deliberately cheaper than {@link readStatus}: two git invocations and no
 * working-tree scan, because the pill is always mounted and polling it must not
 * cost a full `git status` every cycle.
 *
 * @param {string} cwd
 * @param {number} timeoutMs
 * @returns {Promise<{ ok: true, status: object } | { ok: false, error: string }>}
 */
export async function readBranch(cwd, timeoutMs) {
  const inside = await runGit(cwd, ['rev-parse', '--show-toplevel'], { timeoutMs })
  if (inside.failed) return { ok: false, error: 'Git 不可用：' + trimDetail(inside.stderr) }
  if (inside.code !== 0) {
    const vcs = await detectVcs(cwd, timeoutMs)
    return { ok: true, status: { git: true, isRepo: false, cwd, branch: null, vcs } }
  }
  const root = inside.stdout.trim()
  const branch = await runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { timeoutMs })
  return {
    ok: true,
    status: {
      git: true,
      isRepo: true,
      vcs: 'git',
      cwd,
      root,
      branch: branch.code === 0 ? branch.stdout.trim() : null,
      detached: branch.code !== 0,
    },
  }
}

/**
 * Parse `git status --porcelain=v1 -z` output.
 *
 * @param {string} text
 * @returns {{ staged: object[], changes: object[], conflicts: object[] }}
 */
export function parsePorcelainZ(text) {
  const tokens = text.split('\u0000')
  const staged = []
  const changes = []
  const conflicts = []
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (typeof token !== 'string' || token.length < 4) continue
    const x = token[0]
    const y = token[1]
    const path = token.slice(3)
    let originalPath
    if (x === 'R' || x === 'C') {
      const next = tokens[index + 1]
      if (typeof next === 'string' && next !== '') {
        originalPath = next
        index += 1
      }
    }
    if (x === '?' && y === '?') {
      changes.push({ path, code: 'U', untracked: true })
      continue
    }
    if (CONFLICT_PAIRS.has(x + y)) {
      conflicts.push({ path, code: x === 'U' ? y : x })
      continue
    }
    const rename = originalPath === undefined ? {} : { originalPath }
    if (x !== ' ') staged.push({ path, code: x, ...rename })
    if (y !== ' ') changes.push({ path, code: y, ...rename })
  }
  return { staged, changes, conflicts }
}

/**
 * Produce a unified diff for one file.
 *
 * @param {string} root repository root.
 * @param {string} relPath repo-relative path.
 * @param {boolean} staged read the index instead of the working tree.
 * @param {number} timeoutMs
 * @param {number} maxBytes
 * @returns {Promise<{ ok: true, diff: object } | { ok: false, error: string }>}
 */
export async function readDiff(root, relPath, staged, timeoutMs, maxBytes) {
  const args = staged
    ? ['diff', '--cached', '--no-color', '--no-ext-diff', '--unified=3', '--', relPath]
    : ['diff', '--no-color', '--no-ext-diff', '--unified=3', '--', relPath]
  const result = await runGit(root, args, { timeoutMs })
  if (result.failed) return { ok: false, error: 'Git 不可用：' + trimDetail(result.stderr) }
  if (result.timedOut) return { ok: false, error: '读取差异超时' }

  let patch = result.stdout
  if (patch === '' && !staged) {
    const tracked = await runGit(root, ['ls-files', '--error-unmatch', '--', relPath], { timeoutMs })
    if (tracked.code !== 0) {
      const mount = remoteDevMountOf(root)
      const synthesized = mount !== undefined
        ? await synthesizeNewFileRemote(mount, relPath, maxBytes, timeoutMs)
        : synthesizeNewFile(root, relPath, maxBytes)
      if (synthesized === null) return { ok: false, error: '无法读取文件内容' }
      patch = synthesized
    }
  }
  return { ok: true, diff: { path: relPath, staged, patch: truncate(patch, maxBytes), empty: patch === '' } }
}

/**
 * Build a "new file" patch for an untracked file.
 *
 * @param {string} root
 * @param {string} relPath
 * @param {number} maxBytes
 * @returns {string | null}
 */
export function synthesizeNewFile(root, relPath, maxBytes) {
  let buffer
  try {
    buffer = readFileSync(joinPath(root, relPath))
  } catch {
    return null
  }
  if (buffer.includes(0)) return null
  return buildNewFilePatch(relPath, buffer.toString('utf8'), maxBytes)
}

/**
 * Build the unified "new file" patch body from text.
 *
 * @param {string} relPath
 * @param {string} text
 * @param {number} maxBytes
 * @returns {string}
 */
function buildNewFilePatch(relPath, text, maxBytes) {
  let content = text
  if (content.length > maxBytes) content = content.slice(0, maxBytes)
  let lines = content.split(/\r?\n/u)
  if (lines.length > 1 && lines[lines.length - 1] === '') lines = lines.slice(0, -1)
  let truncated = false
  if (lines.length > MAX_UNTRACKED_LINES) {
    lines = lines.slice(0, MAX_UNTRACKED_LINES)
    truncated = true
  }
  const body = lines.map((line) => '+' + line).join('\n')
  const header = 'diff --git a/' + relPath + ' b/' + relPath
    + '\nnew file mode 100644\n--- /dev/null\n+++ b/' + relPath
    + '\n@@ -0,0 +1,' + String(lines.length) + ' @@\n'
  return header + body + (truncated ? '\n… (diff truncated)' : '')
}

/**
 * Build the same patch for a file that only exists on a remote device.
 *
 * @param {{remotePath: string, device: object}} mount
 * @param {string} relPath
 * @param {number} maxBytes
 * @param {number} timeoutMs
 * @returns {Promise<string|null>}
 */
async function synthesizeNewFileRemote(mount, relPath, maxBytes, timeoutMs) {
  const text = await readRemoteFile(mount.device, joinRemote(mount.remotePath, relPath), maxBytes, { timeoutMs })
  if (text === null) return null
  return buildNewFilePatch(relPath, text, maxBytes)
}

/**
 * Run one mutating git operation.
 *
 * @param {string} op operation name.
 * @param {string} root repository root.
 * @param {object} payload request payload.
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: boolean, message?: string, error?: string }>}
 */
export async function runOperation(op, root, payload, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30000
  const paths = Array.isArray(payload?.paths)
    ? payload.paths.map((value) => safeRelativePath(value)).filter((value) => value !== null)
    : []

  switch (op) {
    case 'stage': {
      if (paths.length === 0) return { ok: false, error: '没有要暂存的文件' }
      return report(await runGit(root, ['add', '--', ...paths], { timeoutMs }))
    }
    case 'unstage': {
      if (paths.length === 0) return { ok: false, error: '没有要取消暂存的文件' }
      const result = await runGit(root, ['reset', '-q', 'HEAD', '--', ...paths], { timeoutMs })
      if (result.code === 0) return report(result)
      const fallback = await runGit(root, ['rm', '--cached', '-r', '--quiet', '--', ...paths], { timeoutMs })
      return report(fallback)
    }
    case 'discard': {
      const tracked = Array.isArray(payload?.tracked) ? payload.tracked.map(safeRelativePath).filter(Boolean) : []
      const untracked = Array.isArray(payload?.untracked) ? payload.untracked.map(safeRelativePath).filter(Boolean) : []
      if (tracked.length > 0) {
        const restore = await runGit(root, ['restore', '--source=HEAD', '--', ...tracked], { timeoutMs })
        if (restore.code !== 0) {
          const checkout = await runGit(root, ['checkout', '--', ...tracked], { timeoutMs })
          if (checkout.code !== 0) return report(checkout)
        }
      }
      if (untracked.length > 0) {
        const mount = remoteDevMountOf(root)
        if (mount !== undefined && mount.device !== undefined) {
          for (const rel of untracked) {
            await runRemoteCommand(mount.device, 'rm', ['-f', '--', joinRemote(mount.remotePath, rel)], { timeoutMs })
          }
        } else {
          const { unlinkSync } = await import('node:fs')
          for (const rel of untracked) {
            try {
              unlinkSync(joinPath(root, rel))
            } catch {
              // already gone
            }
          }
        }
      }
      return { ok: true, message: '' }
    }
    case 'commit': {
      const message = typeof payload?.message === 'string' ? payload.message.trim() : ''
      if (message === '') return { ok: false, error: '提交信息不能为空' }
      const args = ['commit', '-m', message]
      if (payload?.amend === true) args.push('--amend')
      return report(await runGit(root, args, { timeoutMs }))
    }
    case 'fetch':
      return report(await runGit(root, ['fetch', '--all', '--prune'], { timeoutMs }))
    case 'pull':
      return report(await runGit(root, ['pull', '--no-rebase'], { timeoutMs }))
    case 'push':
      return report(await runGit(root, ['push'], { timeoutMs }))
    case 'checkout': {
      const branch = typeof payload?.branch === 'string' ? payload.branch.trim() : ''
      if (branch === '') return { ok: false, error: '缺少分支名' }
      return report(await runGit(root, ['checkout', branch], { timeoutMs }))
    }
    case 'createBranch': {
      const name = typeof payload?.name === 'string' ? payload.name.trim() : ''
      if (name === '' || /\s/u.test(name)) return { ok: false, error: '分支名无效' }
      return report(await runGit(root, ['checkout', '-b', name], { timeoutMs }))
    }
    case 'init':
      return report(await runGit(root, ['init', '-q'], { timeoutMs }))
    default:
      return { ok: false, error: '未知操作：' + String(op) }
  }
}

/**
 * Format a git result as an operation outcome.
 *
 * @param {{ code: number, stdout: string, stderr: string, timedOut: boolean }} result
 * @returns {{ ok: boolean, message?: string, error?: string }}
 */
function report(result) {
  const output = [result.stdout.trim(), result.stderr.trim()].filter((part) => part !== '').join('\n')
  if (result.timedOut) return { ok: false, error: 'Git 操作超时' }
  if (result.code !== 0) return { ok: false, error: output === '' ? 'Git 退出码 ' + String(result.code) : output }
  return { ok: true, message: output }
}

/**
 * Join a repository-relative path onto a root path (POSIX or Windows).
 *
 * @param {string} root
 * @param {string} relPath
 * @returns {string}
 */
function joinPath(root, relPath) {
  const separator = root.includes('\\') ? '\\' : '/'
  return root.replace(/[\\/]+$/u, '') + separator + relPath.replaceAll('/', separator)
}

/**
 * Clamp text to a byte budget for one response.
 *
 * @param {string} text
 * @param {number} maxBytes
 * @returns {string}
 */
function truncate(text, maxBytes) {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text
  return Buffer.from(text, 'utf8').subarray(0, maxBytes).toString('utf8') + '\n… (diff truncated)'
}

/**
 * Last non-empty line of a git error, for compact messages.
 *
 * @param {string} text
 * @returns {string}
 */
function trimDetail(text) {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return lines.length === 0 ? '' : lines[lines.length - 1]
}

/** @param {unknown} error @returns {string} */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
