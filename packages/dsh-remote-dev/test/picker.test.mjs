/**
 * The Add-workspace dialog must list remote devices and every remote folder as
 * a real mount directory, so picking one registers a normal workspace.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEVICES_ENTRY_NAME, mountBrowsePicker, patchDirectoryPicker } from '../src/picker.js'

const b64 = (value) => Buffer.from(String(value), 'utf8').toString('base64')

/** Marker-shaped stdout that `parseListing` accepts. */
function listingStdout(path, names) {
  const lines = [
    '__RD_PATH__' + b64(path),
    '__RD_HOME__' + b64('/home/me'),
    '__RD_USER__' + b64('me'),
  ]
  for (const name of names) lines.push('__RD_ENTRY__dir\t0\t0\t' + b64(name))
  return lines.join('\n') + '\n'
}

const DEVICES = [
  { id: 'rd-one', name: 'Alpha', protocol: 'ssh', enabled: true, defaultPath: '/app', ssh: { host: 'alpha' }, wsl: { distro: '' } },
  { id: 'rd-two', name: 'Beta', protocol: 'wsl', enabled: true, ssh: { host: '' }, wsl: { distro: 'Ubuntu' } },
  { id: 'rd-off', name: 'Off', protocol: 'ssh', enabled: false, ssh: { host: 'off' }, wsl: { distro: '' } },
]

function setup(t) {
  const home = mkdtempSync(join(tmpdir(), 'rd-picker-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))

  class FakePicker {
    constructor() {
      this.home = home
    }

    capability() {
      const homePath = this.home
      return {
        kind: 'browse',
        list: async (path) => (path === undefined || path === ''
          ? { path: homePath, home: homePath, crumbs: [], entries: [{ name: 'documents', path: join(homePath, 'documents'), hidden: false }], truncated: false }
          : { path, home: '', crumbs: [], entries: [], truncated: false }),
        createDirectory: async (parent, name) => join(parent, name),
      }
    }
  }

  const service = Object.create(FakePicker.prototype)
  service.home = home
  const store = {
    list: async () => DEVICES,
    get: async (id) => DEVICES.find((device) => device.id === id),
  }
  const calls = []
  const tree = { '/home/me': ['app', 'docs'], '/home/me/app': ['src'] }
  const runner = {
    async runDevice(device, script) {
      calls.push({ device: device.id, script })
      const match = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d/u.exec(script)
      if (match === null) return { ok: true, code: 0, stdout: '/home/me\n', stderr: '' }
      const path = Buffer.from(match[1], 'base64').toString('utf8')
      return { ok: true, code: 0, stdout: listingStdout(path, tree[path] ?? []), stderr: '' }
    },
  }
  const config = {
    mountHome: home,
    mountRootName: '.dsh-remote-dev',
    listTimeoutMs: 1000,
    maxListEntries: 50,
    fileTimeoutMs: 1000,
  }
  const restore = patchDirectoryPicker(service, { store, runner, config })
  return { home, service, calls, restore, config }
}

test('home listing lists the devices directly, without a wrapper row', async (t) => {
  const { home, service } = setup(t)
  const listing = await service.capability().list(undefined)
  assert.deepEqual(listing.entries.slice(0, 2).map((entry) => entry.name), ['Alpha', 'Beta'])
  assert.equal(listing.entries[0].path, join(home, '.dsh-remote-dev', 'rd-one', 'home', 'me'))
  assert.equal(listing.entries[2].name, 'documents')
  assert.ok(!listing.entries.some((entry) => entry.name === DEVICES_ENTRY_NAME))
})

test('the device tree root lists enabled devices only', async (t) => {
  const { home, service } = setup(t)
  const treeRoot = join(home, '.dsh-remote-dev')
  const listing = await service.capability().list(treeRoot)
  assert.deepEqual(listing.entries.map((entry) => entry.name), ['Alpha', 'Beta'])
  for (const entry of listing.entries) assert.ok(existsSync(entry.path))
})

test('a device row opens the remote HOME and lists it as mirrored dirs', async (t) => {
  const { home, service, calls } = setup(t)
  const homeMirror = join(home, '.dsh-remote-dev', 'rd-one', 'home', 'me')
  const appMirror = join(homeMirror, 'app')
  const treeRoot = join(home, '.dsh-remote-dev')
  const tree = await service.capability().list(undefined)
  const alpha = tree.entries.find((entry) => entry.name === 'Alpha')
  assert.equal(alpha.path, homeMirror)
  // The raw tree root still lists the devices for direct navigation.
  const raw = await service.capability().list(treeRoot)
  assert.deepEqual(raw.entries.map((entry) => entry.name), ['Alpha', 'Beta'])
  const listing = await service.capability().list(alpha.path)
  assert.ok(existsSync(appMirror))
  assert.deepEqual(listing.entries.map((entry) => entry.name), ['app', 'docs'])
  assert.equal(listing.entries[0].path, appMirror)
  assert.deepEqual(listing.crumbs.map((crumb) => crumb.name), ['Alpha'])
  assert.equal(calls[0].device, 'rd-one')
})

test('a nested level lists that remote folder and carries home-relative crumbs', async (t) => {
  const { home, service } = setup(t)
  const appMirror = join(home, '.dsh-remote-dev', 'rd-one', 'home', 'me', 'app')
  const listing = await service.capability().list(appMirror)
  assert.deepEqual(listing.entries.map((entry) => entry.name), ['src'])
  assert.equal(listing.crumbs[0].name, 'Alpha')
  assert.equal(listing.crumbs.at(-1).name, 'app')
  assert.equal(listing.crumbs.at(-1).path, appMirror)
})

test('createDirectory creates the folder remotely and mirrors it', async (t) => {
  const { home, service, calls } = setup(t)
  const appMirror = join(home, '.dsh-remote-dev', 'rd-one', 'home', 'me', 'app')
  const created = await service.capability().createDirectory(appMirror, 'newdir')
  assert.equal(created, join(appMirror, 'newdir'))
  assert.ok(existsSync(created))
  const mkdirCall = calls.at(-1)
  assert.match(mkdirCall.script, /mkdir -p --/u)
  assert.ok(Buffer.from(/printf %s '([A-Za-z0-9+/=]+)'/u.exec(mkdirCall.script)[1], 'base64').toString('utf8').endsWith('/home/me/app/newdir'))
})

test('a disabled device is rejected with a settings hint', async (t) => {
  const { home, service } = setup(t)
  await assert.rejects(
    service.capability().list(join(home, '.dsh-remote-dev', 'rd-off')),
    /disabled in Settings/u,
  )
})

test('restoring leaves the original capability in place', async (t) => {
  const { home, service, restore } = setup(t)
  restore()
  const listing = await service.capability().list(undefined)
  assert.equal(listing.entries[0].name, 'documents')
  assert.equal(listing.entries.length, 1)
  assert.ok(!listing.entries.some((entry) => entry.name === 'Alpha'))
})

test('mountBrowsePicker composes the in-app backend and dialog entries', async () => {
  const created = []
  const removed = []
  const store = {}
  const loader = {
    store,
    async create({ name }) {
      created.push(name)
      const id = 'entry:' + name
      store[id] = true
      return id
    },
    async remove(id) {
      removed.push(id)
    },
  }
  const unmount = await mountBrowsePicker(loader)
  assert.deepEqual(created, [
    '@deepseek-ai/dsh-host-directory-picker-browse',
    '@deepseek-ai/dsh-client-ui-directory-picker-browse',
  ])
  await unmount()
  assert.deepEqual(removed, ['entry:@deepseek-ai/dsh-client-ui-directory-picker-browse', 'entry:@deepseek-ai/dsh-host-directory-picker-browse'])
})

test('mountBrowsePicker cleans up when the dialog entry fails', async () => {
  const removed = []
  const store = {}
  const loader = {
    store,
    async create({ name }) {
      if (name.includes('client-ui')) throw new Error('missing dialog')
      const id = 'entry:' + name
      store[id] = true
      return id
    },
    async remove(id) {
      removed.push(id)
    },
  }
  await assert.rejects(mountBrowsePicker(loader), /missing dialog/u)
  assert.deepEqual(removed, ['entry:@deepseek-ai/dsh-host-directory-picker-browse'])
})
