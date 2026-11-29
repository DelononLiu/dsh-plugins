import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildDeviceArgv, buildWslArgv, createRunner } from '../src/exec.js'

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

test('device argv rejects unknown protocols', () => {
  assert.throws(() => buildDeviceArgv({ protocol: 'ftp' }, 'true'), /unsupported protocol/)
})

test('runner reports missing binaries and command output', async () => {
  const calls = []
  const runner = createRunner({
    platform: 'linux',
    execFileImpl: (file, args, options, callback) => {
      calls.push({ file, args })
      if (file === 'ssh') {
        const error = new Error('spawn ssh ENOENT')
        error.code = 'ENOENT'
        callback(error, '', '')
        return
      }
      callback(null, 'out', '')
    },
  })
  const missing = await runner.runArgv(['ssh', '-V'], { timeoutMs: 1000 })
  assert.equal(missing.ok, false)
  assert.equal(missing.missing, true)

  const result = await runner.runArgv(['echo', 'x'], { timeoutMs: 1000 })
  assert.equal(result.ok, true)
  assert.equal(result.stdout, 'out')
  assert.deepEqual(calls[1], { file: 'echo', args: ['x'] })

  const capabilities = await runner.availability()
  assert.equal(capabilities.ssh, false)
  assert.equal(capabilities.wsl, false)
  assert.equal(capabilities.platform, 'linux')
})

test('runner marks SIGTERM kills as timed out', async () => {
  const runner = createRunner({
    platform: 'linux',
    execFileImpl: (_file, _args, _options, callback) => {
      const error = Object.assign(new Error('timeout'), { killed: true, signal: 'SIGTERM' })
      callback(error, '', '')
    },
  })
  const result = await runner.runArgv(['sleep', '10'], { timeoutMs: 1000 })
  assert.equal(result.ok, false)
  assert.equal(result.timedOut, true)
})
