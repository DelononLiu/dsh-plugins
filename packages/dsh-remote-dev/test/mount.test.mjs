import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  deviceIdOfMount, deviceMountRoot, encodeSegment, ensureMountDir, isMountPath,
  mountToRemote, normalizeRemote, remoteToMount,
} from '../src/mount.js'

async function tempHome() {
  return mkdtemp(join(tmpdir(), 'rd-mount-'))
}

test('normalizeRemote collapses repeats, dots and trailing slashes', () => {
  assert.equal(normalizeRemote('/home//me/./x/../y/'), '/home/me/y')
  assert.equal(normalizeRemote('/'), '/')
  assert.equal(normalizeRemote(''), '/')
  assert.equal(normalizeRemote('relative'), 'relative')
})

test('segments encode characters the platform forbids and decode back', () => {
  assert.equal(encodeSegment('a:b'), 'a%3Ab')
  assert.equal(encodeSegment('100%'), '100%25')
  assert.equal(encodeSegment('normal-name_1'), 'normal-name_1')
})

test('remoteToMount/mountToRemote round-trip every path shape', async () => {
  const home = await tempHome()
  try {
    const options = { home, rootName: '.dsh-remote-dev' }
    assert.equal(remoteToMount('rd-abc', '/', options), deviceMountRoot('rd-abc', options))
    assert.equal(remoteToMount('rd-abc', '/home/me', options), join(deviceMountRoot('rd-abc', options), 'home', 'me'))
    assert.equal(remoteToMount('rd-abc', '/home/a:b', options), join(deviceMountRoot('rd-abc', options), 'home', 'a%3Ab'))
    const mount = remoteToMount('rd-abc', '/home/me/Code dsh', options)
    assert.equal(mountToRemote('rd-abc', mount, options), '/home/me/Code dsh')
    assert.equal(mountToRemote('rd-abc', deviceMountRoot('rd-abc', options), options), '/')
    assert.equal(mountToRemote('rd-abc', '/somewhere/else', options), undefined)
    assert.equal(isMountPath('rd-abc', mount, options), true)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('deviceIdOfMount reads the first segment under the root', async () => {
  const home = await tempHome()
  try {
    const options = { home, rootName: '.dsh-remote-dev' }
    assert.equal(deviceIdOfMount(remoteToMount('rd-abc', '/home/me', options), options), 'rd-abc')
    assert.equal(deviceIdOfMount(home, options), undefined)
    assert.equal(deviceIdOfMount('/nope', options), undefined)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('ensureMountDir creates the mirror and the device marker', async () => {
  const home = await tempHome()
  try {
    const options = { home, rootName: '.dsh-remote-dev', marker: { kind: 'remote-dev', deviceId: 'rd-abc' } }
    const mount = ensureMountDir('rd-abc', '/proj/app', options)
    const info = await stat(mount)
    assert.equal(info.isDirectory(), true)
    const marker = JSON.parse(await readFile(join(deviceMountRoot('rd-abc', options), '.dsh-remote-dev.json'), 'utf8'))
    assert.deepEqual(marker, { kind: 'remote-dev', deviceId: 'rd-abc' })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('an unusable device id is rejected', async () => {
  assert.throws(() => deviceMountRoot('../escape'), /invalid device id/)
  assert.throws(() => remoteToMount('', '/x'), /invalid device id/)
})

test('a non-device segment under the mount root is not a mount', async (t) => {
  const home = await tempHome()
  t.after(async () => { await rm(home, { recursive: true, force: true }) })
  const options = { home, rootName: '.dsh-remote-dev' }
  const root = join(home, '.dsh-remote-dev')
  // The kernel walks up from a workspace cwd looking for instructions and probes
  // `<mount root>/.git`; that must stay a local path, not a device named ".git".
  assert.equal(deviceIdOfMount(join(root, '.git'), options), undefined)
  assert.equal(deviceIdOfMount(join(root, '.git', 'config'), options), undefined)
  assert.equal(mountToRemote('.git', join(root, '.git'), options), undefined)
  assert.equal(deviceIdOfMount(join(root, 'rd-box', 'home', 'me'), options), 'rd-box')
})
