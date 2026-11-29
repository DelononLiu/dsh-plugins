import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTransportResolver } from '../../src/transport/index.js'

const runner = {
  runDevice: async () => ({ ok: true, code: 0, stdout: '', stderr: '', timedOut: false, missing: false }),
  runArgv: async () => ({ ok: true, stdout: '' }),
}

const BASE_ENDPOINT = {
  host: 'box',
  port: 22,
  user: 'me',
  identityFiles: [],
  keys: [],
  agent: '/tmp/agent.sock',
  identitiesOnly: false,
  proxyJump: '',
  proxyCommand: '',
  strictHostKeyChecking: 'accept-new',
  knownHostsFiles: [],
  source: 'ssh -G',
  unsupported: [],
}

const sshDevice = (extra = {}) => ({
  id: 'rd-wsl-openeuler',
  name: 'openEuler',
  protocol: 'ssh',
  enabled: true,
  ssh: { host: 'wsl-openEuler', port: '', identity: '', proxyJump: '' },
  ...extra,
})

function resolver(options = {}) {
  return createTransportResolver({
    runner,
    env: {},
    loadSsh2: async () => ({ Client: class FakeClient {} }),
    resolveEndpointImpl: async () => BASE_ENDPOINT,
    ...options,
  })
}

test('WSL devices always use the system client', async () => {
  const forDevice = resolver()
  const transport = await forDevice({ id: 'rd-wsl', name: 'wsl', protocol: 'wsl', enabled: true, wsl: {} })
  assert.equal(transport.kind, 'system')
})

test('auto picks ssh2 when the endpoint has no blocker', async () => {
  const transport = await resolver()(sshDevice())
  assert.equal(transport.kind, 'ssh2')
})

test('auto falls back to the system client for jump hosts', async () => {
  const forDevice = resolver({
    resolveEndpointImpl: async () => ({ ...BASE_ENDPOINT, proxyJump: 'jump', unsupported: ['ProxyJump'] }),
  })
  const transport = await forDevice(sshDevice())
  assert.equal(transport.kind, 'system')
})

test('a jump host with transport: ssh2 fails with an actionable error', async () => {
  const forDevice = resolver({
    resolveEndpointImpl: async () => ({ ...BASE_ENDPOINT, proxyJump: 'jump', unsupported: ['ProxyJump'] }),
  })
  await assert.rejects(forDevice(sshDevice({ transport: 'ssh2' })), /cannot serve this host \(ProxyJump\)/u)
})

test('transport: system never resolves an endpoint', async () => {
  let resolved = false
  const forDevice = resolver({
    resolveEndpointImpl: async () => {
      resolved = true
      return BASE_ENDPOINT
    },
  })
  const transport = await forDevice(sshDevice({ transport: 'system' }))
  assert.equal(transport.kind, 'system')
  assert.equal(resolved, false)
})

test('a missing ssh2 module degrades auto to the system client', async () => {
  const forDevice = resolver({
    loadSsh2: async () => {
      throw new Error("Cannot find package 'ssh2'")
    },
  })
  const transport = await forDevice(sshDevice())
  assert.equal(transport.kind, 'system')
})

test('a missing ssh2 module fails transport: ssh2 loudly', async () => {
  const forDevice = resolver({
    loadSsh2: async () => {
      throw new Error("Cannot find package 'ssh2'")
    },
  })
  await assert.rejects(forDevice(sshDevice({ transport: 'ssh2' })), /ssh2 is not available/u)
})

test('transports are cached per device and reopened when connection facts change', async () => {
  const forDevice = resolver()
  const device = sshDevice()
  const first = await forDevice(device)
  const again = await forDevice(device)
  assert.equal(first, again)
  const changed = await forDevice(sshDevice({ ssh: { ...device.ssh, host: 'other' } }))
  assert.notEqual(first, changed)
})

test('supportsSsh2 reflects the module probe', async () => {
  const forDevice = resolver()
  assert.equal(await forDevice.supportsSsh2(), true)
  const missing = resolver({
    loadSsh2: async () => {
      throw new Error('nope')
    },
  })
  assert.equal(await missing.supportsSsh2(), false)
})
