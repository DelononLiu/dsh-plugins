import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildDeviceArgv, buildDeviceShellArgv, buildWslArgv, createRunner } from '../src/exec.js'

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
