/**
 * Git plumbing for the Source Control panel.
 *
 * Every call shells out to the user's own `git` (system OpenSSH-style, no
 * library dependency). Arguments are passed as an array — never through a
 * shell — and the caller validates the working directory first.
 *
 * @module dsh-source-control/git
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { isAbsolute, join, normalize, sep } from 'node:path'
import { fromWslPath, toWslPath } from './paths.js'
import {
  buildRemoteArgv, buildRemoteGitArgv, configureRemoteGit, hostMountPath, joinRemote, readRemoteFile,
  remoteDevMountOf, runCommand, runRemoteCommand,
} from './remote-git.js'

const OUTPUT_CAP = 8 * 1024 * 1024
const MAX_UNTRACKED_LINES = 2000

/** Conflict status pairs of `git status --porcelain=v1`. */
const CONFLICT_PAIRS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

/** Field separator used by the log/show formats below (never a git output byte). */
const FIELD = '\u001f'

/** One `git log` record per line: hash, short hash, author, email, author time, refs, subject, parents. */
const LOG_FORMAT = ['%H', '%h', '%an', '%ae', '%at', '%D', '%s', '%P'].join('%x1f')

/** `git show -s` record: hash, short hash, author, email, author time, committer, commit time, parents, subject, body. */
const COMMIT_FORMAT = ['%H', '%h', '%an', '%ae', '%at', '%cn', '%ct', '%P', '%s', '%b'].join('%x1f')

/** `git log` rejection meaning "the branch has no commits yet": an empty history, not an error. */
const EMPTY_HISTORY = /does not have any commits yet|unknown revision|bad revision|ambiguous argument 'HEAD'/iu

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
/**
 * Repositories nested inside a workspace root, up to `maxDepth` levels down.
 *
 * A workspace is usually the checkout itself, but a monorepo folder, a wrapper
 * directory, or "my-project/repo" layouts put the checkout one or two levels
 * below it. Discovery runs on the side that holds the tree: a `find` on the
 * device for a remote-dev mount, a bounded walk for a local workspace.
 *
 * @param {string} cwd workspace root.
 * @param {number} timeoutMs command budget.
 * @param {number} [maxDepth] levels below the root to inspect (default 2).
 * @returns {Promise<{path: string, name: string, relative: string}[]>} host-side repo paths.
 */
export async function searchRepos(cwd, timeoutMs, maxDepth = 2) {
  const mount = remoteDevMountOf(cwd)
  if (mount !== undefined) {
    if (mount.device === undefined) return { repos: [], error: '这个工作区属于远程设备 "' + String(mount.deviceId) + '"，但设备未配置' }
    if (mount.device.enabled !== true) return { repos: [], error: '远程设备 "' + String(mount.device.name ?? mount.deviceId) + '" 已停用' }
    let invocation
    try {
      invocation = buildRemoteArgv(mount.device, 'find', [
        mount.remotePath, '-maxdepth', String(maxDepth + 1), '-name', '.git', '-prune', '-print',
      ])
    } catch (error) {
      return { repos: [], error: '无法构造远端命令：' + messageOf(error) }
    }
    const result = await runCommand(invocation.command, invocation.args, { timeoutMs })
    if (result.failed === true || result.code !== 0) {
      const detail = trimDetail(result.stderr)
      return { repos: [], error: '在设备上查找仓库失败（exit ' + String(result.code) + '）'
        + (detail === '' ? '：没有输出，通常是 SSH 连接或 PATH 问题' : '：' + detail) }
    }
    const repos = []
    for (const line of result.stdout.split('\n')) {
      const value = line.trim()
      if (value === '' || !value.endsWith('/.git')) continue
      const remoteRoot = value.slice(0, -'/.git'.length)
      if (remoteRoot === '' || remoteRoot === mount.remotePath) continue
      repos.push({
        path: hostMountPath(mount.deviceId, remoteRoot),
        name: remoteRoot.slice(remoteRoot.lastIndexOf('/') + 1),
        relative: remoteRoot.slice(mount.remotePath.replace(/\/+$/u, '').length + 1),
      })
    }
    return { repos, error: repos.length === 0 ? '设备上没有 .git（两层以内）' : '' }
  }

  const root = normalize(cwd)
  const repos = []
  const walk = (dir, depth, relative) => {
    if (depth > maxDepth || repos.length >= 20) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (repos.length >= 20) return
      if (entry.isDirectory() !== true) continue
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      const rel = relative === '' ? entry.name : relative + '/' + entry.name
      if (existsSync(join(full, '.git'))) {
        repos.push({ path: full, name: entry.name, relative: rel })
        continue
      }
      walk(full, depth + 1, rel)
    }
  }
  walk(root, 1, '')
  return { repos, error: repos.length === 0 ? '工作区两层以内没有 .git' : '' }
}

/**
 * Adopt the single repository nested under a workspace root.
 *
 * Only an unambiguous answer is adopted: zero or several nested repositories
 * leave the workspace exactly as it was (the panel keeps its "not a repo"
 * state), so the operator never gets a panel that silently picked one of two.
 *
 * @param {string} cwd workspace root.
 * @param {number} timeoutMs command budget.
 * @returns {Promise<{path: string, name: string, relative: string} | undefined>}
 */
export async function discoverRepos(cwd, timeoutMs, maxDepth = 2) {
  return (await searchRepos(cwd, timeoutMs, maxDepth)).repos
}

export async function adoptNestedRepo(cwd, timeoutMs) {
  const { repos } = await searchRepos(cwd, timeoutMs)
  if (repos.length !== 1) return undefined
  const repo = repos[0]
  try {
    // The adopted root is addressed by its own path in later requests; a remote
    // mount needs its mirror directory to exist for that path to validate.
    mkdirSync(repo.path, { recursive: true })
  } catch {
    // a missing mirror only costs the "isWorkspacePath" check, not discovery
  }
  return repo
}

export async function readStatus(cwd, timeoutMs) {
  const inside = await runGit(cwd, ['rev-parse', '--show-toplevel'], { timeoutMs })
  if (inside.failed) return { ok: false, error: 'Git 不可用：' + trimDetail(inside.stderr) }
  if (inside.code !== 0) {
    const adopted = await adoptNestedRepo(cwd, timeoutMs)
    if (adopted !== undefined) {
      const nested = await readStatus(adopted.path, timeoutMs)
      if (nested.ok === true && nested.status?.isRepo === true) {
        return { ...nested, status: { ...nested.status, adopted } }
      }
    }
    const vcs = await detectVcs(cwd, timeoutMs)
    const search = await searchRepos(cwd, timeoutMs)
    return { ok: true, status: { isRepo: false, git: true, cwd, vcs, repoSearch: { error: search.error, found: search.repos.length } } }
  }
  const insideRoot = inside.stdout.trim()
  const mount = remoteDevMountOf(cwd)
  const root = mount !== undefined
    ? hostMountPath(mount.deviceId, insideRoot)
    : resolveGitStrategy().kind === 'wsl' ? fromWslPath(insideRoot, cwd) : insideRoot

  const [branch, head, aheadBehind, porcelain, branches, worktreeList] = await Promise.all([
    runGit(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { timeoutMs }),
    runGit(root, ['rev-parse', '--short', 'HEAD'], { timeoutMs }),
    runGit(root, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD'], { timeoutMs }),
    runGit(root, ['status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignored=no'], { timeoutMs }),
    runGit(root, ['for-each-ref', '--format=%(refname:short)', '--sort=refname', 'refs/heads'], { timeoutMs }),
    runGit(root, ['worktree', 'list', '--porcelain'], { timeoutMs }),
  ])

  const parsed = parsePorcelainZ(porcelain.stdout)
  const counts = /^(\d+)\s+(\d+)/u.exec(aheadBehind.stdout.trim())
  const convertWorktreePath = mount !== undefined
    ? (path) => path
    : resolveGitStrategy().kind === 'wsl' ? (path) => fromWslPath(path, cwd) : (path) => path
  // `cwd` is the spelling `/status` accepts for that worktree: a remote worktree
  // maps back through the mount tree, everything else reuses the display path.
  const resolveWorktreeCwd = mount !== undefined
    ? (path) => hostMountPath(mount.deviceId, path)
    : convertWorktreePath
  const worktrees = worktreeList.code === 0 && worktreeList.failed !== true
    ? parseWorktreeList(worktreeList.stdout, {
      currentPath: insideRoot,
      convert: convertWorktreePath,
      resolveCwd: resolveWorktreeCwd,
    })
    : []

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
      worktrees,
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
    const adopted = await adoptNestedRepo(cwd, timeoutMs)
    if (adopted !== undefined) {
      const nested = await readBranch(adopted.path, timeoutMs)
      if (nested.ok === true && nested.status?.isRepo === true) {
        return { ...nested, status: { ...nested.status, adopted } }
      }
    }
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
 * Read the commit history of the current branch, newest first.
 *
 * One extra record is requested so the panel can tell "this is all" from
 * "there is more" without a second git call.
 *
 * @param {string} root repository root.
 * @param {{limit?: number, timeoutMs?: number}} [options]
 * @returns {Promise<{ok: true, commits: object[], hasMore: boolean} | {ok: false, error: string}>}
 */
export async function readCommits(root, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30000
  const limit = clampCommitLimit(options.limit)
  const result = await runGit(
    root,
    [
      'log', '-n', String(limit + 1), '--no-color', '--format=' + LOG_FORMAT,
      // Full ref names let `parseRefDecoration` tell a local branch from a
      // remote-tracking one (`feat/x` vs `origin/feat/x` are both short names).
      '--decorate=full',
      // `origin/HEAD` is a symbolic alias of `origin/main`, not a branch of its own.
      '--decorate-refs-exclude=refs/remotes/**/HEAD',
    ],
    { timeoutMs },
  )
  if (result.failed) return { ok: false, error: 'Git 不可用：' + trimDetail(result.stderr) }
  if (result.code !== 0) {
    if (EMPTY_HISTORY.test(result.stderr)) return { ok: true, commits: [], hasMore: false }
    return { ok: false, error: trimDetail(result.stderr) || '读取提交历史失败' }
  }
  const commits = parseCommitLog(result.stdout)
  return { ok: true, commits: commits.slice(0, limit), hasMore: commits.length > limit }
}

/**
 * Read one commit with its unified diff, for the commit detail view.
 *
 * @param {string} root repository root.
 * @param {string} hash full or abbreviated commit hash.
 * @param {{timeoutMs?: number, maxBytes?: number}} [options]
 * @returns {Promise<{ok: true, commit: object, patch: string} | {ok: false, error: string}>}
 */
export async function readCommitDetail(root, hash, options = {}) {
  const ref = typeof hash === 'string' ? hash.trim() : ''
  if (!/^[0-9a-f]{4,40}$/iu.test(ref)) return { ok: false, error: '提交哈希无效' }
  const timeoutMs = options.timeoutMs ?? 30000
  const maxBytes = options.maxBytes ?? 1048576

  const meta = await runGit(
    root,
    ['show', '-s', '--no-color', '--shortstat', '--format=' + COMMIT_FORMAT, ref],
    { timeoutMs },
  )
  if (meta.failed) return { ok: false, error: 'Git 不可用：' + trimDetail(meta.stderr) }
  if (meta.code !== 0) return { ok: false, error: trimDetail(meta.stderr) || '读取提交失败' }
  const commit = parseCommitMeta(meta.stdout)
  if (commit === null) return { ok: false, error: '无法解析提交信息' }

  // `-m --first-parent` makes a merge commit describe what it brought onto
  // the checked-out line (a plain `git show <merge>` prints no diff at all).
  const statuses = await runGit(
    root,
    ['show', '-m', '--first-parent', '--no-color', '--name-status', '-z', '--find-renames', '--format=', ref],
    { timeoutMs },
  )
  if (statuses.failed) return { ok: false, error: 'Git 不可用：' + trimDetail(statuses.stderr) }
  if (statuses.code !== 0) return { ok: false, error: trimDetail(statuses.stderr) || '读取提交文件失败' }
  const files = parseCommitFileStatus(statuses.stdout)

  const patch = await runGit(
    root,
    ['show', '-m', '--first-parent', '--no-color', '--no-ext-diff', '--unified=3', '--format=', '--patch', ref],
    { timeoutMs },
  )
  if (patch.failed) return { ok: false, error: 'Git 不可用：' + trimDetail(patch.stderr) }
  if (patch.code !== 0) return { ok: false, error: trimDetail(patch.stderr) || '读取提交差异失败' }
  return { ok: true, commit, files, patch: truncate(patch.stdout, maxBytes) }
}

/** Badge order of VS Code's history item refs: current branch, other local branches, remotes, tags. */
const REF_KIND_RANK = { head: 0, detached: 0, branch: 1, remote: 2, tag: 3, other: 4 }

/**
 * Classify one full `git log --decorate=full` (`%D`) decoration for a COMMITS badge.
 *
 * The name is the short display name git uses (`main`, `origin/main`, `v1`); `kind`
 * picks the badge icon/colour in the client. `detached` is the bare `HEAD` of a
 * detached checkout (a real `HEAD -> <branch>` is `head`).
 *
 * @param {string} raw one decoration from `%D`, e.g. `HEAD -> refs/heads/main` or `tag: refs/tags/v1`
 * @returns {{ name: string, kind: 'head'|'detached'|'branch'|'remote'|'tag'|'other' } | null}
 */
export function parseRefDecoration(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text === '') return null
  if (text === 'HEAD') return { name: 'HEAD', kind: 'detached' }
  if (text.startsWith('HEAD -> ')) {
    const full = text.slice('HEAD -> '.length)
    return { name: full.replace(/^refs\/heads\//u, ''), kind: 'head' }
  }
  if (text.startsWith('tag: ')) {
    const full = text.slice('tag: '.length)
    return { name: full.replace(/^refs\/tags\//u, ''), kind: 'tag' }
  }
  if (text.startsWith('refs/heads/')) return { name: text.slice('refs/heads/'.length), kind: 'branch' }
  if (text.startsWith('refs/remotes/')) return { name: text.slice('refs/remotes/'.length), kind: 'remote' }
  return { name: text, kind: 'other' }
}

/** Sort commit refs the way VS Code orders history item references. */
function compareRefDecorations(left, right) {
  const delta = (REF_KIND_RANK[left.kind] ?? 9) - (REF_KIND_RANK[right.kind] ?? 9)
  return delta !== 0 ? delta : left.name.localeCompare(right.name)
}

/**
 * Parse the `LOG_FORMAT` stream of `readCommits`.
 *
 * @param {string} text
 * @returns {object[]}
 */
export function parseCommitLog(text) {
  const commits = []
  for (const line of String(text ?? '').split('\n')) {
    if (line === '') continue
    const parts = line.split(FIELD)
    if (parts.length < 7) continue
    const [hash, shortHash, author, email, at, refs, subject] = parts
    if (!/^[0-9a-f]{7,40}$/iu.test(hash)) continue
    const time = Number(at)
    commits.push({
      hash,
      shortHash,
      author,
      email,
      time: Number.isFinite(time) ? time * 1000 : 0,
      refs: String(refs ?? '')
        .split(',')
        .map(parseRefDecoration)
        .filter((ref) => ref !== null)
        .sort(compareRefDecorations),
      // Appended after the old fields so a client reloaded against an older
      // host (7 fields) stays compatible; an old client ignores this extra field.
      parents: String(parts[7] ?? '').split(' ').filter((parent) => parent !== ''),
      subject: subject === '' ? '(无提交信息)' : subject,
    })
  }
  return commits
}

/**
 * Parse `git show --name-status -z` into the changed-file rows the COMMITS
 * expansion and its hover detail show, in the same order as the patch sections.
 *
 * @param {string} text NUL-separated status/path tokens
 * @returns {{ status: string, path: string, oldPath?: string }[]}
 */
export function parseCommitFileStatus(text) {
  const tokens = String(text ?? '').split('\0')
  const files = []
  let index = 0
  while (index < tokens.length) {
    const code = tokens[index++]
    if (code === '') continue
    const status = code[0]
    if (status === 'R' || status === 'C') {
      const oldPath = tokens[index++]
      const path = tokens[index++]
      if (path === undefined) break
      files.push({ status, path, oldPath })
    } else {
      const path = tokens[index++]
      if (path === undefined) break
      files.push({ status, path })
    }
  }
  return files
}

/**
 * Parse the `COMMIT_FORMAT` + `--shortstat` output of `readCommitDetail`.
 *
 * @param {string} text
 * @returns {object|null}
 */
export function parseCommitMeta(text) {
  const lines = String(text ?? '').split('\n')
  const parts = (lines[0] ?? '').split(FIELD)
  if (parts.length < 10) return null
  const [hash, shortHash, author, email, at, committer, ct, parents, subject, ...bodyParts] = parts
  if (!/^[0-9a-f]{7,40}$/iu.test(hash)) return null
  const rest = [bodyParts.join(FIELD), ...lines.slice(1)].join('\n')
  const statMatch = /(?:^|\n)[ \t]*\d+ files? changed[^\n]*\n?$/u.exec(rest)
  const stat = statMatch === null ? '' : statMatch[0].trim()
  const body = (statMatch === null ? rest : rest.slice(0, statMatch.index)).trim()
  const authorTime = Number(at)
  const commitTime = Number(ct)
  return {
    hash,
    shortHash,
    author,
    email,
    time: Number.isFinite(authorTime) ? authorTime * 1000 : 0,
    committer,
    commitTime: Number.isFinite(commitTime) ? commitTime * 1000 : 0,
    parents: String(parents ?? '').split(' ').filter((parent) => parent !== ''),
    subject: subject === '' ? '(无提交信息)' : subject,
    body,
    stat,
  }
}

/**
 * Clamp the requested history length to something a narrow panel can render.
 *
 * @param {unknown} value
 * @returns {number}
 */
export function clampCommitLimit(value) {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed) || parsed <= 0) return 50
  return Math.min(Math.max(Math.trunc(parsed), 1), 200)
}

/**
 * Parse `git worktree list --porcelain` output.
 *
 * The first record is the primary worktree, the rest are linked worktrees.
 * `current` marks the worktree the panel is looking at, so the client can skip
 * it (the branch row already represents it) and indent the others under it.
 * `cwd` is the host path that can be passed back to `/status` to view that
 * worktree (a remote worktree maps through the mount tree).
 *
 * @param {string} text
 * @param {{currentPath?: string, convert?: (path: string) => string, resolveCwd?: (path: string) => string}} [options]
 * @returns {object[]}
 */
export function parseWorktreeList(text, options = {}) {
  const currentPath = normalizeWorktreePath(options.currentPath)
  const convert = typeof options.convert === 'function' ? options.convert : (path) => path
  const resolveCwd = typeof options.resolveCwd === 'function' ? options.resolveCwd : convert
  const entries = []
  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith('worktree ')) {
      entries.push({ path: line.slice('worktree '.length), head: '', branch: null, bare: false, detached: false, locked: false, prunable: false })
      continue
    }
    const entry = entries[entries.length - 1]
    if (entry === undefined) continue
    if (line === 'bare') entry.bare = true
    else if (line === 'detached') entry.detached = true
    else if (line.startsWith('HEAD ')) entry.head = line.slice(5)
    else if (line.startsWith('branch ')) entry.branch = line.slice(7).replace(/^refs\/heads\//u, '')
    else if (line === 'locked' || line.startsWith('locked ')) entry.locked = true
    else if (line === 'prunable' || line.startsWith('prunable ')) entry.prunable = true
  }
  return entries.map((entry, index) => {
    const gitPath = entry.path
    return {
      path: convert(gitPath),
      cwd: resolveCwd(gitPath),
      head: entry.head.slice(0, 7),
      branch: entry.branch,
      bare: entry.bare,
      detached: entry.detached,
      locked: entry.locked,
      prunable: entry.prunable,
      primary: index === 0,
      current: currentPath !== '' && normalizeWorktreePath(gitPath) === currentPath,
    }
  })
}

/**
 * Compare git path spellings across separators and trailing slashes.
 *
 * @param {unknown} path
 * @returns {string}
 */
function normalizeWorktreePath(path) {
  return String(path ?? '').replace(/[\\/]+$/u, '').replace(/\\/gu, '/')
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
