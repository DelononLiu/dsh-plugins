import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseSshConfig, readSshConfigHosts, sshConfigPath } from '../src/ssh-config.js'

const SAMPLE = `
Host box
  HostName box.example.com
  Port 2222
  IdentityFile ~/.ssh/box_key

Host wsl-openEuler
  HostName 127.0.0.1
  User long2015
  IdentityFile C:\\Users\\me\\.ssh\\id_rsa
  ProxyJump jump

Host *.internal !secret.internal
  User ops

Host wsl-openEuler
  Port 9999

Host *
  User defaultuser
  Port 2200
  ServerAliveInterval 30
`

test('parses concrete hosts with first-match semantics', () => {
  const { hosts } = parseSshConfig(SAMPLE)
  const names = hosts.map((host) => host.alias)
  assert.deepEqual(names, ['box', 'wsl-openEuler'])
  const box = hosts.find((host) => host.alias === 'box')
  assert.equal(box.hostname, 'box.example.com')
  assert.equal(box.port, '2222')
  assert.equal(box.identityFile, '~/.ssh/box_key')
  assert.equal(box.user, 'defaultuser')

  const wsl = hosts.find((host) => host.alias === 'wsl-openEuler')
  assert.equal(wsl.hostname, '127.0.0.1')
  assert.equal(wsl.user, 'long2015')
  assert.equal(wsl.proxyJump, 'jump')
  // A later matching block contributes keywords the earlier one left unset,
  // and the trailing `Host *` cannot override a value already obtained.
  assert.equal(wsl.port, '9999')
})

test('wildcard and negated patterns are not offered as hosts', () => {
  const { hosts } = parseSshConfig(SAMPLE)
  assert.equal(hosts.some((host) => host.alias.includes('*')), false)
  assert.equal(hosts.some((host) => host.alias.startsWith('!')), false)
})

test('quoted values are unquoted and inline spacing is tolerated', () => {
  const { hosts } = parseSshConfig('Host q\n  HostName="quoted.example.com"\n  User = "me"\n')
  assert.equal(hosts[0].hostname, 'quoted.example.com')
  assert.equal(hosts[0].user, 'me')
})

test('Include files are expanded in place', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rd-ssh-'))
  try {
    await mkdir(join(dir, 'conf.d'), { recursive: true })
    await writeFile(join(dir, 'conf.d', 'extra'), 'Host included\n  HostName inc.example.com\n')
    await writeFile(join(dir, 'config'), 'Include conf.d/extra\nHost main\n  HostName main.example.com\n')
    const listed = await readSshConfigHosts({ file: join(dir, 'config') })
    assert.deepEqual(listed.hosts.map((host) => host.alias), ['included', 'main'])
    assert.equal(listed.hosts[0].hostname, 'inc.example.com')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a wildcard include is skipped and reported', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rd-ssh-'))
  try {
    await writeFile(join(dir, 'config'), 'Include conf.d/*\nHost main\n  HostName main.example.com\n')
    const listed = await readSshConfigHosts({ file: join(dir, 'config') })
    assert.deepEqual(listed.hosts.map((host) => host.alias), ['main'])
    assert.deepEqual(listed.skippedIncludes, ['conf.d/*'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('a missing config is reported as absent, not an error', async () => {
  const listed = await readSshConfigHosts({ file: '/nonexistent/rd-ssh-config' })
  assert.equal(listed.exists, false)
  assert.deepEqual(listed.hosts, [])
})

test('sshConfigPath honours DSH_SSH_CONFIG and the home directory', () => {
  assert.equal(sshConfigPath({}, '/home/me'), '/home/me/.ssh/config')
  assert.equal(sshConfigPath({ DSH_SSH_CONFIG: '/custom/ssh' }, '/home/me'), '/custom/ssh')
  assert.equal(sshConfigPath({ DSH_SSH_CONFIG: '   ' }, '/home/me'), '/home/me/.ssh/config')
})
