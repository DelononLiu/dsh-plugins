/** Model-facing `handoff` tool: resolve a task, queue a message to its session. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyAction, emptyState, writeState } from '../src/store.js'
import { createHandoffTool, resolveHandoffTarget } from '../src/handoff.js'
import { apply, inject } from '../index.js'

function fixture() {
  let state = applyAction(emptyState(), { action: 'createProject', name: 'AI原生代码工程' })
  const projectId = state.projects[0].id
  state = applyAction(state, { action: 'createTask', projectId, title: '项目区设计' })
  let sourceTask = state.tasks.find((task) => task.title === '项目区设计')
  state = applyAction(state, { action: 'linkSession', taskId: sourceTask.id, sessionId: 'session-source' })
  state = applyAction(state, { action: 'createTask', projectId, title: '工作台设计' })
  const targetTask = state.tasks.find((task) => task.title === '工作台设计')
  state = applyAction(state, { action: 'linkSession', taskId: targetTask.id, sessionId: 'session-target' })
  sourceTask = state.tasks.find((task) => task.title === '项目区设计')
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ai-desk-handoff-'))
  const stateFile = join(dir, 'state.json')
  writeState(stateFile, state)
  return { dir, stateFile, state, sourceTask, targetTask }
}

test('resolveHandoffTarget accepts #title, exact id, and 项目 / 任务; rejects ambiguous titles', () => {
  const tasks = [
    { id: 't1', title: '工作台', projectId: 'p1' },
    { id: 't2', title: '工作台设计', projectId: 'p1' },
  ]
  const projects = [{ id: 'p1', name: 'AI原生代码工程' }]
  assert.equal(resolveHandoffTarget('#工作台设计', tasks, projects).task.id, 't2')
  assert.equal(resolveHandoffTarget('t1', tasks, projects).task.id, 't1')
  assert.equal(resolveHandoffTarget('AI原生代码工程 / 工作台', tasks, projects).task.id, 't1')
  assert.match(resolveHandoffTarget('不存在', tasks, projects).error, /找不到任务/)

  const duplicates = [
    { id: 'a', title: '设计', projectId: 'p1' },
    { id: 'b', title: '设计', projectId: 'p2' },
  ]
  const collision = resolveHandoffTarget('设计', duplicates, [{ id: 'p1', name: '项目甲' }, { id: 'p2', name: '项目乙' }])
  assert.match(collision.error, /同名任务/)
  assert.match(collision.error, /项目甲 \/ 设计/)
  assert.match(collision.error, /项目乙 \/ 设计/)
  assert.equal(resolveHandoffTarget('项目乙 / 设计', duplicates, [{ id: 'p1', name: '项目甲' }, { id: 'p2', name: '项目乙' }]).task.id, 'b')
})

test('handoff tool queues a source-tagged prompt and returns a human-readable result', async () => {
  const f = fixture()
  try {
    const calls = []
    const tool = createHandoffTool({
      stateFile: f.stateFile,
      sessionController: { prompt: async (...args) => { calls.push(args); return { accepted: true } } },
    })
    assert.equal(tool.name, 'handoff')
    assert.ok(tool.description.includes('分派'))
    assert.deepEqual(tool.parameters.required, ['task', 'content'])
    const signal = new AbortController().signal
    const result = await tool.execute(
      { task: '#工作台设计', content: '请优化项目区的UI信息显示' },
      { agent: { id: 'session-source' }, signal },
    )
    assert.match(result.text, /已分派给任务「工作台设计」/)
    assert.equal(calls.length, 1)
    const [request, passedSignal] = calls[0]
    assert.equal(request.sessionId, 'session-target')
    assert.equal(request.mode, 'queue')
    assert.equal(typeof request.requestId, 'string')
    assert.ok(request.requestId.length > 0)
    const payload = [
      '【任务交接】',
      'from: 项目区设计',
      'to: 工作台设计',
      '内容:',
      '请优化项目区的UI信息显示',
    ].join('\n')
    assert.deepEqual(request.content, [{ type: 'text', text: payload }])
    assert.ok(result.text.endsWith(payload), 'tool result should carry the same from/to/content payload')
    assert.equal(passedSignal, signal)
  } finally {
    rmSync(f.dir, { recursive: true, force: true })
  }
})

test('the target task can call the same handoff tool to reply back to the source task', async () => {
  const f = fixture()
  try {
    const calls = []
    const tool = createHandoffTool({
      stateFile: f.stateFile,
      sessionController: { prompt: async (...args) => { calls.push(args); return { accepted: true } } },
    })
    const result = await tool.execute(
      { task: '项目区设计', content: '这是几个版本：…' },
      { agent: { id: 'session-target' }, signal: new AbortController().signal },
    )
    assert.match(result.text, /已分派给任务「项目区设计」/)
    assert.equal(calls[0][0].sessionId, 'session-source')
    assert.deepEqual(calls[0][0].content, [{
      type: 'text',
      text: '【任务交接】\nfrom: 工作台设计\nto: 项目区设计\n内容:\n这是几个版本：…',
    }])
  } finally {
    rmSync(f.dir, { recursive: true, force: true })
  }
})

test('handoff tool rejects the current task, unbound targets, and prompt failures', async () => {
  const f = fixture()
  try {
    let prompt = async () => { throw new Error('should not be called') }
    const tool = createHandoffTool({ stateFile: f.stateFile, sessionController: { prompt: (...args) => prompt(...args) } })
    const exec = { agent: { id: 'session-source' }, signal: new AbortController().signal }
    await assert.rejects(() => tool.execute({ task: '项目区设计', content: '做事' }, exec), /不能把工作分派给当前会话所属的任务/)

    const withoutBinding = applyAction(f.state, { action: 'unlinkSession', taskId: f.targetTask.id, sessionId: 'session-target' })
    writeState(f.stateFile, withoutBinding)
    await assert.rejects(() => tool.execute({ task: '工作台设计', content: '做事' }, exec), /还没有绑定会话/)

    writeState(f.stateFile, f.state)
    prompt = async () => { throw new Error('目标会话不可用') }
    await assert.rejects(() => tool.execute({ task: '工作台设计', content: '做事' }, exec), /分派失败：目标会话不可用/)
    await assert.rejects(() => tool.execute({ task: '工作台设计', content: '   ' }, exec), /content 不能为空/)
  } finally {
    rmSync(f.dir, { recursive: true, force: true })
  }
})

test('host apply registers the handoff model tool and no longer registers the slash command', () => {
  const tools = []
  const commands = []
  const fake = {
    effect(fn) { const dispose = fn(); assert.equal(typeof dispose, 'function'); return dispose },
    webServer: { register() { return () => {} } },
    tools: { register(tool) { tools.push(tool); return () => {} } },
    commands: { register(definition) { commands.push(definition); return () => {} } },
    sessionController: { prompt: async () => ({ accepted: true }) },
  }
  apply(fake)
  assert.equal(tools.length, 1)
  assert.equal(tools[0].name, 'handoff')
  assert.equal(commands.length, 0)
  assert.deepEqual(inject, ['webServer', 'tools', 'sessionController'])
})
