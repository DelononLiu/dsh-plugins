import assert from 'node:assert/strict'
import { spawn as spawnProcess } from 'node:child_process'
import { test } from 'node:test'
import { composeCommand, createShellPool } from '../src/shell.js'

/** A pool whose spawn runs a local bash instead of ssh/wsl.exe. */
function localPool() {
  const pool = createShellPool({
    spawn: (file, args, options) => spawnProcess('bash', ['-l', '-s'], options),
  })
  return pool
}

const DEVICE = {
  id: 'dev-local',
  name: 'local stand-in',
  protocol: 'ssh',
  ssh: { host: 'stand-in', port: '', identity: '', proxyJump: '' },
  wsl: { distro: '', user: '' },
}

test('composeCommand prepends an explicit cd and stops on failure', () => {
  assert.equal(composeCommand({ command: 'ls' }), 'ls')
  assert.equal(composeCommand({ command: 'ls', workdir: '/tmp' }), "cd -- '/tmp' || return $?\nls")
  assert.equal(composeCommand({ command: '  ', workdir: '/tmp' }), "cd -- '/tmp' || return $?")
})

test('runs commands in a persistent shell, keeping cwd across calls', async () => {
  const pool = localPool()
  try {
    const first = await pool.run('agent-a', DEVICE, { command: 'printf "one\\n"; cd /tmp; pwd' })
    assert.equal(first.stdout.trim(), 'one\n/tmp')
    assert.equal(first.exitCode, 0)

    const second = await pool.run('agent-a', DEVICE, { command: 'pwd' })
    assert.equal(second.stdout.trim(), '/tmp')
    assert.equal(second.shellRestarted, false)
  } finally {
    pool.disposeAll()
  }
})

test('keeps separate shells per agent', async () => {
  const pool = localPool()
  try {
    await pool.run('a', DEVICE, { command: 'cd /tmp' })
    const other = await pool.run('b', DEVICE, { command: 'pwd' })
    assert.notEqual(other.stdout.trim(), '/tmp')
  } finally {
    pool.disposeAll()
  }
})

test('applies a per-call workdir and reports stderr separately', async () => {
  const pool = localPool()
  try {
    const result = await pool.run('a', DEVICE, { command: 'pwd; printf "warn" >&2; false', workdir: '/' })
    assert.equal(result.stdout.trim(), '/')
    assert.equal(result.stderr, 'warn')
    assert.equal(result.exitCode, 1)
  } finally {
    pool.disposeAll()
  }
})

test('times out, kills the shell, and restarts on the next call', async () => {
  const pool = localPool()
  try {
    const timed = await pool.run('a', DEVICE, { command: 'sleep 5', timeoutMs: 1000 })
    assert.equal(timed.timedOut, true)
    assert.equal(timed.exitCode, 124)
    const next = await pool.run('a', DEVICE, { command: 'echo back' })
    assert.equal(next.shellRestarted, true)
    assert.equal(next.stdout.trim(), 'back')
  } finally {
    pool.disposeAll()
  }
})

test('a command that exits the shell reports failure, then the next call restarts', async () => {
  const pool = localPool()
  try {
    const dead = await pool.run('a', DEVICE, { command: 'exit 3' })
    assert.equal(dead.failed, true)
    assert.match(dead.stderr, /shell exited/)
    const next = await pool.run('a', DEVICE, { command: 'echo alive' })
    assert.equal(next.stdout.trim(), 'alive')
    assert.equal(next.shellRestarted, true)
  } finally {
    pool.disposeAll()
  }
})

test('disposeAgent closes only that agent\'s shells', async () => {
  const pool = localPool()
  try {
    await pool.run('keep', DEVICE, { command: 'cd /tmp' })
    await pool.run('drop', DEVICE, { command: 'cd /' })
    pool.disposeAgent('drop')
    const still = await pool.run('keep', DEVICE, { command: 'pwd' })
    assert.equal(still.stdout.trim(), '/tmp')
    const fresh = await pool.run('drop', DEVICE, { command: 'pwd' })
    assert.equal(fresh.shellRestarted, false)
    assert.notEqual(fresh.stdout.trim(), '/')
  } finally {
    pool.disposeAll()
  }
})
