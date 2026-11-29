import assert from 'node:assert/strict'
import { test } from 'node:test'
import { envelope, buildTools, resolveDevice } from '../src/tools.js'

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64')

const DEVICES = [
  {
    id: 'rd-box', name: 'box', protocol: 'ssh', enabled: true, defaultPath: '/srv',
    ssh: { host: 'me@box', port: '', identity: '', proxyJump: '' }, wsl: { distro: '', user: '' },
  },
  {
    id: 'rd-wsl', name: 'wsl', protocol: 'wsl', enabled: true, defaultPath: '',
    ssh: { host: '', port: '', identity: '', proxyJump: '' }, wsl: { distro: 'Ubuntu', user: '' },
  },
]

const store = { list: async () => DEVICES.map((device) => ({ ...device })) }

function listingStdout(dir) {
  return [
    '__RD_PATH__' + b64(dir),
    '__RD_HOME__' + b64('/home/me'),
    '__RD_USER__' + b64('me'),
    '__RD_ENTRY__file\t12\t1700000000\t' + b64('notes.md'),
    '__RD_ENTRY__dir\t0\t1700000000\t' + b64('src'),
  ].join('\n') + '\n'
}

const runner = {
  calls: [],
  async runDevice(device, script, options) {
    runner.calls.push({ device, script, options })
    return { ok: true, code: 0, stdout: listingStdout('/srv'), stderr: '' }
  },
}

const pool = {
  runs: [],
  async run(agentId, device, request) {
    pool.runs.push({ agentId, device, request })
    return {
      stdout: 'hello\n', stderr: 'warn', exitCode: 0, timedOut: false, aborted: false, shellRestarted: false,
    }
  },
}

const config = {
  timeoutMs: 120_000, listTimeoutMs: 15_000, readTimeoutMs: 15_000, probeTimeoutMs: 20_000,
  fileTimeoutMs: 30_000, maxPreviewBytes: 65_536, maxFileBytes: 2 * 1024 * 1024, maxListEntries: 500,
}

const tools = buildTools({ store, runner, pool, config })
const tool = (name) => tools.find((entry) => entry.name === name)

test('the tool set is namespaced rd_*', () => {
  assert.deepEqual(tools.map((entry) => entry.name), ['rd_devices', 'rd_bash', 'rd_read', 'rd_write', 'rd_edit', 'rd_list'])
  for (const entry of tools) {
    assert.equal(typeof entry.execute, 'function')
    assert.equal(entry.parameters.type, 'object')
    assert.equal(entry.output.schema.type, 'object')
  }
})

test('envelope fills defaults', () => {
  assert.deepEqual(envelope({ text: 'x' }), { text: 'x', exitCode: 0, timedOut: false, truncated: false, aborted: false })
})

test('resolveDevice accepts an id or a unique name and rejects ambiguity', async () => {
  assert.equal((await resolveDevice(store, 'rd-box')).id, 'rd-box')
  assert.equal((await resolveDevice(store, 'box')).id, 'rd-box')
  assert.equal((await resolveDevice(store, 'wsl')).id, 'rd-wsl')
  await assert.rejects(resolveDevice(store, 'nope'), /unknown device/)
  await assert.rejects(resolveDevice(store, ''), /device is required/)
  const ambiguous = { list: async () => [DEVICES[0], { ...DEVICES[1], name: 'box' }] }
  await assert.rejects(resolveDevice(ambiguous, 'box'), /ambiguous/)
})

test('rd_devices lists configured devices', async () => {
  const result = await tool('rd_devices').execute({}, {})
  assert.match(result.text, /rd-box\s+box\s+\[ssh\]\s+me@box/)
  assert.match(result.text, /rd-wsl\s+wsl\s+\[wsl\]\s+WSL Ubuntu/)
})

test('rd_bash runs through the persistent shell and formats the envelope', async () => {
  const result = await tool('rd_bash').execute(
    { device: 'box', command: 'echo hello', description: 'test', workdir: '/srv' },
    { agent: { id: 'agent-1' } },
  )
  assert.equal(result.exitCode, 0)
  assert.match(result.text, /hello/)
  assert.match(result.text, /\[stderr\]\nwarn/)
  assert.match(result.text, /\[exit code: 0\]/)
  assert.equal(pool.runs.at(-1).agentId, 'agent-1')
  assert.equal(pool.runs.at(-1).request.workdir, '/srv')
})

test('rd_bash requires an owning agent', async () => {
  const result = await tool('rd_bash').execute({ device: 'box', command: 'true', description: 'x' }, {})
  assert.equal(result.exitCode, -1)
})

test('rd_list formats a listing', async () => {
  const result = await tool('rd_list').execute({ device: 'box', path: '/srv' }, {})
  assert.match(result.text, /^\/srv {2}\(me\)/)
  assert.match(result.text, /\[dir\] {2}src\//)
  assert.match(result.text, /\[file\] notes\.md {2}12 B/)
  assert.match(result.text, /parent: \//)
  assert.equal(runner.calls.at(-1).device.id, 'rd-box')
})
