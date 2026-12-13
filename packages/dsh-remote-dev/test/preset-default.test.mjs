import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installRemotePresetDefault, remotePresetRequest } from '../src/preset-default.js'

const options = { home: '/home/me', rootName: '.dsh-remote-dev' }
const mountPath = '/home/me/.dsh-remote-dev/rd-box/home/me/proj'
const registry = { get: (id) => (id === 'ws-remote' ? { path: mountPath } : id === 'ws-local' ? { path: '/home/me/Code/proj' } : undefined) }

test('a mount workspace gets the Remote preset, a local one does not', () => {
  assert.equal(remotePresetRequest(registry, { workspaceId: 'ws-remote' }, options).agentPreset, 'remote-ssh')
  assert.equal(remotePresetRequest(registry, { workspaceId: 'ws-local' }, options).agentPreset, undefined)
  assert.equal(remotePresetRequest(registry, { cwd: mountPath }, options).agentPreset, 'remote-ssh')
  assert.equal(remotePresetRequest(registry, { cwd: '/tmp' }, options).agentPreset, undefined)
  assert.equal(remotePresetRequest(registry, { workspaceId: 'unknown' }, options).agentPreset, undefined)
})

test('an explicit preset always wins', () => {
  const request = { workspaceId: 'ws-remote', agentPreset: 'standard' }
  assert.equal(remotePresetRequest(registry, request, options), request)
})

test('the installed create hook injects the preset without touching other fields', async () => {
  const seen = []
  class Controller {
    constructor() {
      this.calls = seen
    }

    async create(request) {
      this.calls.push(request)
      return { sessionId: 'session-1' }
    }
  }
  const controller = new Controller()
  const restore = installRemotePresetDefault(controller, registry, options, undefined)
  try {
    await controller.create({ workspaceId: 'ws-remote', sessionId: 'session-1' })
    await controller.create({ workspaceId: 'ws-local' })
  } finally {
    restore()
  }
  assert.deepEqual(seen[0], { workspaceId: 'ws-remote', sessionId: 'session-1', agentPreset: 'remote-ssh' })
  assert.deepEqual(seen[1], { workspaceId: 'ws-local' })
})
