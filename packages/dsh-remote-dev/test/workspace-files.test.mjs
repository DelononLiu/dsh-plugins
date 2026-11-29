import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRunner } from '../src/exec.js'
import { remoteToMount } from '../src/mount.js'
import { installWorkspaceFilesBridge } from '../src/workspace-files.js'

const DEVICE = {
  id: 'rd-box', name: 'box', protocol: 'ssh', enabled: true, defaultPath: '',
  ssh: { host: 'fake-box', port: '', identity: '', proxyJump: '' }, wsl: { distro: '', user: '' },
}
const store = { get: async (id) => (id === 'rd-box' ? { ...DEVICE } : undefined) }
const local = createRunner()
const runner = {
  runDevice: (device, script, options) => local.runArgv(['bash', '-lc', script], options ?? {}),
}

class FakeFilesService {
  constructor() {
    this.calls = []
  }

  async list(scope, path, signal) {
    this.calls.push(['list', path])
    return { path: 'original', entries: [], truncated: false }
  }

  async stat(scope, path, signal) {
    this.calls.push(['stat', path])
    return { absolutePath: '/original', version: 'original' }
  }

  async read(scope, path, range, signal) {
    this.calls.push(['read', path])
    return { absolutePath: '/original', version: 'original', offset: 1, text: '', lines: 0, eof: true }
  }

  async readBytes(scope, path, options, signal) {
    this.calls.push(['readBytes', path])
    return { absolutePath: '/original', version: 'original', offset: 0, data: new Uint8Array(), eof: true }
  }

  async search(scope, request, signal) {
    this.calls.push(['search', request.query])
    return { matches: [], truncated: false, incomplete: false }
  }
}

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'rd-wsf-home-'))
  const remote = await mkdtemp(join(tmpdir(), 'rd-wsf-remote-'))
  await writeFile(join(remote, 'note.txt'), 'alpha\nbeta\ngamma\n')
  await mkdir(join(remote, 'sub'))
  await writeFile(join(remote, 'sub', 'inner.md'), 'deep\n')
  const config = {
    mountHome: home, mountRootName: '.dsh-remote-dev', maxListEntries: 100,
    listTimeoutMs: 15_000, readTimeoutMs: 15_000, fileTimeoutMs: 30_000, maxFileBytes: 1_048_576,
  }
  const workspaceRoot = remoteToMount(DEVICE.id, remote, { home, rootName: config.mountRootName })
  const scope = { sessionId: 's1', workspaceRoot }
  const service = new FakeFilesService()
  const restore = installWorkspaceFilesBridge(undefined, service, { store, runner, config })
  return { home, remote, config, scope, service, restore, localPath: workspaceRoot }
}

test('list answers a remote mount and leaves other paths to the original', async () => {
  const f = await fixture()
  try {
    const root = await f.service.list(f.scope, '', undefined)
    assert.equal(root.path, '')
    const names = root.entries.map((entry) => entry.name).sort()
    assert.deepEqual(names, ['note.txt', 'sub'])
    assert.equal(root.entries.find((entry) => entry.name === 'sub').type, 'directory')
    assert.equal(root.entries.find((entry) => entry.name === 'note.txt').type, 'file')

    const sub = await f.service.list(f.scope, 'sub', undefined)
    assert.equal(sub.path, 'sub')
    assert.equal(sub.entries[0].name, 'inner.md')

    const fallback = await f.service.list({ sessionId: 's2', workspaceRoot: '/tmp/other' }, '', undefined)
    assert.equal(fallback.path, 'original')
    assert.deepEqual(f.service.calls.at(-1), ['list', ''])
  } finally {
    f.restore()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})

test('stat, read and readBytes map mount paths to the remote device', async () => {
  const f = await fixture()
  try {
    const stat = await f.service.stat(f.scope, 'note.txt', undefined)
    assert.equal(stat.absolutePath, join(f.localPath, 'note.txt'))
    assert.equal(stat.bytes, 17)
    assert.match(stat.version, /^17:/)

    const page = await f.service.read(f.scope, 'note.txt', { offset: 2, limit: 1 }, undefined)
    assert.equal(page.text, 'beta')
    assert.equal(page.lines, 1)
    assert.equal(page.eof, false)

    const all = await f.service.read(f.scope, 'note.txt', { offset: 1, limit: 99 }, undefined)
    assert.equal(all.text, 'alpha\nbeta\ngamma')
    assert.equal(all.lines, 3)
    assert.equal(all.eof, true)

    const bytes = await f.service.readBytes(f.scope, 'note.txt', { range: { offset: 1, length: 3 } }, undefined)
    assert.deepEqual([...bytes.data], [...Buffer.from('lph')])
    assert.equal(bytes.eof, false)
    assert.equal(bytes.bytes, 17)
  } finally {
    f.restore()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})

test('search finds remote files by name substring', async () => {
  const f = await fixture()
  try {
    const result = await f.service.search(f.scope, { query: 'note', excludedPaths: [], includeHidden: false }, undefined)
    assert.deepEqual(result.matches.map((match) => match.path), ['note.txt'])
    const deep = await f.service.search(f.scope, { query: 'inner', excludedPaths: [], includeHidden: false }, undefined)
    assert.deepEqual(deep.matches.map((match) => match.path), ['sub/inner.md'])
    const none = await f.service.search(f.scope, { query: 'missing', excludedPaths: [], includeHidden: false }, undefined)
    assert.deepEqual(none.matches, [])
  } finally {
    f.restore()
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})

test('restoring removes every wrapper', async () => {
  const f = await fixture()
  try {
    f.restore()
    const result = await f.service.list(f.scope, '', undefined)
    assert.equal(result.path, 'original')
  } finally {
    await rm(f.home, { recursive: true, force: true })
    await rm(f.remote, { recursive: true, force: true })
  }
})
