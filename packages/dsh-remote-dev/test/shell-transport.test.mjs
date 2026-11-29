import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createShellPool } from '../src/shell.js'

const DEVICE = {
  id: 'rd-box',
  name: 'box',
  protocol: 'ssh',
  ssh: { host: 'me@box', port: '', identity: '', proxyJump: '' },
  wsl: { distro: '', user: '' },
}

/**
 * A channel that answers every frame the way a remote bash would: the command
 * output, then the end marker carrying the same nonce and the exit status.
 */
function fakeShell(lines = ['hello']) {
  let onData
  let onStderr
  let onExit
  const channel = {
    writes: 0,
    closed: false,
    write(payload) {
      channel.writes += 1
      const nonce = /__DSH_REMOTE_DEV_BEGIN_([0-9a-f]+)__/u.exec(payload)?.[1]
      assert.ok(nonce, 'the pool must write a framed command')
      queueMicrotask(() => {
        onData('\n__DSH_REMOTE_DEV_BEGIN_' + nonce + '__\n')
        onData(lines.join('\n') + '\n')
        onStderr('warn')
        onData('\n__DSH_REMOTE_DEV_END_' + nonce + '__0\n')
      })
    },
    onData: (listener) => {
      onData = listener
    },
    onStderr: (listener) => {
      onStderr = listener
    },
    onExit: (listener) => {
      onExit = listener
    },
    close() {
      channel.closed = true
      onExit?.(0, null)
    },
  }
  return channel
}

test('the pool drives the transport channel instead of spawning a process', async () => {
  const channels = []
  const opened = []
  const pool = createShellPool({
    openShell: async (device) => {
      opened.push(device.id)
      const channel = fakeShell(['from the channel'])
      channels.push(channel)
      return channel
    },
  })
  try {
    const first = await pool.run('agent-a', DEVICE, { command: 'echo hi' })
    assert.equal(first.stdout.trim(), 'from the channel')
    assert.equal(first.stderr, 'warn')
    assert.equal(first.exitCode, 0)
    assert.equal(first.shellRestarted, false)
    assert.deepEqual(opened, ['rd-box'])
    assert.equal(channels[0].writes, 1)

    const second = await pool.run('agent-a', DEVICE, { command: 'pwd' })
    assert.equal(second.stdout.trim(), 'from the channel')
    assert.equal(channels.length, 1, 'the channel is reused')
    assert.equal(channels[0].writes, 2)
  } finally {
    pool.disposeAll()
  }
})

test('a channel that cannot open fails the call and the next one retries', async () => {
  let attempts = 0
  const pool = createShellPool({
    openShell: async () => {
      attempts += 1
      if (attempts === 1) throw new Error('authentication failed')
      return fakeShell(['recovered'])
    },
  })
  try {
    const dead = await pool.run('a', DEVICE, { command: 'ls' })
    assert.equal(dead.failed, true)
    assert.match(dead.stderr, /authentication failed/)
    const next = await pool.run('a', DEVICE, { command: 'ls' })
    assert.equal(next.stdout.trim(), 'recovered')
    assert.equal(attempts, 2)
  } finally {
    pool.disposeAll()
  }
})

test('disposeAll closes the transport channel', async () => {
  const channel = fakeShell()
  const pool = createShellPool({ openShell: async () => channel })
  await pool.run('a', DEVICE, { command: 'ls' })
  pool.disposeAll()
  assert.equal(channel.closed, true)
})
