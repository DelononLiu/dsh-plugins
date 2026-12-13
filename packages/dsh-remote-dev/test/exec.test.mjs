import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildDeviceArgv, buildDeviceShellArgv, buildDeviceTerminalArgv, buildWslArgv, createRunner, resolveLaunchPath } from '../src/exec.js'
import { EventEmitter } from 'node:events'
import { createSystemTransport } from '../src/transport/system.js'

test('WSL argv names the distribution and user when set', () => {
  assert.deepEqual(buildWslArgv({ command: 'echo hi' }), ['wsl.exe', '-e', 'bash', '-lc', 'echo hi'])
  assert.deepEqual(
    buildWslArgv({ distro: 'Ubuntu', user: 'me', command: 'echo hi' }),
    ['wsl.exe', '-d', 'Ubuntu', '-u', 'me', '-e', 'bash', '-lc', 'echo hi'],
  )
})

test('SSH argv carries connection facts before the remote script', () => {
  const argv = buildDeviceArgv({
    protocol: 'ssh',
    ssh: { host: 'me@box', port: '2222', identity: '/k/id', proxyJump: 'jump' },
  }, "echo 'quoted'")
  assert.equal(argv[0], 'ssh')
  assert.ok(argv.includes('-p') && argv.includes('2222'))
  assert.ok(argv.includes('-i') && argv.includes('/k/id'))
  assert.ok(argv.includes('-J') && argv.includes('jump'))
  assert.equal(argv[argv.length - 2], 'me@box')
  assert.equal(argv[argv.length - 1], "exec bash -lc 'echo '\\''quoted'\\'''")
})

test('persistent shell argv is bash -l -s for both protocols', () => {
  assert.deepEqual(
    buildDeviceShellArgv({ protocol: 'ssh', ssh: { host: 'box' } }).slice(-1),
    ['bash -l -s'],
  )
  assert.deepEqual(
    buildDeviceShellArgv({ protocol: 'wsl', wsl: { distro: 'Ubuntu', user: 'me' } }),
    ['wsl.exe', '-d', 'Ubuntu', '-u', 'me', '-e', 'bash', '-l', '-s'],
  )
})

test('device argv rejects unknown protocols', () => {
  assert.throws(() => buildDeviceArgv({ protocol: 'ftp' }, 'true'), /unsupported protocol/)
  assert.throws(() => buildDeviceShellArgv({ protocol: 'ftp' }), /unsupported protocol/)
})

test('runner reports missing binaries', async () => {
  const runner = createRunner({ platform: 'linux' })
  const missing = await runner.runArgv(['definitely-not-a-real-binary-rd'], { timeoutMs: 1000 })
  assert.equal(missing.ok, false)
  assert.equal(missing.missing, true)
  const capabilities = await runner.availability()
  assert.equal(capabilities.platform, 'linux')
  assert.equal(capabilities.wsl, false)
})

test('runner captures stdout, stderr, exit code and stdin', async () => {
  const runner = createRunner({ platform: 'linux' })
  const out = await runner.runArgv(['sh', '-c', 'printf "out"; printf "err" >&2; exit 3'], { timeoutMs: 5000 })
  assert.equal(out.ok, false)
  assert.equal(out.code, 3)
  assert.equal(out.stdout, 'out')
  assert.equal(out.stderr, 'err')

  const echoed = await runner.runArgv(['sh', '-c', 'cat'], { timeoutMs: 5000, input: 'payload\n' })
  assert.equal(echoed.ok, true)
  assert.equal(echoed.stdout, 'payload\n')
})

test('runner kills a timed-out command', async () => {
  const runner = createRunner({ platform: 'linux' })
  const result = await runner.runArgv(['sh', '-c', 'sleep 5'], { timeoutMs: 1000 })
  assert.equal(result.ok, false)
  assert.equal(result.timedOut, true)
})

test('terminal launcher is absolute on Windows (node-pty ignores PATHEXT)', () => {
  const env = { SystemRoot: 'C:\\Windows', PATH: 'C:\\Tools;' }
  const exists = (path) => path === 'C:\\Windows\\System32\\OpenSSH\\ssh.exe'
    || path === 'C:\\Windows\\System32\\wsl.exe'
  assert.equal(resolveLaunchPath('ssh', { platform: 'win32', env, exists }), 'C:\\Windows\\System32\\OpenSSH\\ssh.exe')
  assert.equal(resolveLaunchPath('wsl.exe', { platform: 'win32', env, exists }), 'C:\\Windows\\System32\\wsl.exe')
  // PATH entries are searched too, and a miss stays a bare name.
  assert.equal(
    resolveLaunchPath('git', { platform: 'win32', env, exists: (path) => path === 'C:\\Tools\\git.exe' }),
    'C:\\Tools\\git.exe',
  )
  assert.equal(resolveLaunchPath('missing', { platform: 'win32', env, exists: () => false }), 'missing')
  // Absolute paths and other platforms pass through untouched.
  assert.equal(resolveLaunchPath('C:\\x\\ssh.exe', { platform: 'win32', env, exists }), 'C:\\x\\ssh.exe')
  assert.equal(resolveLaunchPath('ssh', { platform: 'linux', env, exists }), 'ssh')
})

test('terminal argv hands node-pty an absolute launcher on Windows', () => {
  const exists = (path) => path.endsWith('\\ssh.exe')
  const argv = buildDeviceTerminalArgv(
    { protocol: 'ssh', ssh: { host: 'box' } },
    '/home/me',
    { platform: 'win32', env: { SystemRoot: 'C:\\Windows', PATH: '' }, exists },
  )
  assert.equal(argv[0], 'C:\\Windows\\System32\\OpenSSH\\ssh.exe')
  assert.equal(argv[1], '-t')
  assert.equal(argv[2], '-T')
})

/** A child-process stand-in that answers one command with fixed output. */
function fakeChild(stdout, code = 0) {
  const child = new EventEmitter()
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.stdin = { write() {}, end() {}, on() {} }
  child.kill = () => {}
  setImmediate(() => {
    child.stdout.emit('data', Buffer.from(stdout))
    child.emit('close', code, null)
  })
  return child
}

test('runDevice does not route a system transport back into itself', async () => {
  const spawned = []
  const runner = createRunner({
    platform: 'win32',
    spawnImpl: (file, args) => {
      spawned.push([file, ...args])
      return fakeChild('/home/me\n')
    },
    transportFor: async () => ({
      kind: 'system',
      exec() { throw new Error('the system transport must not be used as an indirection') },
    }),
  })
  const result = await runner.runDevice({ id: 'rd-wsl', protocol: 'wsl', wsl: { distro: 'Ubuntu', user: '' } }, 'printenv HOME', { timeoutMs: 1000 })
  assert.equal(result.ok, true)
  assert.equal(result.stdout, '/home/me\n')
  assert.deepEqual(spawned[0].slice(0, 3), ['wsl.exe', '-d', 'Ubuntu'])
})

test('a system transport runs the argv itself instead of calling runDevice', async () => {
  const calls = []
  const transport = createSystemTransport({
    device: { protocol: 'wsl', wsl: { distro: 'Ubuntu', user: '' } },
    runner: {
      runArgv: async (argv, options) => {
        calls.push({ argv, options })
        return { ok: true, code: 0, stdout: '/home/me\n', stderr: '' }
      },
      runDevice() { throw new Error('runDevice must not be used') },
    },
  })
  const result = await transport.exec('printenv HOME', { timeoutMs: 1234 })
  assert.equal(result.ok, true)
  assert.deepEqual(calls[0].argv.slice(0, 3), ['wsl.exe', '-d', 'Ubuntu'])
  assert.equal(calls[0].options.timeoutMs, 1234)
})
