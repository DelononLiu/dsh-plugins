import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDeviceStore, DEVICE_FILE_VERSION, normalizeDevice, resolveDeviceFile } from '../src/devices.js'

async function makeStore() {
  const dir = await mkdtemp(join(tmpdir(), 'rd-store-'))
  const file = join(dir, 'remote-dev', 'devices.json')
  return { dir, file, store: createDeviceStore({ file }) }
}

test('resolveDeviceFile prefers config, then DSH_HOME, then ~/.dsh', () => {
  assert.equal(resolveDeviceFile({ dataFile: '/tmp/x.json' }, {}, '/home/me'), '/tmp/x.json')
  assert.equal(resolveDeviceFile({}, { DSH_HOME: '/custom/home' }, '/home/me'), '/custom/home/remote-dev/devices.json')
  assert.equal(resolveDeviceFile({}, { DSH_HOME: '   ' }, '/home/me'), '/home/me/.dsh/remote-dev/devices.json')
  assert.equal(resolveDeviceFile({}, {}, '/home/me'), '/home/me/.dsh/remote-dev/devices.json')
})

test('store starts empty and persists one device atomically', async () => {
  const { dir, file, store } = await makeStore()
  try {
    assert.deepEqual(await store.list(), [])
    const saved = await store.upsert({
      name: 'openEuler',
      protocol: 'wsl',
      wsl: { distro: 'openEuler', user: '' },
    })
    assert.match(saved.id, /^rd-[0-9a-f]{12}$/)
    assert.equal(saved.enabled, true)
    const raw = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(raw.version, DEVICE_FILE_VERSION)
    assert.equal(raw.devices.length, 1)
    assert.equal(raw.devices[0].name, 'openEuler')
    // createdAt survives an update; updatedAt moves.
    const updated = await store.upsert({ ...saved, name: 'openEuler Dev' })
    assert.equal(updated.createdAt, saved.createdAt)
    assert.equal((await store.get(saved.id)).name, 'openEuler Dev')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('store survives a reload and deletes', async () => {
  const { dir, store } = await makeStore()
  try {
    const saved = await store.upsert({ name: 'ssh box', protocol: 'ssh', ssh: { host: 'box' } })
    const second = createDeviceStore({ file: store.file })
    assert.equal((await second.list()).length, 1)
    assert.equal(await second.remove(saved.id), true)
    assert.equal(await second.remove(saved.id), false)
    assert.deepEqual(await second.list(), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('normalizeDevice validates every field it stores', () => {
  assert.throws(() => normalizeDevice({ name: '', protocol: 'ssh', ssh: { host: 'h' } }), /device.name/)
  assert.throws(() => normalizeDevice({ name: 'x', protocol: 'ftp' }), /device.protocol/)
  assert.throws(() => normalizeDevice({ name: 'x', protocol: 'ssh', ssh: { host: '' } }), /ssh.host/)
  assert.throws(() => normalizeDevice({ name: 'x', protocol: 'ssh', ssh: { host: 'h', port: 'abc' } }), /ssh.port/)
  assert.throws(() => normalizeDevice({ name: 'x', protocol: 'ssh', ssh: { host: 'h', port: '70000' } }), /ssh.port/)
  assert.throws(() => normalizeDevice({ name: 'x', protocol: 'wsl', wsl: { distro: 'bad name' } }), /wsl.distro/)
  assert.throws(() => normalizeDevice({ name: 'x', protocol: 'wsl', defaultPath: 'relative' }), /defaultPath/)
  assert.throws(() => normalizeDevice({ name: 'x', protocol: 'wsl', defaultPath: '/a\nb' }), /defaultPath/)
  const ok = normalizeDevice({
    name: '  dev  ',
    protocol: 'ssh',
    enabled: false,
    defaultPath: '/srv/app',
    ssh: { host: 'me@box', port: '2222', identity: '/home/me/.ssh/id_ed25519', proxyJump: 'jump' },
  })
  assert.equal(ok.name, 'dev')
  assert.equal(ok.enabled, false)
  assert.equal(ok.ssh.port, '2222')
  assert.equal(ok.defaultPath, '/srv/app')
})

test('a corrupted device file is reported, not silently emptied', async () => {
  const { dir, file, store } = await makeStore()
  try {
    await mkdir(join(dir, 'remote-dev'), { recursive: true })
    await writeFile(file, '{ nope')
    await assert.rejects(store.list())
    await writeFile(file, JSON.stringify({ version: 99, devices: [] }))
    await assert.rejects(store.list(), /unsupported device file version/)
    await writeFile(file, JSON.stringify({ version: 1, devices: [{ name: 'x' }] }))
    await assert.rejects(store.list(), /device.id is missing/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('concurrent saves serialize into one valid file', async () => {
  const { dir, store } = await makeStore()
  try {
    const saves = []
    for (let index = 0; index < 8; index += 1) {
      saves.push(store.upsert({ name: 'dev' + String(index), protocol: 'wsl' }))
    }
    await Promise.all(saves)
    assert.equal((await store.list()).length, 8)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('transport defaults to auto and rejects unknown modes', () => {
  const device = normalizeDevice({ name: 'box', protocol: 'ssh', ssh: { host: 'box' } })
  assert.equal(device.transport, 'auto')
  assert.equal(
    normalizeDevice({ name: 'box', protocol: 'ssh', ssh: { host: 'box' }, transport: 'ssh2' }).transport,
    'ssh2',
  )
  assert.equal(
    normalizeDevice({ name: 'box', protocol: 'ssh', ssh: { host: 'box' }, transport: 'system' }).transport,
    'system',
  )
  assert.throws(
    () => normalizeDevice({ name: 'box', protocol: 'ssh', ssh: { host: 'box' }, transport: 'telnet' }),
    /device.transport/,
  )
})
