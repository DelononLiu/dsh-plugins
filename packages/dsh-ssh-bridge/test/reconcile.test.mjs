/**
 * Startup self-heal: registered SSH workspaces whose local mirror directory was
 * deleted are recreated on mount (the remote tree is never touched).
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'

import { reconcileMountDirs, registeredWorkspacePaths, workspaceStorePath } from '../src/reconcile.js'
import { MARKER_NAME, remoteToMount, targetRoot } from '../src/mount.js'

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ssh-reconcile-'))
  const previous = process.cwd()
  process.chdir(dir)
  return {
    dir,
    restore() {
      process.chdir(previous)
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('registeredWorkspacePaths tolerates unknown store shapes', () => {
  assert.deepEqual(registeredWorkspacePaths(undefined), [])
  assert.deepEqual(registeredWorkspacePaths({}), [])
  assert.deepEqual(registeredWorkspacePaths({ tables: { workspaces: { a: { path: 'C:\\x' }, b: null } } }), ['C:\\x'])
})

test('workspaceStorePath follows the DSH home', () => {
  assert.equal(workspaceStorePath({ USERPROFILE: 'C:\\Users\\me' }), 'C:\\Users\\me\\.dsh\\storages\\workspace.json')
  assert.match(workspaceStorePath({ HOME: '/home/me' }), /\.dsh\\storages\\workspace\.json$/u)
  assert.equal(workspaceStorePath({}), undefined)
})

test('a deleted mount directory is recreated on mount', () => {
  const scope = scratch()
  try {
    const mountHome = 'C:\\Users\\me'
    const config = { host: 'wsl-test', mountHome }
    const options = { home: mountHome }
    const target = remoteToMount('wsl-test', '/home/me/Code/app', options)
    const root = targetRoot('wsl-test', options)
    // The store records the workspace, the directory is gone (deleted mirror).
    const storePath = join(process.cwd(), 'workspace.json')
    writeFileSync(storePath, JSON.stringify({
      tables: { workspaces: { a: { path: target }, b: { path: 'C:\\Users\\me\\other' } } },
    }), 'utf8')
    mkdirSync(root, { recursive: true })

    const result = reconcileMountDirs({ config, storePath, logger: { info() {}, warn() {} } })
    assert.equal(result.checked, 1, 'only the workspace under this target counts')
    assert.equal(result.recreated, 1)
    assert.equal(existsSync(target), true)
    assert.equal(existsSync(win32.join(root, MARKER_NAME)), true)
  } finally {
    scope.restore()
  }
})

test('a missing marker is restored even when the directory exists', () => {
  const scope = scratch()
  try {
    const mountHome = 'C:\\Users\\me'
    const config = { host: 'wsl-test', mountHome }
    const target = remoteToMount('wsl-test', '/srv/app', { home: mountHome })
    const root = targetRoot('wsl-test', { home: mountHome })
    mkdirSync(target, { recursive: true })
    const storePath = join(process.cwd(), 'workspace.json')
    writeFileSync(storePath, JSON.stringify({ tables: { workspaces: { a: { path: target } } } }), 'utf8')

    const result = reconcileMountDirs({ config, storePath, logger: { info() {}, warn() {} } })
    assert.equal(result.checked, 1)
    assert.equal(result.recreated, 0)
    assert.equal(existsSync(win32.join(root, MARKER_NAME)), true)
  } finally {
    scope.restore()
  }
})

test('an unreadable store is reported instead of thrown', () => {
  const result = reconcileMountDirs({
    config: { host: 'wsl-test', mountHome: 'C:\\Users\\me' },
    storePath: join(tmpdir(), 'does-not-exist-workspace.json'),
    logger: { info() {}, warn() {} },
  })
  assert.deepEqual(result, { checked: 0, recreated: 0, storeRead: false })
})
