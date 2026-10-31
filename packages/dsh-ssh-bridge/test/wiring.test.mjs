/**
 * Wiring test: the plugin's `apply()` against a fake host context. Exercises the
 * registration path without a real subprocess seam (nothing is spawned here).
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { apply, inject, name } from '../index.js'

/** Run `fn` with `process.platform` pretending to be Windows (the bridge is win32-only). */
function onWindows(fn) {
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  try {
    return fn()
  } finally {
    if (descriptor === undefined) delete process.platform
    else Object.defineProperty(process, 'platform', descriptor)
  }
}

function fakeCtx() {
  const tools = new Map()
  const sections = []
  const ctx = {
    subprocess: {
      spawn() {
        throw new Error('no spawn expected during wiring')
      },
    },
    tools: {
      register(tool) {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
    systemPrompt: {
      section(entry) {
        sections.push(entry)
        return () => {}
      },
    },
    effect(fn) {
      return fn()
    },
    on() {
      return () => {}
    },
    get() {
      return undefined
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  ctx.inject = (_names, callback) => {
    callback({ ...ctx, effect: (fn) => fn(), logger: ctx.logger })
  }
  return { ctx, tools, sections }
}

test('the plugin declares the tool/prompt/subprocess contract', () => {
  assert.equal(name, 'dsh-ssh-bridge')
  assert.deepEqual(inject, ['tools', 'subprocess', 'systemPrompt'])
  assert.equal(typeof apply, 'function')
})

test('apply registers the six ssh_* tools and the routing section', () => {
  const { ctx, tools, sections } = fakeCtx()
  onWindows(() => apply(ctx, { host: 'wsl-openEuler' }))
  assert.deepEqual([...tools.keys()].sort(), [
    'ssh_bash', 'ssh_edit', 'ssh_env', 'ssh_mount', 'ssh_path', 'ssh_picker_probe',
    'ssh_read', 'ssh_write',
  ])
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'tool:ssh-bridge')
})

test('an empty host keeps the plugin inert instead of registering broken tools', () => {
  const { ctx, tools } = fakeCtx()
  onWindows(() => apply(ctx, {}))
  assert.equal(tools.size, 0)
})

test('an invalid config is reported, never thrown out of apply()', () => {
  const { ctx, tools } = fakeCtx()
  onWindows(() => apply(ctx, { host: 42 }))
  assert.equal(tools.size, 0)
})

test('the ssh_bash tool exposes the documented parameters', () => {
  const { ctx, tools } = fakeCtx()
  onWindows(() => apply(ctx, { host: 'wsl-openEuler' }))
  const bash = tools.get('ssh_bash')
  assert.deepEqual(Object.keys(bash.parameters.properties).sort(), [
    'allowDangerous', 'command', 'description', 'runInBackground', 'timeoutMs', 'workdir',
  ])
  assert.deepEqual(bash.parameters.required, ['command', 'description'])
})
