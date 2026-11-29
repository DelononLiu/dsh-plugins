/**
 * Legacy bridge compatibility: workspaces recorded by the retired
 * `dsh-ssh-bridge` / `dsh-wsl-bridge` must still resolve to a device, so the
 * sessions that recorded preset `ssh` / `wsl` keep working after the bridges
 * are replaced by this package.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { bridgeTargetName, legacyMountOf } from '../src/mount.js'
import { deviceForLegacyMount, resolveWorldContext } from '../src/world-paths.js'

const WINDOWS_HOME = 'C:\\Users\\me'
const SSH_CWD = 'C:\\Users\\me\\.dsh-ssh\\ssh-wsl-openEuler\\home\\long2015\\Code\\dsh-plugins'

/** One SSH device profile as the store returns it. */
function sshDevice(overrides = {}) {
  return {
    id: 'rd-wsl-openeuler',
    name: 'WSL openEuler',
    protocol: 'ssh',
    enabled: true,
    defaultPath: '/home/long2015/Code/dsh-plugins',
    ssh: { host: 'wsl-openEuler', port: '', identity: '', proxyJump: '' },
    wsl: { distro: '', user: '' },
    ...overrides,
  }
}

test('a legacy SSH mount path maps back to its target and remote path', () => {
  assert.deepEqual(legacyMountOf(SSH_CWD, { home: WINDOWS_HOME }), {
    protocol: 'ssh',
    target: 'wsl-openEuler',
    remotePath: '/home/long2015/Code/dsh-plugins',
  })
})

test('legacy mount paths accept forward slashes and trailing separators', () => {
  const forward = 'C:/Users/me/.dsh-ssh/ssh-box/srv/app/'
  assert.deepEqual(legacyMountOf(forward, { home: WINDOWS_HOME }), {
    protocol: 'ssh',
    target: 'box',
    remotePath: '/srv/app',
  })
})

test('percent-encoded legacy segments decode back to the remote name', () => {
  const cwd = 'C:\\Users\\me\\.dsh-ssh\\ssh-box\\home\\me\\a%3Ab'
  const legacy = legacyMountOf(cwd, { home: WINDOWS_HOME })
  assert.equal(legacy.remotePath, '/home/me/a:b')
})

test('the target root itself maps to the remote root', () => {
  const legacy = legacyMountOf('C:\\Users\\me\\.dsh-ssh\\ssh-box', { home: WINDOWS_HOME })
  assert.deepEqual(legacy, { protocol: 'ssh', target: 'box', remotePath: '/' })
})

test('a legacy WSL UNC workspace keeps its distro and path', () => {
  assert.deepEqual(legacyMountOf('\\\\wsl.localhost\\openEuler-24.03\\home\\long2015\\Code\\x'), {
    protocol: 'wsl',
    distro: 'openEuler-24.03',
    remotePath: '/home/long2015/Code/x',
  })
})

test('paths outside both legacy roots are ignored', () => {
  assert.equal(legacyMountOf('C:\\Users\\me\\Documents\\x', { home: WINDOWS_HOME }), undefined)
  assert.equal(legacyMountOf('', { home: WINDOWS_HOME }), undefined)
})

test('the bridge sanitizes an SSH target the same way in both packages', () => {
  assert.equal(bridgeTargetName('wsl-openEuler'), 'wsl-openEuler')
  assert.equal(bridgeTargetName('me@box:2200'), 'me_box_2200')
})

test('deviceForLegacyMount matches by host, user@host, name and distro', () => {
  const legacy = { protocol: 'ssh', target: 'wsl-openEuler', remotePath: '/srv' }
  assert.equal(deviceForLegacyMount([sshDevice()], legacy)?.id, 'rd-wsl-openeuler')
  assert.equal(
    deviceForLegacyMount([sshDevice({ ssh: { host: 'me@wsl-openEuler' } })], legacy)?.id,
    'rd-wsl-openeuler',
  )
  assert.equal(
    deviceForLegacyMount([sshDevice({ ssh: { host: 'other' }, name: 'wsl-openEuler' })], legacy)?.id,
    'rd-wsl-openeuler',
  )
  assert.equal(deviceForLegacyMount([], legacy), undefined)

  const wslLegacy = { protocol: 'wsl', distro: 'openEuler-24.03', remotePath: '/srv' }
  const wslDevice = sshDevice({ id: 'rd-wsl-distro', protocol: 'wsl', ssh: { host: '' }, wsl: { distro: 'openEuler-24.03', user: '' } })
  assert.equal(deviceForLegacyMount([wslDevice], wslLegacy)?.id, 'rd-wsl-distro')
  // An empty distro means "the default distribution", which owns any WSL mount.
  assert.equal(
    deviceForLegacyMount([{ ...wslDevice, wsl: { distro: '', user: '' } }], wslLegacy)?.id,
    'rd-wsl-distro',
  )
})

test('resolveWorldContext adopts a legacy mount cwd as the remote workspace', async () => {
  const store = {
    list: async () => [sshDevice()],
    get: async () => undefined,
  }
  const context = await resolveWorldContext(store, { device: '', mountHome: WINDOWS_HOME }, {
    agent: { session: { header: { cwd: SSH_CWD } } },
  })
  assert.equal(context.device.id, 'rd-wsl-openeuler')
  assert.equal(context.remoteWorkspace, '/home/long2015/Code/dsh-plugins')
  assert.equal(context.legacy, true)
})

test('resolveWorldContext explains a legacy mount with no matching device', async () => {
  const store = { list: async () => [], get: async () => undefined }
  await assert.rejects(
    resolveWorldContext(store, { device: '', mountHome: WINDOWS_HOME }, { agent: { session: { header: { cwd: SSH_CWD } } } }),
    /retired ssh bridge/,
  )
})

test('resolveWorldContext rejects a disabled device behind a legacy mount', async () => {
  const store = { list: async () => [sshDevice({ enabled: false })], get: async () => undefined }
  await assert.rejects(
    resolveWorldContext(store, { device: '', mountHome: WINDOWS_HOME }, { agent: { session: { header: { cwd: SSH_CWD } } } }),
    /disabled in Settings/,
  )
})
