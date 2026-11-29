/**
 * Remote-dev transport: mount recognition, device lookup, and the argument
 * vectors used for SSH (one pre-quoted remote command) and WSL (direct argv).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildRemoteArgv, buildRemoteGitArgv, configureRemoteGit, hostMountPath,
  readRemoteDevices, remoteDevMountOf,
} from '../src/remote-git.js'

const SSH_DEVICE = {
  id: 'rd-ssh', name: 'Box', protocol: 'ssh', enabled: true,
  ssh: { host: 'wsl-openEuler', port: '2222', identity: '', proxyJump: '' },
  wsl: { distro: '', user: '' },
}

const WSL_DEVICE = {
  id: 'rd-wsl', name: 'WSL', protocol: 'wsl', enabled: true,
  ssh: { host: '', port: '', identity: '', proxyJump: '' },
  wsl: { distro: 'Ubuntu', user: '' },
}

function setupHome(t) {
  const root = mkdtempSync(join(tmpdir(), 'sc-remote-git-'))
  const dshHome = join(root, '.dsh')
  mkdirSync(join(dshHome, 'remote-dev'), { recursive: true })
  writeFileSync(join(dshHome, 'remote-dev', 'devices.json'), JSON.stringify({
    version: 1,
    devices: [SSH_DEVICE, WSL_DEVICE],
  }, null, 2))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  configureRemoteGit({ mountHome: root, mountRootName: '.dsh-remote-dev' })
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    configureRemoteGit({})
    rmSync(root, { recursive: true, force: true })
  })
  return root
}

test('a mount path resolves its device and remote path', (t) => {
  const root = setupHome(t)
  const cwd = join(root, '.dsh-remote-dev', 'rd-ssh', 'home', 'me', 'Code', 'a%3Ab')
  assert.deepEqual(remoteDevMountOf(cwd), {
    deviceId: 'rd-ssh',
    remotePath: '/home/me/Code/a:b',
    device: readRemoteDevices()[0],
  })
})

test('paths outside the mount tree are not mounts', (t) => {
  setupHome(t)
  assert.equal(remoteDevMountOf('/tmp/whatever'), undefined)
})

test('hostMountPath round-trips a remote POSIX path', (t) => {
  const root = setupHome(t)
  const mount = hostMountPath('rd-ssh', '/home/me/a:b/c')
  assert.equal(mount, join(root, '.dsh-remote-dev', 'rd-ssh', 'home', 'me', 'a%3Ab', 'c'))
  assert.equal(remoteDevMountOf(mount)?.remotePath, '/home/me/a:b/c')
})

test('an SSH git invocation quotes the remote command as one string', () => {
  const invocation = buildRemoteGitArgv(SSH_DEVICE, '/tmp/a b', ['commit', '-m', "it's ok"])
  assert.equal(invocation.command, 'ssh')
  assert.deepEqual(invocation.args.slice(-2), [
    '--',
    "'git' '-C' '/tmp/a b' 'commit' '-m' 'it'\\''s ok'",
  ])
  assert.equal(invocation.args[0], '-o')
  assert.ok(invocation.args.includes('-p'))
  assert.ok(invocation.args.includes('2222'))
})

test('a WSL git invocation keeps separate argv entries', () => {
  const invocation = buildRemoteGitArgv(WSL_DEVICE, '/tmp/a b', ['status'])
  assert.match(invocation.command, /wsl\.exe$/u)
  assert.deepEqual(invocation.args, ['-d', 'Ubuntu', '-e', 'git', '-C', '/tmp/a b', 'status'])
})

test('a device without a host is rejected with a clear message', () => {
  assert.throws(
    () => buildRemoteArgv({ id: 'x', name: 'Broken', protocol: 'ssh', ssh: { host: '' } }, 'git', []),
    /has no SSH host/u,
  )
})