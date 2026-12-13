import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { homedir } from 'node:os'
import { test } from 'node:test'
import { HOST_EXEC_MAX_BYTES, hostWorkdir, runHostCommand } from '../src/host-exec.js'

/** A spawn stand-in that streams the given chunks and exits. */
function fakeSpawn(chunks, { code = 0, withStderr = [] } = {}) {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.kill = () => {}
  setImmediate(() => {
    for (const chunk of chunks) child.stdout.emit('data', Buffer.from(chunk))
    for (const chunk of withStderr) child.stderr.emit('data', Buffer.from(chunk))
    child.emit('close', code, null)
  })
  return child
}

test('hostWorkdir defaults to the host home and rejects relative paths', () => {
  assert.equal(hostWorkdir(undefined), homedir())
  assert.equal(hostWorkdir('  '), homedir())
  assert.throws(() => hostWorkdir('relative/dir'), /absolute host path/)
})

test('a host command reports stdout, stderr and the exit code', async () => {
  const result = await runHostCommand({
    command: 'ignored',
    timeoutMs: 1_000,
    spawnImpl: () => fakeSpawn(['hello\n'], { code: 3, withStderr: ['boom\n'] }),
  })
  assert.equal(result.stdout, 'hello\n')
  assert.equal(result.stderr, 'boom\n')
  assert.equal(result.exitCode, 3)
  assert.equal(result.timedOut, false)
  assert.equal(result.truncated, false)
})

test('host output is capped and flagged as truncated', async () => {
  const huge = 'x'.repeat(HOST_EXEC_MAX_BYTES + 4096)
  const result = await runHostCommand({
    command: 'ignored',
    timeoutMs: 1_000,
    spawnImpl: () => fakeSpawn([huge]),
  })
  assert.equal(result.stdout.length, HOST_EXEC_MAX_BYTES)
  assert.equal(result.truncated, true)
})

test('an already-aborted signal kills the command and reports the abort', async () => {
  const controller = new AbortController()
  controller.abort()
  const result = await runHostCommand({
    command: 'ignored',
    timeoutMs: 5_000,
    signal: controller.signal,
    spawnImpl: () => {
      const child = new EventEmitter()
      child.stdout = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => setImmediate(() => child.emit('close', null, 'SIGTERM'))
      return child
    },
  })
  assert.equal(result.aborted, true)
  assert.equal(result.exitCode, -1)
})
