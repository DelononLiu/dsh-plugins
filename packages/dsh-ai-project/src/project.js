/**
 * Project filesystem: root resolution, Task scanning, and guarded writes.
 *
 * Host plugins bypass the Agent's file sandbox, so this module carries the
 * boundary: realpath-based root confinement, only `tasks/*.md`, atomic
 * replace, and a stale-write check. Nothing here executes a command or reads
 * the network.
 *
 * @module dsh-ai-project/src/project
 */

import { promises as fs } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { buildTask } from './model.js'
import { appendSection, setField } from './frontmatter.js'

/** Default Task directory name. */
export const DEFAULT_TASKS_DIR = 'tasks'

/** Refuse files larger than this; they are not Task contracts. */
export const MAX_TASK_BYTES = 1024 * 1024

/** Marker file remote-dev writes at each device mount root. */
const REMOTE_MARKER = '.dsh-remote-dev.json'

/** Mount directory names that mean "this is a mirror, not the project". */
const REMOTE_SEGMENTS = new Set(['.dsh-remote-dev', '.dsh-ssh'])

/** Expected, user-facing failure. */
export class ProjectError extends Error {
  /**
   * @param {string} code - stable failure category.
   * @param {string} message - human-facing message.
   */
  constructor(code, message) {
    super(message)
    this.name = 'ProjectError'
    this.code = code
  }
}

/** Wrap an unexpected filesystem failure. */
function ioError(what, error) {
  const detail = error instanceof Error ? error.message : String(error)
  return new ProjectError('io', `${what}：${detail}`)
}

/** Whether `target` is strictly inside `root`. */
function isInside(root, target) {
  const rel = relative(root, target)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/** Throw unless `target` is strictly inside `root`. */
function assertInside(root, target, label = '路径') {
  if (!isInside(root, target)) {
    throw new ProjectError('escape', `${label}逃逸项目根：${target}`)
  }
}

/**
 * Reject a target whose nearest existing ancestor is a symlink out of the root,
 * before a recursive mkdir can write through it.
 *
 * @param {string} root - real project root.
 * @param {string} target - path that may not exist yet.
 * @param {string} label - failure label.
 */
async function assertExistingAncestorInside(root, target, label) {
  let current = target
  for (;;) {
    try {
      const real = await fs.realpath(current)
      if (real === root) return
      assertInside(root, real, label)
      return
    } catch (error) {
      if (error instanceof ProjectError) throw error
      if (error?.code !== 'ENOENT') throw error
      const parent = dirname(current)
      if (parent === current) return
      current = parent
    }
  }
}

/** The device mount note shown when a mirror root is detected. */
function remoteMessage(root, deviceId) {
  const device = deviceId === '' ? '' : `（设备 ${deviceId}）`
  return `当前工作区在 remote-dev 挂载路径下${device}：${root}\n`
    + '宿主写入只会落到本地镜像，不会进远端项目。v0 只在宿主可直接访问的本地工作区可用；'
    + '请改用本地工作区，或在插件配置 root 指定宿主可访问的路径（WSL 可用 \\\\wsl.localhost\\<发行版>\\…）。'
}

/**
 * Reject a root that is a remote-dev mirror: writing there is a silent no-op
 * from the remote project's point of view.
 *
 * @param {string} root - real root path.
 */
async function assertLocalRoot(root) {
  const segments = root.split(/[\\/]+/u).filter(segment => segment !== '')
  if (segments.some(segment => REMOTE_SEGMENTS.has(segment))) {
    throw new ProjectError('remote-workspace', remoteMessage(root, ''))
  }

  let current = root
  for (;;) {
    let markerText
    try {
      markerText = await fs.readFile(join(current, REMOTE_MARKER), 'utf8')
    } catch {
      markerText = undefined
    }
    if (markerText !== undefined) {
      let deviceId = ''
      try {
        const info = JSON.parse(markerText)
        if (typeof info?.deviceId === 'string') deviceId = info.deviceId
      } catch {
        // A malformed marker still proves this is a mount root.
      }
      throw new ProjectError('remote-workspace', remoteMessage(root, deviceId))
    }
    const parent = dirname(current)
    if (parent === current) return
    current = parent
  }
}

/**
 * Resolve the project root: configured absolute path, else the session cwd.
 *
 * Never falls back to `process.cwd()`: in the desktop Host that is the app
 * install directory, not a workspace.
 *
 * @param {{ configRoot?: unknown, cwd?: unknown }} options - raw config and
 *   `agent.session.header.cwd`.
 * @returns {Promise<string>} real absolute root.
 * @throws {ProjectError} when no root is available, it is missing, not a
 *   directory, or is a remote mirror.
 */
export async function resolveRoot(options = {}) {
  const rawConfig = typeof options.configRoot === 'string' ? options.configRoot.trim() : ''
  const rawCwd = typeof options.cwd === 'string' ? options.cwd.trim() : ''

  let candidate
  if (rawConfig !== '') {
    if (isAbsolute(rawConfig)) candidate = rawConfig
    else if (rawCwd !== '') candidate = resolve(rawCwd, rawConfig)
    else {
      throw new ProjectError('root-relative', '配置 root 是相对路径但会话没有工作目录；请改为绝对路径')
    }
  } else if (rawCwd !== '') {
    candidate = rawCwd
  } else {
    throw new ProjectError('no-root', '无法确定项目根：会话没有工作目录；请在插件配置 root 指定绝对路径')
  }
  candidate = resolve(candidate)

  let stat
  try {
    stat = await fs.stat(candidate)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new ProjectError('root-missing', `项目根不存在：${candidate}`)
    throw ioError('无法读取项目根', error)
  }
  if (!stat.isDirectory()) throw new ProjectError('root-not-dir', `项目根不是目录：${candidate}`)

  let root
  try {
    root = await fs.realpath(candidate)
  } catch (error) {
    throw ioError('无法解析项目根', error)
  }
  await assertLocalRoot(root)
  return root
}

/**
 * Resolve the Task directory, confined to the project root.
 *
 * @param {string} root - real project root.
 * @param {unknown} tasksDir - configured directory (relative or absolute).
 * @returns {string} absolute Task directory, lexically inside `root`.
 */
export function resolveTasksDir(root, tasksDir) {
  const raw = typeof tasksDir === 'string' && tasksDir.trim() !== '' ? tasksDir.trim() : DEFAULT_TASKS_DIR
  if (raw.includes('\0')) throw new ProjectError('bad-tasks-dir', 'tasksDir 含 NUL 字符')
  const target = resolve(root, raw)
  assertInside(root, target, `tasksDir `)
  return target
}

/**
 * Absolute path of one Task file, confined to the Task directory.
 *
 * @param {string} root - real project root.
 * @param {unknown} tasksDir - configured Task directory.
 * @param {string} id - generated or declared Task id.
 * @returns {string} absolute file path.
 */
export function taskPath(root, tasksDir, id) {
  const dir = resolveTasksDir(root, tasksDir)
  const target = join(dir, `${id}.md`)
  assertInside(dir, target, 'Task 文件')
  return target
}

/** POSIX-style path relative to the project root, for display. */
function displayPath(root, target) {
  return relative(root, target).split(sep).join('/')
}

/**
 * Display path of one Task file (`tasks/<id>.md`).
 *
 * @param {string} root - real project root.
 * @param {unknown} tasksDir - configured Task directory.
 * @param {string} id - Task id.
 * @returns {string} POSIX display path.
 */
export function relativeTaskPath(root, tasksDir, id) {
  return displayPath(root, taskPath(root, tasksDir, id))
}

/**
 * Display path of an already-resolved file, for results about scanned Tasks.
 *
 * @param {string} root - real project root.
 * @param {string} target - real path inside the root.
 * @returns {string} POSIX display path.
 */
export function relativePath(root, target) {
  return displayPath(root, target)
}

/** POSIX display label of the Task directory without a trailing slash. */
export function tasksDirLabel(root, tasksDir) {
  return displayPath(root, resolveTasksDir(root, tasksDir))
}

/**
 * Read and normalize one Task file.
 *
 * @param {string} root - real project root.
 * @param {string} dir - real Task directory.
 * @param {string} name - directory entry name.
 * @returns {Promise<object | undefined>} normalized Task, or undefined when
 *   the entry must be skipped (symlink escape, non-UTF-8, binary, too large,
 *   unreadable, or not a regular file).
 */
async function readTask(root, dir, name) {
  const file = join(dir, name)
  let stat
  try {
    stat = await fs.stat(file)
  } catch {
    return undefined
  }
  if (!stat.isFile() || stat.size > MAX_TASK_BYTES) return undefined

  let real
  try {
    real = await fs.realpath(file)
  } catch {
    return undefined
  }
  if (!isInside(root, real)) return undefined

  let buffer
  try {
    buffer = await fs.readFile(real)
  } catch {
    return undefined
  }
  if (buffer.includes(0)) return undefined

  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    return undefined
  }

  return buildTask({ text, file: name, filePath: real, mtimeMs: stat.mtimeMs, size: stat.size })
}

/**
 * Scan a project's Task directory.
 *
 * @param {string} root - real project root.
 * @param {unknown} tasksDir - configured Task directory.
 * @returns {Promise<{
 *   dir: string,
 *   dirExists: boolean,
 *   tasks: object[],
 *   skipped: number,
 * }>} scan result; a missing directory is not an error.
 */
export async function scanTasks(root, tasksDir) {
  const lexicalDir = resolveTasksDir(root, tasksDir)
  let entries
  try {
    entries = await fs.readdir(lexicalDir, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { dir: lexicalDir, dirExists: false, tasks: [], skipped: 0 }
    }
    throw ioError('无法读取 Task 目录', error)
  }

  let dir
  try {
    dir = await fs.realpath(lexicalDir)
  } catch (error) {
    throw ioError('无法解析 Task 目录', error)
  }
  assertInside(root, dir, 'Task 目录')

  const names = entries
    .filter(entry => entry.isFile() || entry.isSymbolicLink())
    .map(entry => entry.name)
    .filter(name => !name.startsWith('.') && name.toLowerCase().endsWith('.md'))
    .sort()

  const tasks = []
  let skipped = 0
  for (const name of names) {
    const task = await readTask(root, dir, name)
    if (task === undefined) skipped += 1
    else tasks.push(task)
  }
  return { dir, dirExists: true, tasks, skipped }
}

/**
 * Atomically replace one Task file after re-checking its mtime.
 *
 * @param {string} root - real project root.
 * @param {unknown} tasksDir - configured Task directory.
 * @param {object} task - Task as returned by a scan (carries the real path).
 * @param {string} text - complete new file text.
 * @returns {Promise<{ mtimeMs: number }>} the new mtime.
 * @throws {ProjectError} on a stale file, a path escape, or an unsupported
 *   Task shape (no declared id).
 */
export async function writeTask(root, tasksDir, task, text) {
  if (task.idDeclared !== true) {
    throw new ProjectError('no-id', `Task 缺少 frontmatter id，拒绝改写：${task.file}`)
  }
  const dir = resolveTasksDir(root, tasksDir)
  let realDir
  try {
    realDir = await fs.realpath(dir)
  } catch (error) {
    throw ioError('无法解析 Task 目录', error)
  }
  assertInside(root, realDir, 'Task 目录')
  assertInside(realDir, task.path, 'Task 文件')
  if (!task.path.toLowerCase().endsWith('.md')) {
    throw new ProjectError('bad-task-file', `只允许改写 .md Task 文件：${task.file}`)
  }

  let stat
  try {
    stat = await fs.stat(task.path)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new ProjectError('missing', `Task 文件已不存在：${task.file}`)
    throw ioError('无法读取 Task 文件', error)
  }
  if (!stat.isFile()) throw new ProjectError('bad-task-file', `不是普通文件：${task.file}`)
  if (stat.mtimeMs !== task.mtimeMs) {
    throw new ProjectError('stale', `文件已被改动，重试：${task.file}`)
  }

  const temp = join(realDir, `.task-${process.pid}-${randomBytes(6).toString('hex')}.tmp`)
  try {
    await fs.writeFile(temp, text, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {})
    throw ioError('无法写入临时文件', error)
  }
  try {
    await fs.rename(temp, task.path)
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {})
    throw ioError('无法替换 Task 文件', error)
  }
  try {
    const updated = await fs.stat(task.path)
    return { mtimeMs: updated.mtimeMs }
  } catch (error) {
    throw ioError('无法确认 Task 文件已替换', error)
  }
}

/**
 * Create one new Task file, never overwriting an existing file.
 *
 * @param {string} root - real project root.
 * @param {unknown} tasksDir - configured Task directory (created if missing).
 * @param {string} id - generated Task id.
 * @param {string} text - complete file text.
 * @returns {Promise<string>} real path of the created file.
 */
export async function createTask(root, tasksDir, id, text) {
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/u.test(id)) {
    throw new ProjectError('bad-id', `Task id 非法：${id}`)
  }
  const dir = resolveTasksDir(root, tasksDir)
  await assertExistingAncestorInside(root, dir, 'Task 目录')
  try {
    await fs.mkdir(dir, { recursive: true })
  } catch (error) {
    throw ioError('无法创建 Task 目录', error)
  }
  let realDir
  try {
    realDir = await fs.realpath(dir)
  } catch (error) {
    throw ioError('无法解析 Task 目录', error)
  }
  assertInside(root, realDir, 'Task 目录')

  const target = join(realDir, `${id}.md`)
  assertInside(realDir, target, 'Task 文件')
  try {
    await fs.writeFile(target, text, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    if (error?.code === 'EEXIST') throw new ProjectError('exists', `Task 已存在：${id}`)
    throw ioError('无法创建 Task 文件', error)
  }
  return target
}

/** Zero-pad a number. */
function pad(value) {
  return String(value).padStart(2, '0')
}

/**
 * Local `YYYY-MM-DD`.
 *
 * @param {Date} date - the clock value.
 * @returns {string} local date.
 */
export function formatDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * Local `YYYY-MM-DD HH:mm`.
 *
 * @param {Date} date - the clock value.
 * @returns {string} local date and time.
 */
export function formatDateTime(date) {
  return `${formatDate(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Collapse a title to one safe filename slug (ASCII only). */
function slugify(title) {
  const folded = String(title).normalize('NFKD').replace(/[\u0300-\u036f]/gu, '')
  const ascii = folded.replace(/[^\x20-\x7e]/gu, ' ')
  return ascii
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 32)
    .replace(/-+$/gu, '')
}

/**
 * Generate a unique Task id from a title and date.
 *
 * ASCII titles become `task-YYYYMMDD-<slug>`; titles with no ASCII slug fall
 * back to `task-YYYYMMDD-HHmm`. Collisions get `-2`, `-3`, ….
 *
 * @param {string} title - Task title.
 * @param {Date} date - creation time.
 * @param {Iterable<string>} existingIds - declared ids and existing file stems.
 * @returns {string} unique id.
 */
export function newTaskId(title, date, existingIds = []) {
  const day = formatDate(date).replace(/-/gu, '')
  const slug = slugify(title)
  const fallback = `${pad(date.getHours())}${pad(date.getMinutes())}`
  const base = `task-${day}-${slug === '' ? fallback : slug}`
  const used = new Set([...existingIds].map(value => String(value).toLowerCase()))
  if (!used.has(base)) return base
  for (let n = 2; n < 1000; n += 1) {
    const id = `${base}-${n}`
    if (!used.has(id)) return id
  }
  throw new ProjectError('id-exhausted', `无法生成唯一 Task id：${base}`)
}

/** Render a frontmatter scalar, quoting only when the value would be ambiguous. */
function renderScalar(value) {
  const text = String(value).replace(/\r?\n/gu, ' ').trim()
  if (text === '') return '""'
  if (/^["']|["']$/u.test(text) || /^[ \t]|[ \t]$/u.test(text)) {
    return `"${text.replace(/"/gu, '\\"')}"`
  }
  return text
}

/**
 * Render a new Task file from the contract template.
 *
 * The acceptance and execution sections start empty on purpose: a numbered
 * placeholder would be counted as a real contract item.
 *
 * @param {{
 *   id: string,
 *   title: string,
 *   createdAt: string,
 *   priority?: string,
 *   related?: string,
 *   turn?: string,
 * }} input - Task metadata.
 * @returns {string} complete file text.
 */
export function makeTaskText(input) {
  const lines = [
    '---',
    `id: ${input.id}`,
    `title: ${renderScalar(input.title)}`,
    `turn: ${input.turn ?? 'human'}`,
  ]
  if (input.priority) lines.push(`priority: ${input.priority}`)
  lines.push(`created_at: ${input.createdAt}`)
  if (input.related) lines.push(`related: ${input.related}`)
  lines.push(
    '---',
    '',
    '## 目标',
    '',
    '（待补：一句话说明要解决什么）',
    '',
    '## 验收契约',
    '',
    '（待补：每条一个可机械判定的验收；补完再 /task claim）',
    '',
    '## 约束',
    '',
    '（待补）',
    '',
    '## 产出物',
    '',
    '（待补）',
    '',
    '## 执行记录',
    '',
    '<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->',
    '',
  )
  return lines.join('\n')
}

/** Render AGENTS.md: boundaries only, never a process tutorial. */
function agentsTemplate(projectName, tasksLabel) {
  const heading = projectName === '' ? '# AGENTS.md' : `# AGENTS.md · ${projectName}`
  return `${heading}

## 能改哪些目录

- \`src/\`：可直接修改。
- \`tests/\`：可直接新增与修改。

## 不能碰哪些

- \`${tasksLabel}/\`：Task 的契约与状态由人通过 \`/task\` 修改；Agent 完成被派发的 Task 后，只把 frontmatter 的 \`turn\` 从 \`agent\` 改回 \`human\`，并在该 Task 的 \`## 执行记录\` 追加记录，不改其余内容。
- \`AGENTS.md\`：只由人修改。
- 项目根之外的任何路径。

## 验证命令在哪

- 待补：写清楚本项目的验证命令（v0 的 \`/task\` 不执行任何命令）。

## Task 在哪

- \`${tasksLabel}/*.md\`，一个 Task 一个文件；状态只看 frontmatter 的 \`turn\` 字段。
`
}

/**
 * Initialize the minimum project skeleton.
 *
 * Creates exactly AGENTS.md, the Task directory, `src/`, and `tests/`. Existing
 * entries are left untouched and reported. No extra empty scaffolds.
 *
 * @param {string} root - real project root.
 * @param {{ tasksDir?: unknown, projectName?: string }} options - config plus
 *   the optional `/task init <项目名>` argument.
 * @returns {Promise<{ created: string[], skipped: string[] }>} display labels.
 */
export async function initProject(root, options = {}) {
  const tasksDir = options.tasksDir
  const tasksLabel = tasksDirLabel(root, tasksDir)
  const projectName = String(options.projectName ?? '').replace(/\s+/gu, ' ').trim()
  const created = []
  const skipped = []

  const agents = join(root, 'AGENTS.md')
  try {
    await fs.writeFile(agents, agentsTemplate(projectName, tasksLabel), { encoding: 'utf8', flag: 'wx' })
    created.push('AGENTS.md')
  } catch (error) {
    if (error?.code === 'EEXIST') skipped.push('AGENTS.md')
    else throw ioError('无法创建 AGENTS.md', error)
  }

  const targets = [
    [resolveTasksDir(root, tasksDir), `${tasksLabel}/`],
    [join(root, 'src'), 'src/'],
    [join(root, 'tests'), 'tests/'],
  ]
  const seen = new Set()
  for (const [target, label] of targets) {
    if (seen.has(target)) continue
    seen.add(target)
    assertInside(root, target, '目录')
    let stat
    try {
      stat = await fs.stat(target)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw ioError(`无法读取 ${label}`, error)
    }
    if (stat !== undefined) {
      if (!stat.isDirectory()) throw new ProjectError('not-dir', `存在同名文件，无法建目录：${label}`)
      skipped.push(label)
      continue
    }
    await assertExistingAncestorInside(root, target, '目录')
    try {
      await fs.mkdir(target, { recursive: true })
      created.push(label)
    } catch (error) {
      throw ioError(`无法创建 ${label}`, error)
    }
  }

  return { created, skipped }
}

/** Replace the authoritative turn in place. */
export function setTurn(text, turn) {
  return setField(text, 'turn', turn)
}

/** Append a dated review section with the reason as one bullet. */
export function appendReview(text, heading, reason) {
  const body = `- ${String(reason).replace(/\s*\r?\n\s*/gu, ' ')}`
  return appendSection(text, heading, body)
}
