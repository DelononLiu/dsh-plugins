import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boot, invoke, project, writeTask } from './helpers.mjs'

function servicesFor(dir, options = {}) {
  const calls = { create: [], rename: [], followup: [] }
  const taskSessionId = options.taskSessionId ?? 'session-task'
  const createdAgent = {
    followup(message) { calls.followup.push(message) },
  }
  const existingAgent = {
    followup(message) { calls.followup.push(message) },
  }
  const sessionController = {
    async create(request) {
      calls.create.push(request)
      if (options.createError !== undefined) throw new Error(options.createError)
      return { sessionId: taskSessionId }
    },
    async rename(request) { calls.rename.push(request) },
  }
  const agents = {
    get(id) {
      if (id === taskSessionId) return createdAgent
      if (id === 'session-existing') return existingAgent
      return undefined
    },
  }
  const workspaceRegistry = {
    list() {
      return options.workspace === false
        ? []
        : [{ id: 'ws-1', path: dir, sessionIds: ['session-current'] }]
    },
  }
  const sessionProjections = {
    stateOf(_session, key) { return key === 'agentPreset' ? 'remote-ssh' : undefined },
  }
  return { calls, sessionController, agents, workspaceRegistry, sessionProjections, createdAgent, existingAgent }
}

function currentAgent(dir) {
  return {
    session: { id: 'session-current', header: { cwd: dir, agentPreset: 'standard' } },
    followup() {},
  }
}

test('start creates a Task-owned session in the current workspace and starts it', async t => {
  const dir = await project(t)
  const id = 'task-20261129-session-start'
  await writeTask(dir, { id, title: 'Session task', turn: 'human', acceptance: ['accept one'] })
  const services = servicesFor(dir)
  const app = boot({ root: dir, dispatchMode: 'session' }, services)
  const result = await invoke(app.definitions[0], { agent: currentAgent(dir), rawInput: `start ${id}` })
  assert.equal(result.kind, 'success')
  assert.deepEqual(services.calls.create, [{ workspaceId: 'ws-1', agentPreset: 'remote-ssh' }])
  assert.deepEqual(services.calls.rename, [{ sessionId: 'session-task', title: '[task] Session task' }])
  assert.equal(services.calls.followup.length, 1)
  assert.equal(services.calls.followup[0].source.kind, 'plugin:dsh-ai-project')
  assert.match(services.calls.followup[0].content[0].text, /<task_dispatch/u)
  assert.match(services.calls.followup[0].content[0].text, /accept one/u)
  assert.match(result.text, /已在会话 “\[task\] Session task” 中启动/u)
  const text = await (await import('node:fs/promises')).readFile(
    (await import('node:path')).join(dir, 'tasks', `${id}.md`),
    'utf8',
  )
  assert.match(text, /^turn: agent$/mu)
  assert.match(text, /^session: session-task$/mu)
})

test('start reuses the Task session when it is still live', async t => {
  const dir = await project(t)
  const id = 'task-20261129-session-reuse'
  await writeTask(dir, {
    id,
    title: 'Reuse task',
    turn: 'human',
    session: 'session-existing',
    acceptance: ['accept one'],
  })
  const services = servicesFor(dir, { createError: 'must not create' })
  const app = boot({ root: dir, dispatchMode: 'session' }, services)
  const result = await invoke(app.definitions[0], { agent: currentAgent(dir), rawInput: `start ${id}` })
  assert.equal(result.kind, 'success')
  assert.equal(services.calls.create.length, 0)
  assert.equal(services.calls.rename.length, 0)
  assert.equal(services.calls.followup.length, 1)
  const text = await (await import('node:fs/promises')).readFile(
    (await import('node:path')).join(dir, 'tasks', `${id}.md`),
    'utf8',
  )
  assert.match(text, /^session: session-existing$/mu)
})

test('start keeps the turn and reports when session creation is unavailable', async t => {
  const dir = await project(t)
  const id = 'task-20261129-session-fail'
  await writeTask(dir, { id, title: 'Fail session', turn: 'human', acceptance: ['accept one'] })
  const app = boot({ root: dir, dispatchMode: 'session' }, {})
  const result = await invoke(app.definitions[0], { agent: currentAgent(dir), rawInput: `start ${id}` })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /⚠ 模型派发失败/u)
  const text = await (await import('node:fs/promises')).readFile(
    (await import('node:path')).join(dir, 'tasks', `${id}.md`),
    'utf8',
  )
  assert.match(text, /^turn: agent$/mu)
  assert.doesNotMatch(text, /^session:/mu)
})

test('start reports a missing workspace instead of creating an invisible session', async t => {
  const dir = await project(t)
  const id = 'task-20261129-session-no-workspace'
  await writeTask(dir, { id, title: 'No workspace', turn: 'human', acceptance: ['accept one'] })
  const services = servicesFor(dir, { workspace: false })
  const app = boot({ root: dir, dispatchMode: 'session' }, services)
  const result = await invoke(app.definitions[0], { agent: currentAgent(dir), rawInput: `start ${id}` })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /未关联 workspace/u)
  assert.equal(services.calls.create.length, 0)
})
