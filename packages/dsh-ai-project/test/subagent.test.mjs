import assert from 'node:assert/strict'
import { setImmediate as tickImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { boot, invoke, project, writeTask } from './helpers.mjs'

const tick = () => tickImmediate()

function harness(dir, options = {}) {
  const calls = { start: [], followup: [], dispose: 0 }
  let resolveResult
  const result = new Promise((resolve) => { resolveResult = resolve })
  const run = {
    id: 'session-child',
    localAgent: {},
    result,
    async dispose() { calls.dispose += 1 },
  }
  const subagents = {
    async start(provider, request) {
      calls.start.push({ provider, request })
      if (options.startError !== undefined) throw new Error(options.startError)
      return run
    },
  }
  const parent = {
    session: { id: 'session-parent', header: { cwd: dir } },
    followup(message) { calls.followup.push(message) },
  }
  const app = boot({
    root: dir,
    dispatchMode: 'subagent',
    subagentProvider: 'spawn',
  }, { subagents })
  return { app, calls, parent, run, resolveResult }
}

test('start runs a one-shot subagent and records its session', async t => {
  const dir = await project(t)
  const id = 'task-20261129-subagent'
  await writeTask(dir, { id, title: 'Subagent task', turn: 'human', acceptance: ['accept one'] })
  const h = harness(dir)
  const result = await invoke(h.app.definitions[0], { agent: h.parent, rawInput: `start ${id}` })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /已在子 Agent/u)
  assert.equal(h.calls.start.length, 1)
  assert.equal(h.calls.start[0].provider, 'spawn')
  assert.equal(h.calls.start[0].request.parent, h.parent)
  assert.match(h.calls.start[0].request.prompt[0].text, /<task_dispatch/u)
  assert.equal(h.calls.followup.length, 0)
  const text = await (await import('node:fs/promises')).readFile(
    (await import('node:path')).join(dir, 'tasks', `${id}.md`), 'utf8')
  assert.match(text, /^turn: agent$/mu)
  assert.match(text, /^session: session-child$/mu)
})

test('subagent completion posts a task_result back to the parent once', async t => {
  const dir = await project(t)
  const id = 'task-20261129-subagent-done'
  await writeTask(dir, { id, title: 'Subagent done', turn: 'human', acceptance: ['accept one'] })
  const h = harness(dir)
  await invoke(h.app.definitions[0], { agent: h.parent, rawInput: `start ${id}` })
  h.resolveResult({ output: [{ type: 'text', text: 'done work' }], stopReason: 'completed' })
  await tick()
  await tick()
  assert.equal(h.calls.dispose, 1)
  assert.equal(h.calls.followup.length, 1)
  const message = h.calls.followup[0]
  assert.equal(message.source.kind, 'plugin:dsh-ai-project')
  assert.match(message.content[0].text, new RegExp(`<task_result id="${id}"`, 'u'))
  assert.match(message.content[0].text, /stop="completed"/u)
  assert.match(message.content[0].text, /done work/u)
})

test('subagent failure still reaches the parent with a diagnostic', async t => {
  const dir = await project(t)
  const id = 'task-20261129-subagent-fail'
  await writeTask(dir, { id, title: 'Subagent fail', turn: 'human', acceptance: ['accept one'] })
  const h = harness(dir)
  await invoke(h.app.definitions[0], { agent: h.parent, rawInput: `start ${id}` })
  h.resolveResult({ output: [], stopReason: 'error', diagnostic: 'boom' })
  await tick()
  await tick()
  assert.equal(h.calls.followup.length, 1)
  assert.match(h.calls.followup[0].content[0].text, /未正常完成/u)
  assert.match(h.calls.followup[0].content[0].text, /boom/u)
})

test('missing subagents service leaves the Task claimed with a warning', async t => {
  const dir = await project(t)
  const id = 'task-20261129-subagent-missing'
  await writeTask(dir, { id, title: 'Subagent missing', turn: 'human', acceptance: ['accept one'] })
  const app = boot({ root: dir, dispatchMode: 'subagent' }, {})
  const parent = { session: { id: 'session-parent', header: { cwd: dir } }, followup() {} }
  const result = await invoke(app.definitions[0], { agent: parent, rawInput: `start ${id}` })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /⚠ 模型派发失败/u)
  assert.match(result.text, /subagents 服务不可用/u)
  const text = await (await import('node:fs/promises')).readFile(
    (await import('node:path')).join(dir, 'tasks', `${id}.md`), 'utf8')
  assert.match(text, /^turn: agent$/mu)
})

test('start prefers a continuable worker and return resumes it', async t => {
  const { readFile, writeFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const dir = await project(t)
  const id = 'task-20261214-continuable'
  await writeTask(dir, { id, title: 'Continuable', turn: 'human', acceptance: ['one'] })
  const calls = { startContinuable: [], sendMessage: [] }
  const subagents = {
    async startContinuable(request) {
      calls.startContinuable.push(request)
      return { childId: 'session-child', messageId: 'm1' }
    },
    async sendMessage(...args) { calls.sendMessage.push(args) },
  }
  const parent = { session: { id: 'session-parent', header: { cwd: dir } }, followup() {} }
  const app = boot({ root: dir, dispatchMode: 'subagent' }, { subagents })
  const started = await invoke(app.definitions[0], { agent: parent, rawInput: `start ${id}` })
  assert.equal(started.kind, 'success')
  assert.equal(calls.startContinuable.length, 1)
  assert.equal(calls.startContinuable[0].provider, 'spawn')
  const path = join(dir, 'tasks', `${id}.md`)
  assert.match(await readFile(path, 'utf8'), /^session: session-child$/mu)
  await writeFile(path, (await readFile(path, 'utf8')).replace('stage: executing', 'stage: br-review'))
  const returned = await invoke(app.definitions[0], { agent: parent, rawInput: `return ${id} 缺少异常路径` })
  assert.equal(returned.kind, 'success')
  assert.equal(calls.sendMessage.length, 1)
  assert.equal(calls.sendMessage[0][1], 'session-child')
  assert.match(calls.sendMessage[0][2][0].text, /缺少异常路径/u)
})
