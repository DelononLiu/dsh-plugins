import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  keyNeedsPassphrase,
  parseSshG,
  parseTarget,
  resolveEndpoint,
  agentOf,
} from '../../src/transport/endpoint.js'

/** Encode an `openssh-key-v1` envelope with one cipher name. */
function opensshKey(cipher) {
  const magic = Buffer.from('openssh-key-v1\u0000', 'binary')
  const name = Buffer.from(cipher, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(name.length, 0)
  const body = Buffer.concat([magic, length, name, Buffer.from('cipher-bytes')])
  return '-----BEGIN OPENSSH PRIVATE KEY-----\n'
    + body.toString('base64').match(/.{1,70}/gu).join('\n')
    + '\n-----END OPENSSH PRIVATE KEY-----\n'
}

const SSH_G = [
  'host wsl-openeuler',
  'hostname 127.0.0.1',
  'user long2015',
  'port 22',
  'identityfile ~/.ssh/id_rsa',
  'identityfile ~/.ssh/id_ed25519',
  'identitiesonly yes',
  'stricthostkeychecking accept-new',
  'userknownhostsfile ~/.ssh/known_hosts',
  'proxyjump none',
  'proxycommand none',
].join('\n')

test('parses ssh -G output into keyword lists', () => {
  const fields = parseSshG(SSH_G)
  assert.equal(fields.get('hostname')[0], '127.0.0.1')
  assert.deepEqual(fields.get('identityfile'), ['~/.ssh/id_rsa', '~/.ssh/id_ed25519'])
})

test('splits user@host and host:port targets', () => {
  assert.deepEqual(parseTarget('wsl-openEuler'), { user: '', host: 'wsl-openEuler', port: undefined })
  assert.deepEqual(parseTarget('me@box'), { user: 'me', host: 'box', port: undefined })
  assert.deepEqual(parseTarget('me@box:2222'), { user: 'me', host: 'box', port: 2222 })
  assert.deepEqual(parseTarget('[fe80::1]:22'), { user: '', host: 'fe80::1', port: 22 })
})

test('detects passphrase-protected keys', () => {
  assert.equal(keyNeedsPassphrase(opensshKey('none')), false)
  assert.equal(keyNeedsPassphrase(opensshKey('aes256-ctr')), true)
  assert.equal(keyNeedsPassphrase('-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n'), true)
  assert.equal(keyNeedsPassphrase(''), true)
})

test('resolves an endpoint through ssh -G with device overrides', async () => {
  const files = {
    '/home/me/.ssh/id_rsa': opensshKey('none'),
  }
  const endpoint = await resolveEndpoint({
    id: 'rd-1',
    ssh: { host: 'wsl-openEuler', port: '2222', identity: '', proxyJump: '' },
  }, {
    home: '/home/me',
    env: { SSH_AUTH_SOCK: '/tmp/agent.sock' },
    exists: (path) => files[path] !== undefined,
    readFile: (path) => files[path],
    cache: new Map(),
    runArgv: async (argv) => {
      assert.deepEqual(argv, ['ssh', '-G', 'wsl-openEuler'])
      return { ok: true, stdout: SSH_G }
    },
  })
  assert.equal(endpoint.host, '127.0.0.1')
  assert.equal(endpoint.port, 2222, 'the device port wins over ssh -G')
  assert.equal(endpoint.user, 'long2015')
  assert.equal(endpoint.agent, '/tmp/agent.sock')
  assert.equal(endpoint.strictHostKeyChecking, 'accept-new')
  assert.equal(endpoint.source, 'ssh -G')
  assert.deepEqual(endpoint.unsupported, [])
  assert.equal(endpoint.keys.length, 1)
  assert.equal(endpoint.keys[0].encrypted, false)
})

test('falls back to the device fields when ssh is missing', async () => {
  const endpoint = await resolveEndpoint({ id: 'rd-2', ssh: { host: 'me@box', port: '' } }, {
    home: '/home/me',
    env: {},
    exists: () => false,
    readFile: () => '',
    cache: new Map(),
    runArgv: async () => ({ ok: false, missing: true, stdout: '' }),
  })
  assert.equal(endpoint.host, 'box')
  assert.equal(endpoint.user, 'me')
  assert.equal(endpoint.port, 22)
  assert.equal(endpoint.source, 'device')
  assert.ok(endpoint.unsupported.includes('no-credentials'))
})

test('marks jump hosts and proxy commands as ssh2-unsupported', async () => {
  const endpoint = await resolveEndpoint({ id: 'rd-3', ssh: { host: 'box' } }, {
    home: '/home/me',
    env: { SSH_AUTH_SOCK: '/tmp/agent.sock' },
    exists: () => false,
    cache: new Map(),
    runArgv: async () => ({ ok: true, stdout: 'hostname box\nuser me\nport 22\nproxyjump jump.example\n' }),
  })
  assert.ok(endpoint.unsupported.includes('ProxyJump'))
  assert.equal(agentOf({ SSH_AUTH_SOCK: '/tmp/s' }), '/tmp/s')
})

test('reuses a resolved endpoint until the cache entry ages out', async () => {
  const cache = new Map()
  let calls = 0
  let clock = 1_000
  const options = {
    home: '/home/me',
    env: { SSH_AUTH_SOCK: '/tmp/agent.sock' },
    exists: () => false,
    cache,
    now: () => clock,
    runArgv: async () => {
      calls += 1
      return { ok: true, stdout: 'hostname box\n' }
    },
  }
  await resolveEndpoint({ id: 'rd-4', ssh: { host: 'box' } }, options)
  await resolveEndpoint({ id: 'rd-4', ssh: { host: 'box' } }, options)
  assert.equal(calls, 1)
  clock += 60_000
  await resolveEndpoint({ id: 'rd-4', ssh: { host: 'box' } }, options)
  assert.equal(calls, 2)
})
