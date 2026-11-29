import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { remoteToMount } from '../src/mount.js'
import { mountOptionsOf, prepareWorkspaceMount, resolveRemotePath, resolveRemoteWorkdir, resolveWorldContext } from '../src/world-paths.js'

const DEVICE = {
  id: 'rd-box', name: 'box', protocol: 'ssh', enabled: true, defaultPath: '/srv',
  ssh: { host: 'me@box', port: '', identity: '', proxyJump: '' }, wsl: { distro: '', user: '' },
}
const store = { get: async (id) => (id === 'rd-box' ? { ...DEVICE } : undefined), list: async () => [{ ...DEVICE }] }

function execWithCwd(cwd) {
  return { agent: { session: { header: { cwd } } } }
}

test('a mount cwd resolves the device and its remote workspace', async () => {
  const home = await mkdtemp(join(tmpdir(), 'rd-wp-'))
  try {
    const config = { mountHome: home, mountRootName: '.dsh-remote-dev', defaultWorkdir: 'session' }
    const cwd = remoteToMount('rd-box', '/home/me/proj', mountOptionsOf(config))
    const context = await resolveWorldContext(store, config, execWithCwd(cwd))
    assert.equal(context.device.id, 'rd-box')
    assert.equal(context.remoteWorkspace, '/home/me/proj')
    assert.deepEqual(mountOptionsOf(config), { home, rootName: '.dsh-remote-dev' })

    assert.equal(resolveRemotePath('src/a.js', { ...context, config }), '/home/me/proj/src/a.js')
    assert.equal(resolveRemotePath('/etc/hosts', { ...context, config }), '/etc/hosts')
    assert.equal(resolveRemotePath(cwd + '/lib/x.ts', { ...context, config }), '/home/me/proj/lib/x.ts')
    assert.equal(resolveRemoteWorkdir(undefined, { ...context, config }), '/home/me/proj')
    assert.equal(resolveRemoteWorkdir('/tmp', { ...context, config }), '/tmp')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('config.device is the fallback when the cwd is not a mount', async () => {
  const context = await resolveWorldContext(store, { device: 'box', defaultWorkdir: 'session' }, execWithCwd('/tmp/local'))
  assert.equal(context.device.id, 'rd-box')
  assert.equal(context.remoteWorkspace, '/srv')
})

test('a missing or disabled device is reported', async () => {
  const home = await mkdtemp(join(tmpdir(), 'rd-wp-'))
  try {
    const options = mountOptionsOf({ mountHome: home })
    const cwd = remoteToMount('rd-gone', '/x', options)
    await assert.rejects(
      resolveWorldContext(store, { mountHome: home }, execWithCwd(cwd)),
      /no longer configured/,
    )
    const disabledDevice = { ...DEVICE, enabled: false }
    const disabled = { get: async () => disabledDevice, list: async () => [disabledDevice] }
    await assert.rejects(
      resolveWorldContext(disabled, { device: 'box' }, execWithCwd('/tmp')),
      /disabled/,
    )
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('a session outside any mount and without config.device is rejected', async () => {
  await assert.rejects(
    resolveWorldContext(store, { mountHome: '/tmp' }, execWithCwd('/tmp/not-a-mount')),
    /not running in a remote-dev workspace/,
  )
})

test('prepareWorkspaceMount creates the mirror and returns its path', async () => {
  const home = await mkdtemp(join(tmpdir(), 'rd-wp-'))
  try {
    const options = mountOptionsOf({ mountHome: home })
    const mount = prepareWorkspaceMount(DEVICE, '/srv/app', options)
    assert.equal(mount, remoteToMount('rd-box', '/srv/app', options))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
