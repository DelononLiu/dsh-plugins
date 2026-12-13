import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, normalize } from 'node:path'
import { test } from 'node:test'
import { installFsBridge } from '../src/fs-bridge.js'
import { remoteToMount } from '../src/mount.js'

const DEVICE = {
  id: 'rd-box',
  name: 'box',
  enabled: true,
  protocol: 'ssh',
  defaultPath: '/srv',
  ssh: { host: 'me@box', port: '', identity: '', proxyJump: '' },
  wsl: { distro: '', user: '' },
}

/** A stand-in for the host provider; every method records the delegation. */
class FakeBase {
  constructor() {
    this.calls = []
    this.localTarget = { targetKey: '/local/file.md', displayPath: '/local/file.md' }
  }

  async resolve(path, opts) { this.calls.push(['resolve', path, opts]); return this.localTarget }
  async stat(target) { this.calls.push(['stat', target]); return { version: 'local:1', type: 'file', size: 1 } }
  async lstat(path, opts) { this.calls.push(['lstat', path, opts]); return { version: 'local:1', type: 'file', size: 1 } }
  async readText(target) { this.calls.push(['readText', target]); return 'local' }
  async readBytes(target, signal, maxBytes) { this.calls.push(['readBytes', target, maxBytes]); return new Uint8Array([1]) }
  async streamText(target) { this.calls.push(['streamText', target]); return (async function* stream() { yield 'local' })() }
  async listDir(target) { this.calls.push(['listDir', target]); return [] }
  contains(parent, child) { this.calls.push(['contains', parent, child]); return true }
  processPath(target) { this.calls.push(['processPath', target]); return 'local:' + target.targetKey }
  fileUrl() { return 'file://local' }
  processPathFromHostPath(path) { this.calls.push(['processPathFromHostPath', path]); return undefined }
  async writeText(target, text) { this.calls.push(['writeText', target, text]); return {} }
  async editText(target, edit) { this.calls.push(['editText', target, edit]); return {} }
}

function base64(value) {
  return Buffer.from(value, 'utf8').toString('base64')
}

function makeRunner() {
  const state = { exists: true, directory: false, content: 'hello', size: 12, mtime: 1700000000 }
  const calls = []
  const runner = {
    calls,
    state,
    async runDevice(device, script, options) {
      calls.push({ device, script, options })
      if (script.includes('__RD_LSTAT__')) {
        return { ok: true, code: 0, stdout: '__RD_LSTAT__file\t' + String(state.size) + '\t' + String(state.mtime) + '\n', stderr: '' }
      }
      if (script.includes('__RD_STAT__')) {
        if (state.exists !== true) return { ok: false, code: 3, stdout: '', stderr: '' }
        return {
          ok: true,
          code: 0,
          stderr: '',
          stdout: (state.directory ? '__RD_DIR__1\n' : '') + '__RD_STAT__' + String(state.size) + '\t' + String(state.mtime) + '\n',
        }
      }
      if (script.includes('__RD_ENTRY__')) {
        return {
          ok: true,
          code: 0,
          stderr: '',
          stdout: [
            '__RD_PATH__' + base64('/home/me/proj/tasks'),
            '__RD_HOME__' + base64('/home/me'),
            '__RD_USER__' + base64('me'),
            '__RD_ENTRY__file\t12\t1700000000\t' + base64('a.md'),
          ].join('\n') + '\n',
        }
      }
      if (script.includes('__RD_SIZE__')) {
        if (state.exists !== true) return { ok: false, code: 3, stdout: '', stderr: '' }
        return { ok: true, code: 0, stdout: '__RD_SIZE__' + String(state.size) + '\n' + base64(state.content) + '\n', stderr: '' }
      }
      if (script.includes('mktemp') || script.includes('mv -fT')) {
        const text = Buffer.from(String(options?.input ?? ''), 'base64').toString('utf8')
        state.content = text
        state.size = Buffer.byteLength(text, 'utf8')
        state.exists = true
        state.mtime += 1
        return {
          ok: true,
          code: 0,
          stdout: createHash('sha256').update(text, 'utf8').digest('hex') + '\n',
          stderr: '',
        }
      }
      return { ok: true, code: 0, stdout: '', stderr: '' }
    },
  }
  return runner
}

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'rd-fs-'))
  t.after(async () => { await rm(home, { recursive: true, force: true }) })
  const config = {
    mountHome: home,
    mountRootName: '.dsh-remote-dev',
    maxListEntries: 500,
    maxFileBytes: 1024,
    listTimeoutMs: 1000,
    readTimeoutMs: 1000,
    fileTimeoutMs: 1000,
  }
  const store = {
    get: async id => (id === 'rd-box' ? { ...DEVICE } : undefined),
  }
  // Each fixture owns its prototype: the bridge patches prototype methods, so a
  // shared FakeBase class would stack wrappers across tests.
  class FixtureBase extends FakeBase {}
  const base = new FixtureBase()
  const runner = makeRunner()
  const restore = installFsBridge(undefined, base, { store, runner, config })
  t.after(() => restore())
  const mount = remoteToMount('rd-box', '/home/me/proj', {
    home,
    rootName: '.dsh-remote-dev',
  })
  return { home, config, store, base, runner, restore, mount }
}

test('resolve maps a mount path and a relative path into the device world', async t => {
  const f = await fixture(t)
  const absolute = await f.base.resolve(f.mount + '/tasks', { cwd: f.mount })
  assert.equal(absolute.targetKey, 'remote-dev:rd-box:/home/me/proj/tasks')
  assert.equal(absolute.displayPath, normalize(f.mount + '/tasks'))

  const relative = await f.base.resolve('tasks', { cwd: f.mount })
  assert.equal(relative.targetKey, 'remote-dev:rd-box:/home/me/proj/tasks')

  const posix = await f.base.resolve('/home/me/proj/lib', { cwd: f.mount })
  assert.equal(posix.targetKey, 'remote-dev:rd-box:/home/me/proj/lib')
})

test('resolve delegates a path outside any mount to the host provider', async t => {
  const f = await fixture(t)
  const local = await f.base.resolve('/tmp/local.md', { cwd: '/tmp' })
  assert.deepEqual(local, f.base.localTarget)
  assert.equal(f.base.calls.at(-1)[0], 'resolve')
})

test('stat, lstat, readText and listDir route remote targets', async t => {
  const f = await fixture(t)
  const dir = await f.base.resolve(f.mount + '/tasks', { cwd: f.mount })
  const info = await f.base.stat(dir)
  assert.deepEqual(info, { version: '12:1700000000', type: 'file', size: 12 })

  const pathInfo = await f.base.lstat(f.mount + '/tasks/a.md', { cwd: f.mount })
  assert.deepEqual(pathInfo, { version: '12:1700000000', type: 'file', size: 12 })

  assert.equal(await f.base.readText(dir), 'hello')
  assert.deepEqual([...await f.base.readBytes(dir, undefined, 1024)], [...Buffer.from('hello')])

  const entries = await f.base.listDir(dir)
  assert.equal(entries.length, 1)
  assert.equal(entries[0].name, 'a.md')
  assert.equal(entries[0].type, 'file')
  assert.equal(entries[0].target.targetKey, 'remote-dev:rd-box:/home/me/proj/tasks/a.md')
  assert.equal(entries[0].version, '12:1700000000')
})

test('contains compares remote targets; mixed or cross-device is false', async t => {
  const f = await fixture(t)
  const parent = await f.base.resolve(f.mount + '/tasks', { cwd: f.mount })
  const child = await f.base.resolve(f.mount + '/tasks/a.md', { cwd: f.mount })
  assert.equal(f.base.contains(parent, child), true)
  assert.equal(f.base.contains(parent, { targetKey: 'remote-dev:rd-other:/tmp', displayPath: '/tmp' }), false)
  assert.equal(f.base.contains(parent, f.base.localTarget), false)
})

test('processPath keeps the host spelling the Workspace registry validates', async t => {
  const f = await fixture(t)
  const target = await f.base.resolve(f.mount + '/tasks/a.md', { cwd: f.mount })
  // A new Session records processPath(resolve(workspace)) as its cwd; a remote
  // POSIX spelling would never resolve on the host and the Session could not
  // attach to its Workspace (kernel >= 0.3).
  assert.equal(f.base.processPath(target), normalize(f.mount + '/tasks/a.md'))
  assert.equal(f.base.processPath(await f.base.resolve(f.mount, { cwd: f.mount })), normalize(f.mount))
  assert.equal(f.base.fileUrl(target), 'file:///home/me/proj/tasks/a.md')
  assert.equal(f.base.processPathFromHostPath(f.mount + '/tasks/a.md'), '/home/me/proj/tasks/a.md')
})

test('local targets still delegate every operation', async t => {
  const f = await fixture(t)
  const local = f.base.localTarget
  assert.deepEqual(await f.base.stat(local), { version: 'local:1', type: 'file', size: 1 })
  assert.equal(await f.base.readText(local), 'local')
  assert.equal(f.base.processPath(local), 'local:/local/file.md')
  const stream = await f.base.streamText(local)
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  assert.deepEqual(chunks, ['local'])
})

test('remote writeText updates content and reports a new version', async t => {
  const f = await fixture(t)
  const remote = await f.base.resolve(f.mount + '/tasks/a.md', { cwd: f.mount })
  const outcome = await f.base.writeText(remote, 'hello world')
  assert.equal(outcome.operation, 'update')
  assert.equal(outcome.before, 'hello')
  assert.equal(outcome.after, 'hello world')
  assert.equal(outcome.version, '11:1700000001')

  const missing = await f.base.resolve(f.mount + '/tasks/new.md', { cwd: f.mount })
  f.runner.state.exists = false
  const created = await f.base.writeText(missing, 'new', { kind: 'createIfAbsent' })
  assert.equal(created.operation, 'create')
  assert.equal(created.before, null)
  assert.equal(created.after, 'new')
})

test('remote writeText honors createIfAbsent and replaceIfVersion guards', async t => {
  const f = await fixture(t)
  const remote = await f.base.resolve(f.mount + '/tasks/a.md', { cwd: f.mount })
  await assert.rejects(
    f.base.writeText(remote, 'x', { kind: 'createIfAbsent' }),
    error => error.code === 'FS_NOT_OBSERVED',
  )
  await assert.rejects(
    f.base.writeText(remote, 'x', { kind: 'replaceIfVersion', version: '0:0' }),
    error => error.code === 'FS_STALE_VERSION',
  )
})

test('remote editText replaces literal text and reports before/after', async t => {
  const f = await fixture(t)
  const remote = await f.base.resolve(f.mount + '/tasks/a.md', { cwd: f.mount })
  const outcome = await f.base.editText(remote, { oldString: 'hello', newString: 'hi', replaceAll: false })
  assert.equal(outcome.before, 'hello')
  assert.equal(outcome.after, 'hi')
  assert.equal(outcome.version, '2:1700000001')
  assert.equal(f.runner.state.content, 'hi')
})

test('remote editText reports missing and ambiguous matches', async t => {
  const f = await fixture(t)
  const remote = await f.base.resolve(f.mount + '/tasks/a.md', { cwd: f.mount })
  await assert.rejects(
    f.base.editText(remote, { oldString: 'nope', newString: 'x', replaceAll: false }),
    error => error.code === 'FS_EDIT_NOT_FOUND',
  )
  f.runner.state.content = 'aaa'
  await assert.rejects(
    f.base.editText(remote, { oldString: 'a', newString: 'b', replaceAll: false }),
    error => error.code === 'FS_AMBIGUOUS_EDIT',
  )
})

test('remote writes honor the read-only and workspace-write policies', async t => {
  const f = await fixture(t)
  const remote = await f.base.resolve(f.mount + '/tasks/a.md', { cwd: f.mount })
  await assert.rejects(
    f.base.writeText(remote, 'x', undefined, undefined, { mode: 'read-only', workspaceRoot: f.mount }),
    error => error.code === 'FS_SANDBOX_DENIED',
  )
  await assert.rejects(
    f.base.writeText(remote, 'x', undefined, undefined, { mode: 'workspace-write', workspaceRoot: '/elsewhere' }),
    error => error.code === 'FS_SANDBOX_DENIED',
  )
  await f.base.writeText(remote, 'ok', undefined, undefined, { mode: 'workspace-write', workspaceRoot: f.mount })
  assert.equal(f.runner.state.content, 'ok')
})

test('local writes still delegate to the host provider', async t => {
  const f = await fixture(t)
  await f.base.writeText(f.base.localTarget, 'x')
  assert.equal(f.base.calls.at(-1)[0], 'writeText')
})

test('a missing device fails resolve closed', async t => {
  const f = await fixture(t)
  const mount = remoteToMount('rd-gone', '/x', { home: f.home, rootName: '.dsh-remote-dev' })
  await assert.rejects(
    f.base.resolve(mount, { cwd: mount }),
    error => error.code === 'FS_NOT_FOUND',
  )
})

test('disposing the bridge restores the original methods', async t => {
  const f = await fixture(t)
  const remote = await f.base.resolve(f.mount + '/tasks', { cwd: f.mount })
  assert.ok(String(remote.targetKey).startsWith('remote-dev:'))
  f.restore()
  const after = await f.base.resolve(f.mount + '/tasks', { cwd: f.mount })
  assert.deepEqual(after, f.base.localTarget)
})
