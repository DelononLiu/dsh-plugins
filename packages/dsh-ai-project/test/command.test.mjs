import assert from 'node:assert/strict'
import { access, mkdir, readFile, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { resolveRoot, scanTasks, writeTask as rewriteTask, MAX_TASK_BYTES } from '../src/project.js'
import { normalizeConfig, runTaskCommand } from '../src/verbs.js'
import { boot, invoke, project, run, writeTask } from './helpers.mjs'
import { createLocalFs } from './local-fs.mjs'

async function taskFile(dir, id, tasksDir = 'tasks') {
  return readFile(join(dir, tasksDir, `${id}.md`), 'utf8')
}

test('apply registers /task, /task_list, and /task_show and disposes them', () => {
  const app = boot({})
  assert.deepEqual(app.definitions.map(definition => definition.name), ['task', 'task_list', 'task_show'])
  const definition = app.definitions[0]
  assert.match(definition.description, /Task queue/u)
  assert.match(definition.input.hint, /new <标题>/u)
  assert.match(app.definitions[1].description, /List Tasks/u)
  assert.equal(app.definitions[1].input.hint, '[human|agent|closed|all]')
  assert.match(app.definitions[2].description, /Show one Task/u)
  assert.equal(app.definitions[2].input.hint, '<id>')
  app.dispose()
  assert.equal(app.definitions.length, 0)
})

test('/task_list and /task_show mirror the /task verbs without dispatching', async t => {
  const dir = await project(t)
  const human = 'task-20261129-direct-list'
  const closed = 'task-20261129-direct-closed'
  await writeTask(dir, { id: human, title: 'Direct list', turn: 'human', acceptance: ['one'] })
  await writeTask(dir, { id: closed, title: 'Direct closed', turn: 'closed' })
  const app = boot({ root: dir })
  const list = app.definitions.find(definition => definition.name === 'task_list')
  const show = app.definitions.find(definition => definition.name === 'task_show')

  const filtered = await invoke(list, { cwd: dir, rawInput: 'human' })
  assert.equal(filtered.kind, 'success')
  assert.match(filtered.text, /human 共 1 个/u)
  assert.doesNotMatch(filtered.text, /Direct closed/u)

  const shown = await invoke(show, { cwd: dir, rawInput: human })
  assert.equal(shown.kind, 'success')
  assert.match(shown.text, /Direct list/u)
  assert.match(shown.text, /1\. one/u)

  const missing = await invoke(show, { cwd: dir, rawInput: '' })
  assert.equal(missing.kind, 'error')
  assert.match(missing.text, /需要 id/u)
})

test('normalizeConfig clamps limit and fills defaults', () => {
  assert.deepEqual(normalizeConfig(undefined), {
    root: '', tasksDir: 'tasks', nextLimit: 3, dispatchMode: 'subagent', subagentProvider: 'spawn',
  })
  assert.deepEqual(normalizeConfig({ root: '  ', tasksDir: '  ', nextLimit: 0 }), {
    root: '', tasksDir: 'tasks', nextLimit: 3, dispatchMode: 'subagent', subagentProvider: 'spawn',
  })
  assert.equal(normalizeConfig({ nextLimit: 99 }).nextLimit, 10)
  assert.equal(normalizeConfig({ nextLimit: '5' }).nextLimit, 5)
  assert.equal(normalizeConfig({ nextLimit: 'abc' }).nextLimit, 3)
    assert.equal(normalizeConfig({ dispatchMode: 'current' }).dispatchMode, 'current')
  assert.equal(normalizeConfig({ dispatchMode: 'SESSION' }).dispatchMode, 'session')
  assert.equal(normalizeConfig({ dispatchMode: 'subagent', subagentProvider: 'fork' }).subagentProvider, 'fork')
})

test('no session cwd and no configured root is an error, not process.cwd()', async () => {
  const result = await runTaskCommand({ rawInput: '', config: { root: '' }, fs: createLocalFs() })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /无法确定项目根/u)
})

test('missing root and non-directory root are reported', async t => {
  const dir = await project(t)
  const missing = await runTaskCommand({ rawInput: '', cwd: dir, config: { root: join(dir, 'nope') }, fs: createLocalFs() })
  assert.match(missing.text, /项目根不存在/u)
  await writeFile(join(dir, 'file'), 'x')
  const notDir = await runTaskCommand({ rawInput: '', cwd: dir, config: { root: join(dir, 'file') }, fs: createLocalFs() })
  assert.match(notDir.text, /项目根不是目录/u)
})

test('bare /task guides to init; init creates the four items; rerun only reports them', async t => {
  const dir = await project(t)
  const before = await run(dir, '')
  assert.equal(before.kind, 'success')
  assert.match(before.text, /没有 tasks\/。先跑 \/task init/u)

  const created = await run(dir, 'init 演示')
  assert.equal(created.kind, 'success')
  assert.match(created.text, /已创建：AGENTS.md \/ tasks\/ \/ src\/ \/ tests\//u)

  const agents = await readFile(join(dir, 'AGENTS.md'), 'utf8')
  assert.match(agents, /^# AGENTS\.md · 演示$/mu)
  assert.equal((agents.match(/^## /gmu) ?? []).length, 4)
  assert.match(agents, /只把 frontmatter 的 `turn` 从 `agent` 改回 `human`/u)

  const again = await run(dir, 'init 演示')
  assert.match(again.text, /已存在：AGENTS\.md \/ tasks\/ \/ src\/ \/ tests\//u)
})

test('init never overwrites an existing AGENTS.md and refuses a file where a directory belongs', async t => {
  const dir = await project(t)
  await writeFile(join(dir, 'AGENTS.md'), 'hand written\n')
  await run(dir, 'init')
  assert.equal(await readFile(join(dir, 'AGENTS.md'), 'utf8'), 'hand written\n')

  const other = await project(t)
  await writeFile(join(other, 'src'), 'not a directory\n')
  const result = await run(other, 'init')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /存在同名文件/u)
})

test('new creates a Task shell; show/overview/next render it', async t => {
  const dir = await project(t)
  await run(dir, 'init')

  const created = await run(dir, 'new Add Login API')
  assert.equal(created.kind, 'success')
  assert.match(created.text, /已创建 tasks\/T0001-add-login-api\.md/u)
  const text = await taskFile(dir, 'T0001-add-login-api')
  assert.match(text, /^id: T0001-add-login-api$/mu)
  assert.match(text, /^title: Add Login API$/mu)
  assert.match(text, /^turn: human$/mu)

  const shown = await run(dir, 'show add-login-api')
  assert.equal(shown.kind, 'success')
  assert.match(shown.text, /turn: human/u)
  assert.match(shown.text, /验收 0 条 · 产出 0 项 · 执行记录 0 条/u)

  const overview = await run(dir, '')
  assert.match(overview.text, /^待你 1 · 执行中 0 · 已关闭 0$/mu)
  assert.match(overview.text, /▸ T0001-add-login-api\s+human\s+待写验收/u)

  const next = await run(dir, 'next')
  assert.match(next.text, /待写验收 —— 补完「验收契约」再 \/task start/u)
})

test('new rejects a blank title, accepts a pasted path later, and dedupes ids', async t => {
  const dir = await project(t)
  await run(dir, 'init')
  const blank = await run(dir, 'new   ')
  assert.equal(blank.kind, 'error')
  assert.match(blank.text, /\/task new 需要标题/u)

  await run(dir, 'new Add Login API')
  const second = await run(dir, 'new Add Login API')
  assert.match(second.text, /T0002-add-login-api\.md/u)

  const byPath = await run(dir, 'show tasks/T0001-add-login-api.md')
  assert.equal(byPath.kind, 'success')
})

test('new before init creates only tasks/, not the AGENTS.md skeleton', async t => {
  const dir = await project(t)
  const result = await run(dir, 'new 增加登录接口')
  assert.equal(result.kind, 'success')
  await access(join(dir, 'tasks'))
  await assert.rejects(access(join(dir, 'AGENTS.md')))
  await assert.rejects(access(join(dir, 'src')))
})

test('start requires a contract, then moves human to agent exactly once', async t => {
  const dir = await project(t)
  await run(dir, 'init')
  await run(dir, 'new Add Login API')
  const id = 'T0001-add-login-api'

  const noContract = await run(dir, `start ${id}`)
  assert.equal(noContract.kind, 'error')
  assert.match(noContract.text, /验收契约为空/u)

  const text = await taskFile(dir, id)
  await writeFile(join(dir, 'tasks', `${id}.md`), text.replace(
    '（待补：每条一个可机械判定的验收；补完再 /task start）',
    '1. POST /api/login 返回 200\n2. 错误密码返回 401',
  ).replace('verify: []', 'verify: ["A1: node --test tests/auth.test.mjs"]'))

  const submitted = await run(dir, `submit ${id}`)
  assert.equal(submitted.kind, 'success')
  const approved = await run(dir, `approve ${id}`)
  assert.equal(approved.kind, 'success')
  const started = await run(dir, `start ${id}`)
  assert.equal(started.kind, 'success')
  assert.match(started.text, /turn: human → agent/u)
  assert.match(await taskFile(dir, id), /^turn: agent$/mu)

  const twice = await run(dir, `start ${id}`)
  assert.equal(twice.kind, 'error')
  assert.match(twice.text, /只接受 human → agent；当前 turn: agent/u)
})

test('full define → start → hand back → reject → accept cycle', async t => {
  const dir = await project(t)
  await run(dir, 'init')
  await run(dir, 'new Add Login API')
  const id = 'T0001-add-login-api'
  const file = join(dir, 'tasks', `${id}.md`)

  const text = (await readFile(file, 'utf8')).replace(
    '（待补：每条一个可机械判定的验收；补完再 /task start）',
    '1. POST /api/login 返回 200\n2. 错误密码返回 401',
  ).replace('verify: []', 'verify: ["A1: node --test tests/auth.test.mjs"]')
  await writeFile(file, text)
  assert.equal((await run(dir, `submit ${id}`)).kind, 'success')
  assert.equal((await run(dir, `approve ${id}`)).kind, 'success')
  await run(dir, `start ${id}`)

  const handedBack = (await readFile(file, 'utf8'))
    .replace('turn: agent', 'turn: human')
    .replace('stage: executing', 'stage: br-review')
    .replace('<!-- Agent', '- 2026-11-29 11:00 完成登录接口\n\n<!-- Agent')
  await writeFile(file, handedBack)

  const overview = await run(dir, '')
  assert.match(overview.text, /待判定/u)
  const shown = await run(dir, `show ${id}`)
  assert.match(shown.text, /执行记录 1 条/u)

  const noReason = await run(dir, `reject ${id}`)
  assert.equal(noReason.kind, 'error')
  assert.match(noReason.text, /需要原因/u)

  const rejected = await run(dir, `reject ${id} 密码错误分支没有测试`)
  assert.equal(rejected.kind, 'success')
  assert.match(rejected.text, /已追加评审意见/u)
  const afterReject = await readFile(file, 'utf8')
  assert.match(afterReject, /^turn: agent$/mu)
  assert.match(afterReject, /## 评审意见（2026-11-29 10:30）\n\n- 密码错误分支没有测试/u)
  assert.match(afterReject, /1\. POST \/api\/login 返回 200/u)

  const acceptWhileAgent = await run(dir, `accept ${id}`)
  assert.equal(acceptWhileAgent.kind, 'error')

  await writeFile(file, (await readFile(file, 'utf8'))
    .replace('turn: agent', 'turn: human')
    .replace('stage: executing', 'stage: br-review'))
  const accepted = await run(dir, `accept ${id}`)
  assert.equal(accepted.kind, 'success')
  assert.match(await taskFile(dir, id), /^turn: closed$/mu)

  const closed = await run(dir, '')
  assert.match(closed.text, /^待你 0 · 执行中 0 · 已关闭 1$/mu)
  const reopen = await run(dir, `start ${id}`)
  assert.match(reopen.text, /closed 是终态/u)
})

test('start refuses a Task that already carries execution records', async t => {
  const dir = await project(t)
  const id = 'task-20261129-returned'
  await writeTask(dir, { id, title: 'returned', turn: 'human', acceptance: ['done'], records: ['agent worked'] })
  const result = await run(dir, `start ${id}`)
  assert.equal(result.kind, 'error')
  assert.match(result.text, /已有执行记录/u)
  assert.match(result.text, /\/task accept/u)
})

test('start refuses a Task without a declared frontmatter id', async t => {
  const dir = await project(t)
  await writeTask(dir, { title: 'no id', turn: 'human', acceptance: ['x'] }, { file: 'task-20261129-noid.md' })
  const result = await run(dir, 'start task-20261129-noid')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /缺少 frontmatter id/u)
})

test('reject collapses a multi-line reason into one review bullet', async t => {
  const dir = await project(t)
  const id = 'task-20261129-review'
  await writeTask(dir, { id, title: 'review', turn: 'human', acceptance: ['x'] })
  const result = await run(dir, `reject ${id} 第一行\n第二行`)
  assert.equal(result.kind, 'success')
  const text = await taskFile(dir, id)
  assert.match(text, /- 第一行 第二行/u)
})

test('show reports missing ids with recent candidates and refuses ambiguous prefixes', async t => {
  const dir = await project(t)
  await writeTask(dir, { id: 'task-20261129-alpha-one', title: 'one', turn: 'human', acceptance: ['x'] })
  await writeTask(dir, { id: 'task-20261129-alpha-two', title: 'two', turn: 'human', acceptance: ['x'] })

  const missing = await run(dir, 'show nope')
  assert.equal(missing.kind, 'error')
  assert.match(missing.text, /没有匹配 "nope" 的 Task；最近：/u)

  const ambiguous = await run(dir, 'show alpha')
  assert.equal(ambiguous.kind, 'error')
  assert.match(ambiguous.text, /id 不唯一/u)
  assert.match(ambiguous.text, /alpha-one/u)
  assert.match(ambiguous.text, /alpha-two/u)

  const exact = await run(dir, 'show alpha-one')
  assert.equal(exact.kind, 'success')
})

test('duplicate declared ids warn in the overview and refuse id actions', async t => {
  const dir = await project(t)
  await writeTask(dir, { id: 'task-20261129-dup', title: 'one', turn: 'human', acceptance: ['x'] }, { file: 'a.md' })
  await writeTask(dir, { id: 'task-20261129-dup', title: 'two', turn: 'human', acceptance: ['x'] }, { file: 'b.md' })

  const overview = await run(dir, '')
  assert.match(overview.text, /id 重复/u)
  const shown = await run(dir, 'show task-20261129-dup')
  assert.equal(shown.kind, 'error')
  assert.match(shown.text, /id 不唯一/u)
  assert.match(shown.text, /a\.md/u)
  assert.match(shown.text, /b\.md/u)
})

test('stale Task writes are refused after an external edit', async t => {
  const dir = await project(t)
  const id = 'task-20261129-stale'
  await writeTask(dir, { id, title: 'stale', turn: 'human', acceptance: ['x'] })
  const fs = createLocalFs()
  const root = await resolveRoot(fs, { configRoot: dir })
  const scan = await scanTasks(fs, root, 'tasks')
  const task = scan.tasks[0]
  const future = new Date(Date.now() + 5000)
  await utimes(task.target.displayPath, future, future)
  await assert.rejects(
    rewriteTask(fs, scan.tasksDir, task, '# changed\n'),
    error => error.code === 'stale',
  )
})

test('path escapes through tasksDir are refused', async t => {
  const dir = await project(t)
  const escape = await run(dir, '', { config: { tasksDir: '../outside' } })
  assert.equal(escape.kind, 'error')
  assert.match(escape.text, /逃逸项目根/u)

  const absolute = await run(dir, '', { config: { tasksDir: '/tmp' } })
  assert.equal(absolute.kind, 'error')
  assert.match(absolute.text, /逃逸项目根/u)

  const rootItself = await run(dir, '', { config: { tasksDir: '.' } })
  assert.equal(rootItself.kind, 'error')
  assert.match(rootItself.text, /逃逸项目根/u)
})

test('symlinked Task files that escape the root are skipped', async t => {
  const dir = await project(t)
  const tasks = join(dir, 'tasks')
  await mkdir(tasks)
  const outsideDir = await project(t)
  const outside = join(outsideDir, 'outside.md')
  await writeFile(outside, '---\nid: x\nturn: human\n---\n')
  await symlink(outside, join(tasks, 'link.md'))
  const fs = createLocalFs()
  const root = await resolveRoot(fs, { configRoot: dir })
  const scan = await scanTasks(fs, root, 'tasks')
  assert.equal(scan.tasks.length, 0)
  assert.equal(scan.skipped, 1)
})

test('a symlinked tasks directory cannot escape the project root', async t => {
  const dir = await project(t)
  const outside = await project(t)
  await mkdir(join(outside, 'tasks'), { recursive: true })
  await symlink(join(outside, 'tasks'), join(dir, 'tasks'))
  const result = await run(dir, '')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /逃逸项目根|Task 目录不能是符号链接/u)
})

test('binary and oversized files are skipped and counted', async t => {
  const dir = await project(t)
  const tasks = join(dir, 'tasks')
  await mkdir(tasks)
  await writeFile(join(tasks, 'binary.md'), Buffer.from([0x69, 0x00, 0x66]))
  await writeFile(join(tasks, 'large.md'), Buffer.alloc(MAX_TASK_BYTES + 1, 0x61))
  const fs = createLocalFs()
  const root = await resolveRoot(fs, { configRoot: dir })
  const scan = await scanTasks(fs, root, 'tasks')
  assert.equal(scan.tasks.length, 0)
  assert.equal(scan.skipped, 2)
  const overview = await run(dir, '')
  assert.match(overview.text, /跳过 2 个无法解析的文件/u)
})

test('a custom tasksDir is used by init, new, show, and results', async t => {
  const dir = await project(t)
  const config = { tasksDir: 'work/tasks' }
  const init = await run(dir, 'init', { config })
  assert.match(init.text, /work\/tasks\//u)
  const created = await run(dir, 'new Add API', { config })
  assert.match(created.text, /已创建 work\/tasks\/T0001-add-api\.md/u)
  const shown = await run(dir, 'show add-api', { config })
  assert.match(shown.text, /turn: human/u)
})

test('next explains when only agent or closed Tasks remain', async t => {
  const dir = await project(t)
  await writeTask(dir, { id: 'task-20261129-working', title: 'working', turn: 'agent', acceptance: ['x'] })
  const agentOnly = await run(dir, 'next')
  assert.match(agentOnly.text, /没有待你处理的 Task；执行中 1 个/u)
  const withArgs = await run(dir, 'next extra')
  assert.equal(withArgs.kind, 'error')

  const other = await project(t)
  await writeTask(other, { id: 'task-20261129-done', title: 'done', turn: 'closed' })
  const closedOnly = await run(other, 'next')
  assert.match(closedOnly.text, /全部 1 个已关闭/u)
})

test('unknown verbs, missing ids, and extra arguments are errors with usage', async t => {
  const dir = await project(t)
  await run(dir, 'init')
  const unknown = await run(dir, 'frobnicate')
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.text, /未知动词 "frobnicate"/u)
  assert.match(unknown.text, /用法：\/task/u)

  const missingId = await run(dir, 'show')
  assert.match(missingId.text, /\/task show 需要 id/u)
  const extra = await run(dir, 'show one two')
  assert.match(extra.text, /\/task show 只接受一个 id/u)
})

test('legacy status is mapped read-only and surfaced as a warning', async t => {
  const dir = await project(t)
  await writeTask(dir, { id: 'task-20261129-legacy', title: 'legacy', status: 'running', acceptance: ['x'] })
  const shown = await run(dir, 'show task-20261129-legacy')
  assert.equal(shown.kind, 'success')
  assert.match(shown.text, /turn: agent/u)
  assert.match(shown.text, /缺少 turn，按 status: running 映射为 agent/u)
  assert.doesNotMatch(await taskFile(dir, 'task-20261129-legacy'), /^turn:/mu)
})

test('the command handler resolves the session cwd when config root is empty', async t => {
  const dir = await project(t)
  const app = boot({ root: '' })
  const result = await invoke(app.definitions[0], { cwd: dir, rawInput: ' init ' })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /已创建/u)
  await access(join(dir, 'AGENTS.md'))
})

test('the handler turns unexpected throws into one error result', async t => {
  const dir = await project(t)
  const app = boot({ root: dir })
  const agent = { get session() { throw new Error('boom') } }
  const result = await invoke(app.definitions[0], { agent, rawInput: '' })
  assert.equal(result.kind, 'error')
  assert.match(result.text, /插件内部错误：boom/u)
})

test('every result stays within the eight-line budget', async t => {
  const dir = await project(t)
  await run(dir, 'init')
  for (let index = 0; index < 8; index += 1) {
    await writeTask(dir, {
      id: `task-20261129-t${index}`,
      title: `Task ${index}`,
      turn: 'human',
      acceptance: ['x'],
      records: ['done'],
    })
  }
  const result = await run(dir, '')
  assert.ok(result.text.split('\n').length <= 8, result.text)
})

test('a symlinked directory ancestor cannot redirect task writes outside the root', async t => {
  const dir = await project(t)
  const outsideDir = await project(t)
  await symlink(outsideDir, join(dir, 'work'))

  const init = await run(dir, 'init', { config: { tasksDir: 'work/tasks' } })
  assert.equal(init.kind, 'error')
  assert.match(init.text, /逃逸项目根/u)
  await assert.rejects(access(join(outsideDir, 'tasks')))

  const created = await run(dir, 'new Add API', { config: { tasksDir: 'work/tasks' } })
  assert.equal(created.kind, 'error')
  assert.match(created.text, /逃逸项目根/u)
  await assert.rejects(access(join(outsideDir, 'tasks')))
})

test('list shows all Tasks grouped by turn with counts, titles, and filters', async t => {
  const dir = await project(t)
  await writeTask(dir, { id: 'task-20261129-human-a', title: 'Human A', turn: 'human', acceptance: ['x'], records: ['done'] })
  await writeTask(dir, { id: 'task-20261129-human-b', title: 'Human B', turn: 'human' })
  await writeTask(dir, { id: 'task-20261129-agent-a', title: 'Agent A', turn: 'agent', acceptance: ['x'] })
  await writeTask(dir, { id: 'task-20261129-closed-a', title: 'Closed A', turn: 'closed' })

  const all = await run(dir, 'list')
  assert.equal(all.kind, 'success')
  const lines = all.text.split('\n')
  assert.equal(lines[0], '共 4 个 · 待你 2 · 执行中 1 · 已关闭 1')
  const rows = lines.filter(line => line.startsWith('▸'))
  assert.deepEqual(rows.map(row => row.match(/^▸ (\S+)\s+(\w+)\s+/u).slice(1)), [
    ['task-20261129-human-a', 'human'],
    ['task-20261129-human-b', 'human'],
    ['task-20261129-agent-a', 'agent'],
    ['task-20261129-closed-a', 'closed'],
  ])
  assert.match(all.text, /待判定\s+Human A/u)
  assert.match(all.text, /待写验收\s+Human B/u)
  assert.match(all.text, /已派发\s+Agent A/u)
  assert.match(all.text, /已关闭\s+Closed A/u)

  const human = await run(dir, 'list human')
  assert.equal(human.text.split('\n')[0], 'human 共 2 个')
  assert.match(human.text, /task-20261129-human-a/u)
  assert.doesNotMatch(human.text, /task-20261129-agent-a|task-20261129-closed-a/u)

  const closed = await run(dir, 'list closed')
  assert.equal(closed.text.split('\n')[0], 'closed 共 1 个')
  assert.match(closed.text, /task-20261129-closed-a/u)

  const allAgain = await run(dir, 'list all')
  assert.equal(allAgain.text.split('\n')[0], lines[0])

  const noAgent = await run(dir, 'list agent')
  assert.equal(noAgent.text.split('\n')[0], 'agent 共 1 个')
})

test('list validates its single optional filter and empty projects', async t => {
  const dir = await project(t)
  await writeTask(dir, { id: 'task-20261129-one', title: 'One', turn: 'human' })

  const unknown = await run(dir, 'list doing')
  assert.equal(unknown.kind, 'error')
  assert.match(unknown.text, /未知过滤值 "doing"/u)

  const extra = await run(dir, 'list human extra')
  assert.equal(extra.kind, 'error')
  assert.match(extra.text, /只接受一个过滤值/u)

  const empty = await project(t)
  await mkdir(join(empty, 'tasks'))
  const none = await run(empty, 'list')
  assert.equal(none.kind, 'success')
  assert.match(none.text, /还没有 Task/u)

  const missing = await project(t)
  const missingDir = await run(missing, 'list')
  assert.match(missingDir.text, /没有 tasks\/。先跑 \/task init/u)
})

test('list caps at eight lines and reports the remainder', async t => {
  const dir = await project(t)
  for (let index = 0; index < 10; index += 1) {
    await writeTask(dir, {
      id: `task-20261129-${String(index).padStart(2, '0')}`,
      title: `Task ${index}`,
      turn: 'human',
    })
  }
  const result = await run(dir, 'list')
  assert.equal(result.kind, 'success')
  const lines = result.text.split('\n')
  assert.equal(lines.length, 8)
  assert.match(lines.at(-1), /^… 还有 \d+ 条$/u)
})

test('start dispatches the Task contract to the model when configured', async t => {
  const dir = await project(t)
  const id = 'task-20261129-dispatch'
  await writeTask(dir, { id, title: 'Dispatch me', turn: 'human', acceptance: ['one', 'two'] })
  let dispatched
  const result = await run(dir, `start ${id}`, {
    config: { dispatchMode: 'current' },
    dispatch: task => { dispatched = task },
  })
  assert.equal(result.kind, 'success')
  assert.equal(dispatched.id, id)
  assert.deepEqual(dispatched.acceptance, ['one', 'two'])
  assert.equal(dispatched.relPath, `tasks/${id}.md`)
  assert.match(result.text, /已把任务作为消息派发给 agent/u)
  assert.match(await taskFile(dir, id), /^turn: agent$/mu)
})

test('start keeps the turn when dispatch fails and reports the failure', async t => {
  const dir = await project(t)
  const id = 'task-20261129-dispatch-fail'
  await writeTask(dir, { id, title: 'Fail dispatch', turn: 'human', acceptance: ['one'] })
  const result = await run(dir, `start ${id}`, {
    config: { dispatchMode: 'current' },
    dispatch: () => { throw new Error('no agent') },
  })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /⚠ 模型派发失败：no agent/u)
  assert.match(result.text, /让 agent 读 tasks\/task-20261129-dispatch-fail\.md/u)
  assert.match(await taskFile(dir, id), /^turn: agent$/mu)
})

test('the command handler sends a plugin-sourced message and wakes the agent', async t => {
  const dir = await project(t)
  const id = 'task-20261129-handler-dispatch'
  await writeTask(dir, { id, title: 'Handler dispatch', turn: 'human', acceptance: ['accept one'] })
  const app = boot({ root: dir, dispatchMode: 'current' })
  let message
  const agent = {
    session: { header: { cwd: dir } },
    followup(input) { message = input },
  }
  const result = await invoke(app.definitions[0], { agent, rawInput: `start ${id}` })
  assert.equal(result.kind, 'success')
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, 'plugin:dsh-ai-project')
  assert.equal('plugin' in message.source, false)
  assert.equal(typeof message.id, 'string')
  assert.match(message.content[0].text, new RegExp(`<task_dispatch id="${id}">`, 'u'))
  assert.match(message.content[0].text, /验收契约：/u)
  assert.match(message.content[0].text, /accept one/u)
  assert.match(message.content[0].text, /turn 从 agent 改回 human/u)
  assert.match(await taskFile(dir, id), /^turn: agent$/mu)
})

test('dispatchMode off keeps start local-only and does not call followup', async t => {
  const dir = await project(t)
  const id = 'task-20261129-no-dispatch'
  await writeTask(dir, { id, title: 'No dispatch', turn: 'human', acceptance: ['one'] })
  const app = boot({ root: dir, dispatchMode: 'off' })
  let called = false
  const agent = {
    session: { header: { cwd: dir } },
    followup() { called = true },
  }
  const result = await invoke(app.definitions[0], { agent, rawInput: `start ${id}` })
  assert.equal(result.kind, 'success')
  assert.equal(called, false)
  assert.match(result.text, /让 agent 读/u)
})
