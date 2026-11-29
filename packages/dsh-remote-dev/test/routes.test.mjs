import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createDeviceStore } from '../src/devices.js'
import { createRoute, ROUTE_PATH } from '../src/routes.js'

/**
 * One mock response that resolves its status + JSON body on end().
 */
function makeRes() {
  let resolve
  const done = new Promise((settle) => { resolve = settle })
  const res = {
    status: 0,
    headers: {},
    headersSent: false,
    writeHead(status, headers) {
      res.status = status
      res.headers = headers ?? {}
      res.headersSent = true
    },
    end(payload) {
      let body = null
      try {
        body = payload === undefined ? null : JSON.parse(payload)
      } catch {
        body = payload
      }
      resolve({ status: res.status, body })
    },
    done,
  }
  return res
}

/**
 * One mock request; a JSON body makes it an async iterable like a real stream.
 */
function makeReq({ method = 'GET', url = '/', body, remote = '127.0.0.1' } = {}) {
  const req = {
    method,
    url,
    socket: { remoteAddress: remote },
    connection: { remoteAddress: remote },
  }
  if (body !== undefined) {
    req[Symbol.asyncIterator] = async function* iterate() {
      yield Buffer.from(JSON.stringify(body))
    }
  }
  return req
}

function b64(text) {
  return Buffer.from(text, 'utf8').toString('base64')
}

function listStdout(dir) {
  return [
    '__RD_PATH__' + b64(dir),
    '__RD_HOME__' + b64('/home/me'),
    '__RD_USER__' + b64('me'),
    '__RD_ENTRY__file\t12\t1700000000\t' + b64('notes.md'),
    '__RD_ENTRY__dir\t0\t1700000000\t' + b64('src'),
  ].join('\n') + '\n'
}

async function makeFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'rd-routes-'))
  const store = createDeviceStore({ file: join(dir, 'devices.json') })
  const devices = []
  const runner = {
    calls: [],
    async availability() {
      return { ssh: true, wsl: true, platform: 'win32' }
    },
    async runArgv(argv) {
      if (argv[0] === 'ssh' && argv[1] === '-G') {
        return {
          ok: true,
          code: 0,
          stdout: 'hostname box.example.com\nuser long2015\nport 22\nidentityfile ~/.ssh/id_rsa\n',
          stderr: '',
        }
      }
      return { ok: false, code: -1, stdout: '', stderr: 'unavailable' }
    },
    async runDevice(device, script, options) {
      runner.calls.push({ device, script, options })
      if (script.includes('__RD_UNAME__')) {
        return {
          ok: true,
          code: 0,
          stdout: ['__RD_USER__' + b64('me'), '__RD_HOST__' + b64('box'), '__RD_HOME__' + b64('/home/me'), '__RD_UNAME__' + b64('Linux x86_64'), '__RD_SHELL__' + b64('/bin/bash')].join('\n'),
          stderr: '',
        }
      }
      if (script.includes('__RD_SIZE__')) {
        return { ok: true, code: 0, stdout: '__RD_SIZE__12\n' + b64('hello world\n'), stderr: '' }
      }
      return { ok: true, code: 0, stdout: listStdout('/home/me'), stderr: '' }
    },
  }
  const config = { maxListEntries: 100, maxPreviewBytes: 1024, listTimeoutMs: 1000, readTimeoutMs: 1000, probeTimeoutMs: 1000 }
  const route = createRoute({ store, runner, config })
  const saved = await store.upsert({ name: 'box', protocol: 'ssh', ssh: { host: 'me@box' } })
  devices.push(saved)
  return { dir, route, store, runner, config, device: saved }
}

async function call(route, options) {
  const res = makeRes()
  route.handler(makeReq(options), res)
  return res.done
}

test('GET /devices returns profiles and capabilities', async () => {
  const fixture = await makeFixture()
  try {
    const result = await call(fixture.route, { url: ROUTE_PATH + '/devices' })
    assert.equal(result.status, 200)
    assert.equal(result.body.ok, true)
    assert.equal(result.body.devices.length, 1)
    assert.equal(result.body.devices[0].name, 'box')
    assert.deepEqual(result.body.capabilities, { ssh: true, wsl: true, platform: 'win32' })
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('POST save persists, delete removes, and test probes a draft', async () => {
  const fixture = await makeFixture()
  try {
    const saved = await call(fixture.route, {
      method: 'POST',
      url: ROUTE_PATH + '/devices/op',
      body: { action: 'save', device: { name: 'wsl box', protocol: 'wsl', wsl: { distro: 'Ubuntu' } } },
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.ok, true)
    assert.equal(saved.body.device.name, 'wsl box')

    const tested = await call(fixture.route, {
      method: 'POST',
      url: ROUTE_PATH + '/devices/op',
      body: { action: 'test', device: { name: 'draft', protocol: 'ssh', ssh: { host: 'box' } } },
    })
    assert.equal(tested.status, 200)
    assert.equal(tested.body.ok, true)
    assert.equal(tested.body.info.user, 'me')
    assert.equal(tested.body.info.host, 'box')
    assert.equal(tested.body.effective.hostname, 'box.example.com')
    assert.equal(tested.body.effective.user, 'long2015')
    assert.equal(tested.body.effective.port, '22')

    const deleted = await call(fixture.route, {
      method: 'POST',
      url: ROUTE_PATH + '/devices/op',
      body: { action: 'delete', id: fixture.device.id },
    })
    assert.equal(deleted.status, 200)
    assert.equal(deleted.body.ok, true)
    assert.deepEqual(await fixture.store.list(), [{ ...saved.body.device, name: 'wsl box' }])
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('POST save reports validation errors as 400', async () => {
  const fixture = await makeFixture()
  try {
    const result = await call(fixture.route, {
      method: 'POST',
      url: ROUTE_PATH + '/devices/op',
      body: { action: 'save', device: { name: '', protocol: 'ssh' } },
    })
    assert.equal(result.status, 400)
    assert.equal(result.body.ok, false)
    assert.match(result.body.error, /device.name/)
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('POST /mount prepares a workspace through the injected mount service', async () => {
  const fixture = await makeFixture()
  try {
    const mounted = []
    const route = createRoute({
      store: fixture.store,
      runner: fixture.runner,
      config: fixture.config,
      mountWorkspace: async (device, remotePath) => {
        mounted.push({ device, remotePath })
        return { mountPath: '/mount/rd-box/home/me', workspaceId: 'ws-1', registered: true }
      },
    })
    const result = await call(route, {
      method: 'POST',
      url: ROUTE_PATH + '/mount',
      body: { device: fixture.device.id, path: '/home/me' },
    })
    assert.equal(result.status, 200)
    assert.equal(result.body.ok, true)
    assert.equal(result.body.mountPath, '/mount/rd-box/home/me')
    assert.equal(result.body.workspaceId, 'ws-1')
    assert.equal(result.body.registered, true)
    assert.equal(result.body.remotePath, '/home/me')
    assert.equal(mounted.length, 1)
    assert.equal(mounted[0].device.id, fixture.device.id)

    const relative = await call(route, {
      method: 'POST',
      url: ROUTE_PATH + '/mount',
      body: { device: fixture.device.id, path: 'relative/path' },
    })
    assert.equal(relative.status, 400)
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('POST /mount without a registry refuses with a readable error', async () => {
  const fixture = await makeFixture()
  try {
    const result = await call(fixture.route, {
      method: 'POST',
      url: ROUTE_PATH + '/mount',
      body: { device: fixture.device.id, path: '/home/me' },
    })
    assert.equal(result.status, 200)
    assert.equal(result.body.ok, false)
    assert.match(result.body.error, /workspace registry/)
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('GET /ssh-config lists importable hosts from the configured file', async () => {
  const fixture = await makeFixture()
  try {
    const configDir = await mkdtemp(join(tmpdir(), 'rd-sshcfg-'))
    const configFile = join(configDir, 'config')
    await writeFile(configFile, 'Host box\n  HostName box.example.com\n  User me\n')
    const route = createRoute({
      store: fixture.store,
      runner: fixture.runner,
      config: { ...fixture.config, sshConfigFile: configFile },
    })
    const result = await call(route, { url: ROUTE_PATH + '/ssh-config' })
    assert.equal(result.status, 200)
    assert.equal(result.body.ok, true)
    assert.equal(result.body.exists, true)
    assert.deepEqual(result.body.hosts.map((host) => host.alias), ['box'])
    assert.equal(result.body.hosts[0].hostname, 'box.example.com')
    await rm(configDir, { recursive: true, force: true })
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('GET /list parses a listing and carries the parent', async () => {
  const fixture = await makeFixture()
  try {
    const result = await call(fixture.route, {
      url: ROUTE_PATH + '/list?device=' + encodeURIComponent(fixture.device.id) + '&path=' + encodeURIComponent('/home/me'),
    })
    assert.equal(result.status, 200)
    assert.equal(result.body.ok, true)
    assert.equal(result.body.listing.path, '/home/me')
    assert.equal(result.body.listing.parent, '/home')
    assert.equal(result.body.listing.entries.length, 2)
    assert.equal(result.body.listing.entries[0].name, 'src')
    assert.equal(result.body.listing.entries[1].name, 'notes.md')
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('GET /list rejects a relative path and an unknown device', async () => {
  const fixture = await makeFixture()
  try {
    const badPath = await call(fixture.route, {
      url: ROUTE_PATH + '/list?device=' + encodeURIComponent(fixture.device.id) + '&path=relative',
    })
    assert.equal(badPath.status, 400)

    const unknown = await call(fixture.route, { url: ROUTE_PATH + '/list?device=rd-nope&path=%2Fhome' })
    assert.equal(unknown.status, 404)
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('GET /read returns bounded base64 and truncation', async () => {
  const fixture = await makeFixture()
  try {
    const result = await call(fixture.route, {
      url: ROUTE_PATH + '/read?device=' + encodeURIComponent(fixture.device.id) + '&path=' + encodeURIComponent('/home/me/notes.md'),
    })
    assert.equal(result.status, 200)
    assert.equal(result.body.ok, true)
    assert.equal(result.body.file.size, 12)
    assert.equal(Buffer.from(result.body.file.base64, 'base64').toString('utf8'), 'hello world\n')
    assert.equal(result.body.file.truncated, false)

    const truncated = await call(fixture.route, {
      url: ROUTE_PATH + '/read?device=' + encodeURIComponent(fixture.device.id) + '&path=%2Fhome%2Fme%2Fnotes.md&maxBytes=1',
    })
    assert.equal(truncated.body.file.truncated, true)
    // A client guess is clamped by config.maxPreviewBytes; the read uses the read deadline.
    assert.equal(fixture.runner.calls.at(-1).options.timeoutMs, fixture.config.readTimeoutMs)
    const tooLarge = await call(fixture.route, {
      url: ROUTE_PATH + '/read?device=' + encodeURIComponent(fixture.device.id) + '&path=%2Fhome%2Fme%2Fnotes.md&maxBytes=999999999',
    })
    assert.equal(tooLarge.body.file.truncated, false)
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('non-loopback requests are forbidden and wrong methods are rejected', async () => {
  const fixture = await makeFixture()
  try {
    const forbidden = await call(fixture.route, { url: ROUTE_PATH + '/devices', remote: '10.0.0.5' })
    assert.equal(forbidden.status, 403)

    const wrongMethod = await call(fixture.route, { method: 'POST', url: ROUTE_PATH + '/list', body: {} })
    assert.equal(wrongMethod.status, 405)
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})

test('a failed remote command is reported as ok:false with a readable error', async () => {
  const fixture = await makeFixture()
  try {
    fixture.runner.runDevice = async () => ({
      ok: false,
      code: 255,
      stdout: '',
      stderr: 'ssh: connect to host box port 22: Connection refused',
      timedOut: false,
      missing: false,
    })
    const result = await call(fixture.route, {
      url: ROUTE_PATH + '/list?device=' + encodeURIComponent(fixture.device.id),
    })
    assert.equal(result.status, 200)
    assert.equal(result.body.ok, false)
    assert.match(result.body.error, /Connection refused/)
  } finally {
    await rm(fixture.dir, { recursive: true, force: true })
  }
})
