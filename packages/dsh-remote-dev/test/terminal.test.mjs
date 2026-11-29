import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { buildDeviceTerminalArgv } from '../src/exec.js'
import { remoteToMount } from '../src/mount.js'
import { installTerminalRedirect, resolveTerminalTarget } from '../src/terminal.js'

const DEVICE = {
  id: 'rd-box', name: 'box', protocol: 'ssh', enabled: true, defaultPath: '',
  ssh: { host: 'me@box', port: '', identity: '', proxyJump: '' }, wsl: { distro: '', user: '' },
}
const store = { get: async (id) => (id === 'rd-box' ? { ...DEVICE } : undefined) }

test('SSH terminal argv starts a login bash in the remote directory', () => {
  const argv = buildDeviceTerminalArgv(DEVICE, '/home/me/proj')
  assert.equal(argv[0], 'ssh')
  assert.equal(argv[1], '-t')
  assert.equal(argv[argv.length - 1], "cd -- '/home/me/proj' || exit 1; exec bash -l")
})

test('WSL terminal argv uses --cd with the Linux path', () => {
  assert.deepEqual(
    buildDeviceTerminalArgv({ protocol: 'wsl', wsl: { distro: 'Ubuntu', user: 'me' } }, '/home/me'),
    ['wsl.exe', '-d', 'Ubuntu', '-u', 'me', '--cd', '/home/me', '-e', 'bash', '-l'],
  )
})

test('resolveTerminalTarget reads the device from the mount cwd', async () => {
  const home = await mkdtemp(join(tmpdir(), 'rd-term-'))
  try {
    const config = { mountHome: home, mountRootName: '.dsh-remote-dev' }
    const cwd = remoteToMount('rd-box', '/home/me/proj', { home, rootName: config.mountRootName })
    const target = await resolveTerminalTarget({ store, config }, cwd)
    assert.equal(target.device.id, 'rd-box')
    assert.equal(target.remotePath, '/home/me/proj')
    assert.equal(await resolveTerminalTarget({ store, config }, '/tmp/local'), undefined)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('installTerminalRedirect rewrites only mount-cwd specs', async () => {
  const home = await mkdtemp(join(tmpdir(), 'rd-term-'))
  try {
    const config = { mountHome: home, mountRootName: '.dsh-remote-dev' }
    const mountCwd = remoteToMount('rd-box', '/home/me/proj', { home, rootName: config.mountRootName })
    class Provider {
      constructor() {
        this.specs = []
      }
      async spawnTerminal(spec) {
        this.specs.push(spec)
        return { ok: true }
      }
    }
    const provider = new Provider()
    const original = provider.spawnTerminal
    const restore = installTerminalRedirect(undefined, undefined, provider, { store, config })
    try {
      await provider.spawnTerminal({ argv: ['bash'], cwd: mountCwd })
      await provider.spawnTerminal({ argv: ['bash'], cwd: '/tmp/local' })
      assert.equal(provider.specs.length, 2)
      assert.deepEqual(provider.specs[0].argv.slice(0, 2), ['ssh', '-t'])
      assert.deepEqual(provider.specs[1].argv, ['bash'])
      // A launcher that already targets a remote shell is left alone.
      await provider.spawnTerminal({ argv: ['ssh', '-t', 'box'], cwd: mountCwd })
      assert.deepEqual(provider.specs[2].argv, ['ssh', '-t', 'box'])
    } finally {
      restore()
    }
    assert.equal(provider.spawnTerminal, original)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('installTerminalRedirect hands ssh2 devices the remote PTY directly', async () => {
  const home = await mkdtemp(join(tmpdir(), 'rd-term-'))
  try {
    const config = { mountHome: home, mountRootName: '.dsh-remote-dev' }
    const mountCwd = remoteToMount('rd-box', '/home/me/proj', { home, rootName: config.mountRootName })
    class Provider {
      async spawnTerminal() {
        return { from: 'pty' }
      }
    }
    const provider = new Provider()
    const requests = []
    const restore = installTerminalRedirect(undefined, undefined, provider, {
      store,
      config,
      transportFor: async () => ({
        kind: 'ssh2',
        openTerminal: async (request) => {
          requests.push(request)
          return { from: 'ssh2' }
        },
      }),
    })
    try {
      const handle = await provider.spawnTerminal({ argv: ['bash'], cwd: mountCwd, cols: 120, rows: 40, terminalType: 'xterm-256color' })
      assert.deepEqual(handle, { from: 'ssh2' })
      assert.deepEqual(requests, [{ cols: 120, rows: 40, term: 'xterm-256color', workdir: '/home/me/proj' }])
    } finally {
      restore()
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('a failing ssh2 terminal falls back to the system argv', async () => {
  const home = await mkdtemp(join(tmpdir(), 'rd-term-'))
  try {
    const config = { mountHome: home, mountRootName: '.dsh-remote-dev' }
    const mountCwd = remoteToMount('rd-box', '/home/me/proj', { home, rootName: config.mountRootName })
    class Provider {
      constructor() {
        this.specs = []
      }

      async spawnTerminal(spec) {
        this.specs.push(spec)
        return { from: 'pty' }
      }
    }
    const provider = new Provider()
    const restore = installTerminalRedirect(undefined, undefined, provider, {
      store,
      config,
      transportFor: async () => ({
        kind: 'ssh2',
        openTerminal: async () => {
          throw new Error('auth failed')
        },
      }),
    })
    try {
      await provider.spawnTerminal({ argv: ['bash'], cwd: mountCwd })
      assert.deepEqual(provider.specs[0].argv.slice(0, 2), ['ssh', '-t'])
    } finally {
      restore()
    }
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
