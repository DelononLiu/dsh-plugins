/**
 * Project filesystem operations over the kernel's `ctx.fs` capability seam.
 *
 * A Task project is addressed by opaque `FsTarget`s, never by host paths: the
 * filesystem service decides whether a target lives on the host or on a
 * remote-device mount. That keeps this plugin out of the remote/local
 * question entirely — it reads and writes the session's project world.
 *
 * @module dsh-ai-project/src/project
 */

import { createHash } from 'node:crypto'
import { isAbsolute, relative, sep } from 'node:path'
import { buildTask } from './model.js'
import { appendSection, setField } from './frontmatter.js'

/** Default Task directory name. */
export const DEFAULT_TASKS_DIR = 'tasks'

/** Refuse files larger than this; they are not Task contracts. */
export const MAX_TASK_BYTES = 1024 * 1024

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

/** The stable code carried by an `FsError`, if any. */
function codeOf(error) {
  return typeof error?.code === 'string' ? error.code : ''
}

/** A missing target, whether the backend said `ENOENT` or `FS_NOT_FOUND`. */
function isMissing(error) {
  return codeOf(error) === 'FS_NOT_FOUND' || error?.code === 'ENOENT'
}

/** A write that lost the create/version race. */
function isNotObserved(error) {
  return codeOf(error) === 'FS_NOT_OBSERVED' || error?.code === 'EEXIST'
}

/** Wrap an unexpected filesystem failure. */
function ioError(what, error) {
  const detail = error instanceof Error ? error.message : String(error)
  return new ProjectError('io', `${what}：${detail}`)
}

/** POSIX display path relative to the project root. */
function relativeDisplay(root, target) {
  return relative(root.displayPath, target.displayPath).split(sep).join('/')
}

/** Resolve one path against the project root and verify containment. */
async function containedTarget(fs, root, path) {
  const target = await fs.resolve(path, { cwd: root.displayPath })
  if (target.targetKey === root.targetKey || !fs.contains(root, target)) {
    throw new ProjectError('escape', `路径逃逸项目根：${target.displayPath}`)
  }
  return target
}

/**
 * Resolve the project root: configured path, else the session cwd.
 *
 * @param {object} fs - `ctx.fs`.
 * @param {{ configRoot?: unknown, cwd?: unknown }} options
 * @returns {Promise<object>} the root `FsTarget`.
 */
export async function resolveRoot(fs, options = {}) {
  const rawConfig = typeof options.configRoot === 'string' ? options.configRoot.trim() : ''
  const rawCwd = typeof options.cwd === 'string' ? options.cwd.trim() : ''

  let path
  let cwd
  if (rawConfig !== '') {
    if (isAbsolute(rawConfig)) path = rawConfig
    else if (rawCwd !== '') {
      path = rawConfig
      cwd = rawCwd
    } else {
      throw new ProjectError('root-relative', '配置 root 是相对路径但会话没有工作目录；请改为绝对路径')
    }
  } else if (rawCwd !== '') {
    path = rawCwd
  } else {
    throw new ProjectError('no-root', '无法确定项目根：会话没有工作目录；请在插件配置 root 指定绝对路径')
  }

  let target
  try {
    target = await fs.resolve(path, cwd === undefined ? undefined : { cwd })
  } catch (error) {
    throw new ProjectError('root-missing', `项目根无法解析：${path}`)
  }

  let info
  try {
    info = await fs.stat(target)
  } catch (error) {
    throw ioError('无法读取项目根', error)
  }
  if (info === undefined) throw new ProjectError('root-missing', `项目根不存在：${target.displayPath}`)
  if (info.type !== 'directory') {
    throw new ProjectError('root-not-dir', `项目根不是目录：${target.displayPath}`)
  }
  return target
}

/**
 * Resolve the Task directory, confined to the root.
 *
 * @param {object} fs - `ctx.fs`.
 * @param {object} root - root `FsTarget`.
 * @param {unknown} tasksDir - configured directory.
 * @returns {Promise<object>} Task directory target.
 */
export async function resolveTasksDir(fs, root, tasksDir) {
  const raw = typeof tasksDir === 'string' && tasksDir.trim() !== '' ? tasksDir.trim() : DEFAULT_TASKS_DIR
  if (raw.includes('\0')) throw new ProjectError('bad-tasks-dir', 'tasksDir 含 NUL 字符')
  const target = await containedTarget(fs, root, raw)
  let info
  try {
    info = await fs.lstat(target.displayPath, { cwd: root.displayPath })
  } catch (error) {
    if (!isMissing(error)) throw ioError('无法检查 Task 目录', error)
  }
  if (info?.type === 'symlink') {
    throw new ProjectError('escape', `Task 目录不能是符号链接：${target.displayPath}`)
  }
  return target
}

/** Resolve one Task file target inside the Task directory. */
async function taskTarget(fs, tasksDir, id) {
  return containedTarget(fs, tasksDir, `${id}.md`)
}

/** Display label of the Task directory without a trailing slash. */
export async function tasksDirLabel(fs, root, tasksDir) {
  return relativeDisplay(root, await resolveTasksDir(fs, root, tasksDir))
}

/** Read and normalize one Task file. */
async function readTask(fs, root, entry) {
  if (entry.type !== 'file') return undefined
  if (entry.size !== undefined && entry.size > MAX_TASK_BYTES) return undefined
  if (!fs.contains(root, entry.target)) return undefined
  let text
  try {
    text = await fs.readText(entry.target)
  } catch {
    return undefined
  }
  if (typeof text !== 'string' || text.includes('\0')) return undefined
  if (text.length > MAX_TASK_BYTES) return undefined
  let version = entry.version
  if (version === undefined) {
    try {
      const info = await fs.stat(entry.target)
      version = info?.version
    } catch {
      return undefined
    }
  }
  if (version === undefined) return undefined
  return buildTask({
    text,
    file: entry.name,
    target: entry.target,
    displayPath: entry.target.displayPath,
    version,
    size: entry.size ?? text.length,
  })
}

/**
 * Scan the Task directory.
 *
 * @param {object} fs - `ctx.fs`.
 * @param {object} root - root target.
 * @param {unknown} tasksDir - configured Task directory.
 * @returns {Promise<{ tasksDir: object, dirExists: boolean, tasks: object[], skipped: number }>}
 */
export async function scanTasks(fs, root, tasksDir) {
  const dir = await resolveTasksDir(fs, root, tasksDir)
  let entries
  try {
    entries = await fs.listDir(dir)
  } catch (error) {
    if (isMissing(error)) return { tasksDir: dir, dirExists: false, tasks: [], skipped: 0 }
    throw ioError('无法读取 Task 目录', error)
  }

  const names = entries
    .filter(entry => entry !== undefined && entry !== null)
    .filter(entry => !entry.name.startsWith('.') && entry.name.toLowerCase().endsWith('.md'))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))

  const tasks = []
  let skipped = 0
  for (const entry of names) {
    const task = await readTask(fs, root, entry)
    if (task === undefined) skipped += 1
    else tasks.push(task)
  }
  return { tasksDir: dir, dirExists: true, tasks, skipped }
}

/**
 * Atomically replace one Task file under its version guard.
 *
 * @returns {Promise<{ version: string }>}
 */
export async function writeTask(fs, tasksDir, task, text) {
  if (task.idDeclared !== true) {
    throw new ProjectError('no-id', `Task 缺少 frontmatter id，拒绝改写：${task.file}`)
  }
  if (!fs.contains(tasksDir, task.target)) {
    throw new ProjectError('escape', `Task 文件逃逸 Task 目录：${task.displayPath}`)
  }
  let outcome
  try {
    outcome = await fs.writeText(task.target, text, { kind: 'replaceIfVersion', version: task.version })
  } catch (error) {
    if (codeOf(error) === 'FS_STALE_VERSION') {
      throw new ProjectError('stale', `文件已被改动，重试：${task.file}`)
    }
    if (isMissing(error)) throw new ProjectError('missing', `Task 文件已不存在：${task.file}`)
    throw ioError('无法替换 Task 文件', error)
  }
  return { version: outcome.version }
}

/**
 * Create one new Task file; never overwrites.
 *
 * @returns {Promise<{ target: object, version: string }>}
 */
export async function createTask(fs, root, tasksDir, id, text) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/u.test(id)) {
    throw new ProjectError('bad-id', `Task id 非法：${id}`)
  }
  const dir = await resolveTasksDir(fs, root, tasksDir)
  const target = await taskTarget(fs, dir, id)
  let outcome
  try {
    outcome = await fs.writeText(target, text, { kind: 'createIfAbsent' })
  } catch (error) {
    if (isNotObserved(error)) throw new ProjectError('exists', `Task 已存在：${id}`)
    throw ioError('无法创建 Task 文件', error)
  }
  return { target, version: outcome.version }
}

/** Zero-pad a number. */
function pad(value) {
  return String(value).padStart(2, '0')
}

/** Local `YYYY-MM-DD`. */
export function formatDate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Local `YYYY-MM-DD HH:mm`. */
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
 * @param {string} title - Task title.
 * @param {Date} date - creation time.
 * @param {Iterable<string>} existingIds - declared ids and existing file stems.
 * @returns {string} unique id.
 */
export function newTaskId(title, date, existingIds = [], number = 1) {
  const slug = slugify(title)
  const fallback = `${pad(date.getHours())}${pad(date.getMinutes())}`
  const base = `T${String(number).padStart(4, '0')}-${slug === '' ? fallback : slug}`
  const used = new Set([...existingIds].map(value => String(value).toLowerCase()))
  if (!used.has(base.toLowerCase())) return base
  for (let n = 2; n < 1000; n += 1) {
    const id = `${base}-${n}`
    if (!used.has(id.toLowerCase())) return id
  }
  throw new ProjectError('id-exhausted', `无法生成唯一 Task id：${base}`)
}

/** Render a frontmatter scalar, quoting only when ambiguous. */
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
 * @param {{ id: string, number?: number, type?: string, title: string, createdAt: string, priority?: string, related?: string, turn?: string }} input
 * @returns {string}
 */
export function makeTaskText(input) {
  const lines = [
    '---',
    `id: ${input.id}`,
    ...(input.number === undefined ? [] : [`number: ${input.number}`]),
    `type: ${input.type ?? 'feature'}`,
    `title: ${renderScalar(input.title)}`,
    'stage: draft',
    `turn: ${input.turn ?? 'human'}`,
  ]
  if (input.priority) lines.push(`priority: ${input.priority}`)
  lines.push(`created_at: ${input.createdAt}`)
  if (input.related) lines.push(`related: ${input.related}`)
  lines.push('verify: []')
  lines.push(
    '---',
    '',
    '## 目标',
    '',
    '（待补：一句话说明要解决什么）',
    '',
    '## 验收契约',
    '',
    '（待补：每条一个可机械判定的验收；补完再 /task start）',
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
 * Creates exactly AGENTS.md, the Task directory, `src/`, and `tests/`.
 * Directories are materialized with an ignored `.gitkeep` (the fs seam has no
 * mkdir operation); existing entries are left untouched and reported.
 *
 * @param {object} fs - `ctx.fs`.
 * @param {object} root - root target.
 * @param {{ tasksDir?: unknown, projectName?: string }} options
 * @returns {Promise<{ created: string[], skipped: string[] }>}
 */
export async function initProject(fs, root, options = {}) {
  const tasksDir = options.tasksDir
  const tasksTarget = await resolveTasksDir(fs, root, tasksDir)
  const tasksLabel = relativeDisplay(root, tasksTarget)
  const projectName = String(options.projectName ?? '').replace(/\s+/gu, ' ').trim()
  const created = []
  const skipped = []

  const agents = await containedTarget(fs, root, 'AGENTS.md')
  try {
    await fs.writeText(agents, agentsTemplate(projectName, tasksLabel), { kind: 'createIfAbsent' })
    created.push('AGENTS.md')
  } catch (error) {
    if (isNotObserved(error)) skipped.push('AGENTS.md')
    else throw ioError('无法创建 AGENTS.md', error)
  }

  const ensureDirectory = async (target, label) => {
    const info = await fs.stat(target)
    if (info !== undefined) {
      if (info.type !== 'directory') throw new ProjectError('not-dir', `存在同名文件，无法建目录：${label}`)
      skipped.push(label)
      return
    }
    const keep = await containedTarget(fs, target, '.gitkeep')
    try {
      await fs.writeText(keep, '', { kind: 'createIfAbsent' })
      created.push(label)
    } catch (error) {
      if (isNotObserved(error)) skipped.push(label)
      else throw ioError(`无法创建 ${label}`, error)
    }
  }

  await ensureDirectory(tasksTarget, `${tasksLabel}/`)
  await ensureDirectory(await containedTarget(fs, root, 'src'), 'src/')
  await ensureDirectory(await containedTarget(fs, root, 'tests'), 'tests/')
  await ensureDirectory(await containedTarget(fs, root, 'specs'), 'specs/')
  await ensureDirectory(await containedTarget(fs, root, 'sops'), 'sops/')
  await ensureDirectory(await containedTarget(fs, root, 'skills'), 'skills/')
  await ensureDirectory(await containedTarget(fs, root, 'evidence'), 'evidence/')
  const sop = await containedTarget(fs, root, 'sops/bugfix/1.json')
  try {
    await fs.writeText(sop, JSON.stringify({
      name: 'bugfix', version: 1,
      stages: ['draft', 'spec-review', 'ready', 'executing', 'evidence', 'br-review', 'merged', 'closed'],
      humanGates: ['spec-review', 'br-review', 'merged'],
      transitions: {
        draft: ['spec-review'], 'spec-review': ['ready', 'draft'], ready: ['executing'],
        executing: ['evidence'], evidence: ['br-review', 'executing'],
        'br-review': ['merged', 'executing'], merged: ['closed'], closed: [],
      },
    }, null, 2) + '\n', { kind: 'createIfAbsent' })
    created.push('sops/bugfix/1.json')
  } catch (error) {
    if (isNotObserved(error)) skipped.push('sops/bugfix/1.json')
    else throw ioError('无法创建 SOP 模板', error)
  }
  return { created, skipped }
}

/** Whether one project-relative file exists and is a regular file. */
export async function fileExists(fs, root, path) {
  try {
    const target = await containedTarget(fs, root, path)
    const info = await fs.stat(target)
    return info?.type === 'file'
  } catch {
    return false
  }
}

/** Replace the authoritative turn in place. */
export function setTurn(text, turn) {
  return setField(text, 'turn', turn)
}

/** Record the Task's one session relation without touching `turn`. */
export function setSession(text, sessionId) {
  return setField(text, 'session', sessionId)
}

/** Record the Task's stable display number. */
export function setNumber(text, number) {
  return setField(text, 'number', String(number))
}

/** Record the authoritative workflow stage. */
export function setStage(text, stage) {
  return setField(text, 'stage', stage)
}

/** Append a dated review section with the reason as one bullet. */
export function appendReview(text, heading, reason) {
  const body = `- ${String(reason).replace(/\s*\r?\n\s*/gu, ' ')}`
  return appendSection(text, heading, body)
}

/** Append one bullet to the existing `## 执行记录` section. */
export function appendExecutionRecord(text, line) {
  const source = String(text ?? '')
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(/\r?\n/u)
  const start = lines.findIndex(value => /^##\s+执行记录\s*$/u.test(value))
  const bullet = `- ${String(line).replace(/\s*\r?\n\s*/gu, ' ')}`
  if (start === -1) return appendSection(source, '执行记录', bullet)
  let end = lines.length
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^##\s+/u.test(lines[index])) { end = index; break }
  }
  let insert = end
  while (insert > start + 1 && lines[insert - 1].trim() === '') insert -= 1
  lines.splice(insert, 0, bullet)
  return lines.join(eol)
}

/** Versioned SOP file for `name@version`; version N maps to N.json. */
export function sopPathFor(sop) {
  const match = /^([a-z0-9][a-z0-9-]*)@(\d+)$/u.exec(String(sop ?? '').trim())
  if (match === null) return undefined
  return `sops/${match[1]}/${match[2]}.json`
}

/** Whether a versioned SOP file exists. */
export async function sopExists(fs, root, sop) {
  const path = sopPathFor(sop)
  return path !== undefined && await fileExists(fs, root, path)
}

/** Stable hash of specs/sops/skills content (paths + bytes). */
export async function hashProtected(fs, root) {
  const hash = createHash('sha256')
  const walk = async (dirName) => {
    let rootTarget
    try { rootTarget = await containedTarget(fs, root, dirName) } catch { return }
    const visit = async (target, prefix) => {
      let entries
      try { entries = await fs.listDir(target) } catch { return }
      const sorted = [...entries].filter(entry => entry !== undefined && entry !== null)
        .sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
      for (const entry of sorted) {
        if (entry.name.startsWith('.')) continue
        const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
        if (entry.type === 'directory') await visit(entry.target, path)
        else if (entry.type === 'file') {
          try {
            const text = await fs.readText(entry.target)
            hash.update(`${dirName}/${path}\0${text}\0`)
          } catch { /* unreadable protected file simply changes the hash */ }
        }
      }
    }
    await visit(rootTarget, '')
  }
  for (const dirName of ['specs', 'sops', 'skills']) await walk(dirName)
  return hash.digest('hex')
}

/** Record the protected-tree hash taken when execution starts. */
export function setProtectedHash(text, hash) {
  return setField(text, 'protected_hash', hash)
}

/**
 * Bind the project operations to one filesystem service.
 *
 * @param {object} fs - `ctx.fs`.
 * @returns {object} project operations used by the verb layer.
 */
export function createProject(fs) {
  if (fs === undefined || fs === null
    || typeof fs.resolve !== 'function' || typeof fs.writeText !== 'function') {
    throw new ProjectError('no-fs', 'context has no filesystem service')
  }
  return {
    ProjectError,
    DEFAULT_TASKS_DIR,
    MAX_TASK_BYTES,
    resolveRoot: options => resolveRoot(fs, options),
    resolveTasksDir: (root, tasksDir) => resolveTasksDir(fs, root, tasksDir),
    tasksDirLabel: (root, tasksDir) => tasksDirLabel(fs, root, tasksDir),
    scanTasks: (root, tasksDir) => scanTasks(fs, root, tasksDir),
    writeTask: (tasksDir, task, text) => writeTask(fs, tasksDir, task, text),
    createTask: (root, tasksDir, id, text) => createTask(fs, root, tasksDir, id, text),
    initProject: (root, options) => initProject(fs, root, options),
    relativePath: (root, target) => relativeDisplay(root, target),
    fileExists: (root, path) => fileExists(fs, root, path),
    sopExists: (root, sop) => sopExists(fs, root, sop),
    sopPathFor,
    hashProtected: root => hashProtected(fs, root),
    setProtectedHash,
    newTaskId,
    makeTaskText,
    formatDate,
    formatDateTime,
    setTurn,
    setSession,
    setNumber,
    setStage,
    appendReview,
    appendExecutionRecord,
  }
}
