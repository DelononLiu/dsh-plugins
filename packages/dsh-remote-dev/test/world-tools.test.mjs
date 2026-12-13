import assert from 'node:assert/strict'
import { spawn as spawnProcess } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRunner } from '../src/exec.js'
import { remoteToMount } from '../src/mount.js'
import { createShellPool } from '../src/shell.js'
import { buildWorldTools } from '../src/world-tools.js'

const DEVICE = {
  id: 'rd-box', name: 'box', protocol: 'ssh', enabled: true, defaultPath: '',
  ssh: { host: 'fake-box', port: '', identity: '', proxyJump: '' }, wsl: { distro: '', user: '' },
}
const store = { get: async (id) => (id === 'rd-box' ? { ...DEVICE } : undefined), list: async () => [{ ...DEVICE }] }
const local = createRunner()
const runner = {
  runDevice: (device, script, options) => local.runArgv(['bash', '-lc', script], options ?? {}),
}

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'rd-world-home-'))
  const remote = await mkdtemp(join(tmpdir(), 'rd-world-remote-'))
  const config = {
    mountHome: home, mountRootName: '.dsh-remote-dev', defaultWorkdir: 'session',
    timeoutMs: 120_000, listTimeoutMs: 15_000, readTimeoutMs: 15_000, probeTimeoutMs: 20_000,
    fileTimeoutMs: 30_000, maxPreviewBytes: 65_536, maxFileBytes: 2 * 1024 * 1024, maxListEntries: 500,
  }
  const cwd = remoteToMount(DEVICE.id, remote, { home, rootName: config.mountRootName })
  const exec = { agent: { id: 'agent-1', session: { header: { cwd } } } }
  const pool = createShellPool({ spawn: (file, args, options) => spawnProcess('bash', ['-l', '-s'], options) })
  const tools = buildWorldTools({ store, runner, pool, config })
  const tool = (name) => tools.find((entry) => entry.name === name)
  return { home, remote, config, cwd, exec, pool, tool }
}

test('the world registers the six standard tool names', async () => {
  const f = await fixture()
  try {
    assert.deepEqual(f.tool('bash') && f.tool('read') && f.tool('write') && f.tool('edit') && f.tool('grep') && f.tool('glob') ? 'ok' : 'missing', 'ok')
  } finally {
    f.pool.disposeAll()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})

test('bash runs in the session remote workspace and keeps cwd', async () => {
  const f = await fixture()
  try {
    const first = await f.tool('bash').execute({ command: 'pwd', description: 'pwd' }, f.exec)
    assert.ok(first.text.startsWith(f.remote))
    assert.match(first.text, /\[exit code: 0\]/)
    await f.tool('bash').execute({ command: 'cd /tmp', description: 'cd' }, f.exec)
    const second = await f.tool('bash').execute({ command: 'pwd', description: 'pwd' }, f.exec)
    assert.ok(second.text.startsWith('/tmp'))
    assert.match(second.text, /\[exit code: 0\]/)
  } finally {
    f.pool.disposeAll()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})

test('read, write and edit operate on the remote paths', async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.remote, 'note.txt'), 'alpha\n')
    const read = await f.tool('read').execute({ path: 'note.txt' }, f.exec)
    assert.equal(read.text, 'alpha\n')

    const written = await f.tool('write').execute({ path: join(f.remote, 'new.txt'), content: 'hello\n' }, f.exec)
    assert.match(written.text, /Wrote 6 bytes/)
    assert.equal(await readFile(join(f.remote, 'new.txt'), 'utf8'), 'hello\n')

    const edited = await f.tool('edit').execute({ path: 'note.txt', oldString: 'alpha', newString: 'BETA' }, f.exec)
    assert.match(edited.text, /1 replacement/)
    assert.equal(await readFile(join(f.remote, 'note.txt'), 'utf8'), 'BETA\n')
  } finally {
    f.pool.disposeAll()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})

test('grep and glob search the session workspace', async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.remote, 'a.js'), 'const needle = 1\n')
    await writeFile(join(f.remote, 'b.md'), 'needle in prose\n')
    const grep = await f.tool('grep').execute({ pattern: 'needle', include: '*.js' }, f.exec)
    assert.match(grep.text, /a\.js/)
    assert.doesNotMatch(grep.text, /b\.md/)
    const glob = await f.tool('glob').execute({ pattern: '*.js' }, f.exec)
    assert.match(glob.text, /a\.js/)
    assert.doesNotMatch(glob.text, /b\.md/)
  } finally {
    f.pool.disposeAll()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})

test('a session outside a mount fails with a clear error', async () => {
  const f = await fixture()
  try {
    await assert.rejects(
      f.tool('read').execute({ path: '/etc/hosts' }, { agent: { id: 'a', session: { header: { cwd: '/tmp/local' } } } }),
      /cannot use Remote mode|not a remote-dev workspace/,
    )
  } finally {
    f.pool.disposeAll()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})

test('the world also exposes the host escape hatch', async () => {
  const f = await fixture()
  try {
    assert.equal(typeof f.tool('host_exec')?.execute, 'function')
  } finally {
    f.pool.disposeAll()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})
