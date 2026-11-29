import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createHmac } from 'node:crypto'
import {
  createAuthHandler,
  createSsh2Transport,
  createTerminalHandle,
  describeError,
  wrapChannel,
} from '../../src/transport/ssh2.js'
import { knownHostLine } from '../../src/transport/known-hosts.js'

/** SSH wire-format public key blob. */
function publicBlob(type = 'ssh-ed25519', padding = 4) {
  const algorithm = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(algorithm.length, 0)
  return Buffer.concat([length, algorithm, Buffer.alloc(padding, 1)])
}

const HOST_KEY = publicBlob()

/** A Duplex-shaped fake channel. */
class FakeStream extends EventEmitter {
  constructor() {
    super()
    this.written = []
    this.window = null
    this.closed = false
    this.stderr = new EventEmitter()
  }

  write(chunk) {
    this.written.push(String(chunk))
  }

  setWindow(rows, cols) {
    this.window = { rows, cols }
  }

  end(input) {
    // Half-close of stdin: a real channel stays open for output afterwards.
    this.ended = true
    this.endInput = input
  }

  close() {
    this.closed = true
    this.emit('close', 0, null)
  }

  signal(name) {
    this.signalled = name
  }
}

/** The most recently constructed fake client, so tests can drive it. */
let lastClient

/** Just enough of ssh2's Client for the transport. */
class FakeClient extends EventEmitter {
  constructor() {
    super()
    this.execs = []
    lastClient = this
  }

  connect(options) {
    this.options = options
    queueMicrotask(() => {
      const key = HOST_KEY
      if (typeof options.hostVerifier !== 'function') {
        this.emit('ready')
        return
      }
      let reported = false
      const verify = options.hostVerifier.length >= 2
        ? (valid) => {
          reported = true
          if (valid) this.emit('ready')
          else this.emit('error', new Error('Host verification failed'))
        }
        : null
      const accepted = verify === null ? options.hostVerifier(key) : (options.hostVerifier(key, verify), true)
      if (verify === null) {
        if (accepted === false) this.emit('error', new Error('Host verification failed'))
        else this.emit('ready')
      } else if (!reported) {
        this.emit('ready')
      }
    })
  }

  exec(command, optionsOrCallback, maybeCallback) {
    const options = typeof optionsOrCallback === 'function' ? undefined : optionsOrCallback
    const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback
    const stream = new FakeStream()
    this.execs.push({ command, options, stream })
    queueMicrotask(() => callback(undefined, stream))
  }

  end() {
    this.emit('close')
  }
}

/** A transport whose client is a FakeClient and whose known_hosts is trusted. */
function fakeTransport(endpointOverrides = {}, trust = true) {
  const directory = mkdtempSync(join(tmpdir(), 'rd-ssh2-'))
  const knownHosts = join(directory, 'known_hosts')
  writeFileSync(knownHosts, trust
    ? knownHostLine(endpointOverrides.host ?? 'box', endpointOverrides.port ?? 22, HOST_KEY) + '\n'
    : '# empty\n')
  lastClient = undefined
  const endpoint = {
    host: 'box',
    port: 22,
    user: 'me',
    identityFiles: [],
    keys: [],
    agent: undefined,
    identitiesOnly: false,
    proxyJump: '',
    proxyCommand: '',
    strictHostKeyChecking: 'accept-new',
    knownHostsFiles: [knownHosts],
    unsupported: [],
    ...endpointOverrides,
  }
  const transport = createSsh2Transport({
    device: { id: 'rd-1', name: 'box' },
    endpoint,
    loadClient: async () => ({ Client: FakeClient }),
  })
  return {
    transport,
    endpoint,
    knownHosts,
    get client() {
      return lastClient
    },
  }
}

test('exec streams stdout, stderr and the exit code', async () => {
  const { transport } = fakeTransport()
  const pending = transport.exec('echo hi')
  await new Promise((resolve) => setTimeout(resolve, 10))
  const call = lastClient.execs[0]
  assert.equal(call.command, 'echo hi')
  call.stream.emit('data', Buffer.from('hi\n'))
  call.stream.stderr.emit('data', Buffer.from('warn\n'))
  call.stream.emit('close', 0, null)
  const result = await pending
  assert.deepEqual(
    { ok: result.ok, code: result.code, stdout: result.stdout, stderr: result.stderr },
    { ok: true, code: 0, stdout: 'hi\n', stderr: 'warn\n' },
  )
  assert.equal(call.stream.ended, true)
  assert.equal(call.stream.endInput, '')
})

test('exec reports a non-zero exit as a failure result', async () => {
  const { transport } = fakeTransport()
  const pending = transport.exec('false')
  await new Promise((resolve) => setTimeout(resolve, 10))
  lastClient.execs[0].stream.emit('close', 3, null)
  const result = await pending
  assert.equal(result.ok, false)
  assert.equal(result.code, 3)
})

test('an unknown host key is rejected and never trusted silently', async () => {
  const { transport } = fakeTransport({ strictHostKeyChecking: 'ask' }, false)
  const result = await transport.exec('true')
  assert.equal(result.ok, false)
  assert.match(result.stderr, /host key verification failed/)
  assert.match(result.stderr, /transport: system/)
})

test('accept-new records the host key in known_hosts', async () => {
  const { transport, knownHosts } = fakeTransport({}, false)
  const { readFileSync } = await import('node:fs')
  const first = readFileSync(knownHosts, 'utf8')
  assert.equal(first.trim(), '# empty')
  const pending = transport.exec('true')
  await new Promise((resolve) => setTimeout(resolve, 10))
  lastClient.execs[0].stream.emit('close', 0, null)
  const result = await pending
  assert.equal(result.ok, true)
  assert.match(readFileSync(knownHosts, 'utf8'), new RegExp('^box ssh-ed25519 ', 'mu'))
})

test('openShell wraps the channel for the frame pool', async () => {
  const { transport } = fakeTransport()
  const pending = transport.openShell()
  await new Promise((resolve) => setTimeout(resolve, 10))
  const channel = await pending
  const seen = []
  channel.onData((chunk) => seen.push(chunk))
  lastClient.execs[0].stream.emit('data', Buffer.from('out'))
  channel.write('in')
  assert.deepEqual(seen, ['out'])
  assert.deepEqual(lastClient.execs[0].stream.written, ['in'])
})

test('openTerminal returns a PTY-backed handle', async () => {
  const { transport } = fakeTransport()
  const pending = transport.openTerminal({ cols: 100, rows: 40, term: 'xterm-256color', workdir: "/home/me/it's" })
  await new Promise((resolve) => setTimeout(resolve, 10))
  const handle = await pending
  const call = lastClient.execs[0]
  assert.equal(call.options.pty.cols, 100)
  assert.equal(call.options.pty.rows, 40)
  assert.ok(call.command.startsWith("cd -- '/home/me/it'\\''s'"))
  assert.match(call.command, /exec bash -l$/u)

  const output = []
  handle.output.on('data', (chunk) => output.push(String(chunk)))
  call.stream.emit('data', Buffer.from('prompt$ '))
  await handle.write('ls\n')
  await handle.resize(120, 30)
  assert.deepEqual(output, ['prompt$ '])
  assert.deepEqual(call.stream.written, ['ls\n'])
  assert.deepEqual(call.stream.window, { rows: 30, cols: 120 })
  assert.equal(handle.pid, 0)
  assert.deepEqual(await handle.inspectActivity(), { state: 'unknown', revision: 1 })
  assert.equal(await handle.inspectForeground(), undefined)
  await handle.terminate()
  assert.equal(call.stream.closed, true)
})

const KEY_FIXTURE = new URL('./fixtures/id_test', import.meta.url).pathname

test('auth handler tries the agent first, then keys', () => {
  const calls = []
  const handler = createAuthHandler({
    user: 'me',
    agent: '/tmp/agent.sock',
    identitiesOnly: false,
    keys: [{ path: KEY_FIXTURE, encrypted: false }],
  })
  const next = (request) => calls.push(request?.type ?? null)
  handler(null, false, next)
  handler(['publickey'], false, next)
  handler(['publickey'], false, next)
  assert.deepEqual(calls, ['agent', 'publickey', null])
})

test('IdentitiesOnly skips the agent and encrypted keys are never used', () => {
  const calls = []
  const handler = createAuthHandler({
    user: 'me',
    agent: '/tmp/agent.sock',
    identitiesOnly: true,
    keys: [{ path: '/nope/encrypted', encrypted: true }],
  })
  assert.equal(handler, undefined)
  const handler2 = createAuthHandler({
    user: 'me',
    agent: '/tmp/agent.sock',
    identitiesOnly: true,
    keys: [{ path: KEY_FIXTURE, encrypted: false }],
  })
  handler2(null, false, (request) => calls.push(request?.type ?? null))
  assert.deepEqual(calls, ['publickey'])
})

test('describeError gives an actionable authentication message', () => {
  const error = describeError(new Error('All configured authentication methods failed'), {
    host: 'box', port: 22,
  })
  assert.match(error.message, /authentication failed to box:22/u)
  assert.match(error.message, /encrypted keys are left to the system client/u)
})

test('wrapChannel surfaces exit codes', async () => {
  const stream = new FakeStream()
  const channel = wrapChannel(stream, { stderr: true })
  const exits = []
  channel.onExit((code, signal) => exits.push([code, signal]))
  stream.emit('close', 2, 'TERM')
  assert.deepEqual(exits, [[2, 'TERM']])
})

test('createTerminalHandle resolves done with the exit code', async () => {
  const stream = new FakeStream()
  const handle = createTerminalHandle(stream, { cols: 80, rows: 24 })
  stream.emit('close', 7, null)
  assert.deepEqual(await handle.done, { exitCode: 7, signal: null })
})

test('hashed known_hosts entries are honoured', async () => {
  const salt = Buffer.from('salt-salt-salt', 'utf8')
  const digest = createHmac('sha1', salt).update('box').digest('base64')
  const directory = mkdtempSync(join(tmpdir(), 'rd-ssh2-hash-'))
  const knownHosts = join(directory, 'known_hosts')
  writeFileSync(knownHosts, '|1|' + salt.toString('base64') + '|' + digest + ' ssh-ed25519 '
    + HOST_KEY.toString('base64') + '\n')
  const transport = createSsh2Transport({
    device: { id: 'rd-2', name: 'box' },
    endpoint: {
      host: 'box', port: 22, user: 'me', keys: [], agent: undefined, identitiesOnly: false,
      proxyJump: '', proxyCommand: '', strictHostKeyChecking: 'accept-new',
      knownHostsFiles: [knownHosts], unsupported: [],
    },
    loadClient: async () => ({ Client: FakeClient }),
  })
  const pending = transport.exec('true')
  await new Promise((resolve) => setTimeout(resolve, 10))
  lastClient.execs[0].stream.emit('close', 0, null)
  const result = await pending
  assert.equal(result.ok, true)
})
