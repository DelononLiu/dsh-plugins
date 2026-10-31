/**
 * Foundation tests for dsh-ssh-bridge: transport argv and mount mapping.
 * Run with `node --test test/`.
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildOneShotArgv, buildShellArgv, buildTerminalArgv, isSshTarget, quote, sshArgv,
} from '../src/ssh.js'
import {
  decodeSegment, encodeSegment, isMountPath, markerFor, mountRoot, mountToRemote, normalizeRemote,
  parseMarker, remoteToMount, targetDirName, targetRoot,
} from '../src/mount.js'

const HOME = 'C:\\Users\\me'
const MOUNT = { home: HOME }

test('SSH targets reject shell metacharacters', () => {
  assert.equal(isSshTarget('wsl-target'), true)
  assert.equal(isSshTarget('me@10.0.0.5'), true)
  assert.equal(isSshTarget('me@host:2222'), true)
  assert.equal(isSshTarget('a b'), false)
  assert.equal(isSshTarget('a;rm -rf /'), false)
  assert.equal(isSshTarget(''), false)
  assert.equal(isSshTarget(undefined), false)
})

test('quote survives embedded single quotes', () => {
  assert.equal(quote("a'b"), `'a'\\''b'`)
  assert.equal(quote('plain'), "'plain'")
})

test('sshArgv carries the batch/keepalive options and the endpoint facts', () => {
  const argv = sshArgv({ host: 'h', port: '2222', identity: 'C:\\key', proxyJump: 'jump', controlPath: 'C:\\cp' })
  assert.equal(argv[0], 'ssh')
  assert.equal(argv[1], '-T')
  assert.ok(argv.includes('BatchMode=yes'))
  assert.ok(argv.includes('ControlPersist=600'))
  assert.equal(argv[argv.indexOf('-p') + 1], '2222')
  assert.equal(argv[argv.indexOf('-i') + 1], 'C:\\key')
  assert.equal(argv[argv.indexOf('-J') + 1], 'jump')
  assert.ok(argv.includes('ControlPath=C:\\cp'))
  assert.equal(argv.at(-1), 'h')
})

test('sshArgv refuses a target that could inject shell text', () => {
  assert.throws(() => sshArgv({ host: 'h; rm -rf /' }), /invalid SSH target/u)
})

test('persistent shell reads frames from stdin of the remote login bash', () => {
  assert.deepEqual(buildShellArgv({ host: 'h' }).slice(-1), ['bash -l -s'])
})

test('one-shot command changes directory remotely before running the script', () => {
  const argv = buildOneShotArgv({ endpoint: { host: 'h' }, workdir: '/home/me', command: "echo 'hi'" })
  assert.equal(argv.at(-1), `cd -- '/home/me' || exit 1; exec bash -lc 'echo '\\''hi'\\'''`)
})

test('one-shot without a workdir runs the script directly', () => {
  const argv = buildOneShotArgv({ endpoint: { host: 'h' }, command: 'true' })
  assert.equal(argv.at(-1), "exec bash -lc 'true'")
})

test('terminal asks for a PTY and a login bash', () => {
  const argv = buildTerminalArgv({ endpoint: { host: 'h' }, workdir: '/srv/app' })
  assert.deepEqual(argv.slice(0, 2), ['ssh', '-t'])
  assert.equal(argv.at(-1), `cd -- '/srv/app' || exit 1; exec bash -l`)
})

test('mount root and per-target directory names', () => {
  assert.equal(mountRoot(MOUNT), 'C:\\Users\\me\\.dsh-ssh')
  assert.equal(targetDirName('wsl-target'), 'ssh-wsl-target')
  assert.equal(targetDirName('me@10.0.0.5:2222'), 'ssh-me_10.0.0.5_2222')
  assert.equal(targetRoot('wsl-target', MOUNT), 'C:\\Users\\me\\.dsh-ssh\\ssh-wsl-target')
})

test('remote paths mirror into the mount tree and back', () => {
  const local = remoteToMount('h', '/home/long2015/Code', MOUNT)
  assert.equal(local, 'C:\\Users\\me\\.dsh-ssh\\ssh-h\\home\\long2015\\Code')
  assert.equal(mountToRemote('h', local, MOUNT), '/home/long2015/Code')
  assert.equal(mountToRemote('h', targetRoot('h', MOUNT), MOUNT), '/')
  assert.equal(mountToRemote('h', 'C:\\Users\\me\\other', MOUNT), undefined)
  assert.equal(isMountPath('h', local, MOUNT), true)
  assert.equal(isMountPath('h', 'C:\\Users\\me\\other', MOUNT), false)
})

test('segments Windows forbids are encoded reversibly', () => {
  assert.equal(encodeSegment('a:b'), 'a%3Ab')
  assert.equal(encodeSegment('100%'), '100%25')
  assert.equal(decodeSegment('a%3Ab'), 'a:b')
  const local = remoteToMount('h', '/srv/a:b', MOUNT)
  assert.equal(local.endsWith('\\a%3Ab'), true)
  assert.equal(mountToRemote('h', local, MOUNT), '/srv/a:b')
})

test('mount paths tolerate forward slashes and trailing separators', () => {
  const local = remoteToMount('h', '/home/me', MOUNT)
  assert.equal(mountToRemote('h', local.replace(/\\/gu, '/'), MOUNT), '/home/me')
  assert.equal(mountToRemote('h', local + '\\', MOUNT), '/home/me')
})

test('normalizeRemote collapses dot segments', () => {
  assert.equal(normalizeRemote('/a/./b/../c/'), '/a/c')
  assert.equal(normalizeRemote(''), '/')
  assert.equal(normalizeRemote('rel/path'), 'rel/path')
})

test('marker round-trips and rejects unknown shapes', () => {
  assert.deepEqual(markerFor('h'), { kind: 'ssh', host: 'h' })
  assert.deepEqual(parseMarker({ kind: 'ssh', host: 'h' }), { kind: 'ssh', host: 'h' })
  assert.equal(parseMarker({ kind: 'wsl', host: 'h' }), undefined)
  assert.equal(parseMarker({ kind: 'ssh', host: 'h x' }), undefined)
  assert.equal(parseMarker(null), undefined)
})
