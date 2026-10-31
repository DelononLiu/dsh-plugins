/**
 * The SSH mount-tree rows in the directory browser: real paths, created while
 * listing, so DSH's `realpath` check on a picked workspace succeeds.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'

import {
  SSH_ENTRY_NAME, crumbsFor, listCommand, parseListing, patchDirectoryPicker, treeListing,
} from '../src/picker.js'
import { mountRoot, targetRoot } from '../src/mount.js'

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ssh-picker-'))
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

function fakePool() {
  const commands = []
  return {
    commands,
    async runOnce(request) {
      commands.push(request.command)
      return { exitCode: 0, stdout: 'alpha\nbeta\n' }
    },
  }
}

function fakeService() {
  // A class instance: the patch targets the prototype, like the real service.
  return new (class {
    capability() {
      return {
        kind: 'browse',
        list: async path => ({
          path: path ?? 'C:\\Users\\me',
          home: 'C:\\Users\\me',
          crumbs: [],
          entries: [{ name: 'Documents', path: 'C:\\Users\\me\\Documents', hidden: false }],
          truncated: false,
        }),
        createDirectory: async () => 'native',
      }
    }
  })()
}

test('listCommand quotes the remote path', () => {
  const command = listCommand("/home/me/it's here")
  assert.match(command, /cd -- '\/home\/me\/it'\\''s here'/u)
  assert.match(command, /find \. -mindepth 1 -maxdepth 1 -type d/u)
})

test('parseListing keeps only child directory names', () => {
  assert.deepEqual(parseListing({ exitCode: 0, stdout: 'Code\n.dsh\n\na/b\n' }), ['Code', '.dsh'])
  assert.deepEqual(parseListing({ exitCode: 1, stdout: 'x\n' }), [])
  assert.deepEqual(parseListing(undefined), [])
})

test('crumbs are real mount paths', () => {
  const options = { home: 'C:\\Users\\me' }
  const crumbs = crumbsFor('wsl-test', '/home/me', options)
  assert.deepEqual(crumbs.map(crumb => crumb.name), ['SSH', 'wsl-test', 'home', 'me'])
  assert.equal(crumbs[0].path, mountRoot(options))
  assert.equal(crumbs[1].path, targetRoot('wsl-test', options))
  assert.equal(crumbs[3].path, win32.join(targetRoot('wsl-test', options), 'home', 'me'))
})

test('the patched picker mirrors remote levels into real directories', async () => {
  const scope = scratch()
  try {
    const pool = fakePool()
    const service = fakeService()
    const restore = patchDirectoryPicker(service, {
      pool,
      config: { host: 'wsl-test', fileTimeoutMs: 1000, mountHome: 'C:\\Users\\me' },
      logger: { warn() {} },
    })
    const capability = service.capability()
    const options = { home: 'C:\\Users\\me' }
    const treeRoot = mountRoot(options)
    const root = targetRoot('wsl-test', options)

    // home level: the SSH row points at the real mount tree root
    const home = await capability.list(undefined)
    assert.equal(home.entries[0].name, SSH_ENTRY_NAME)
    assert.equal(home.entries[0].path, targetRoot('wsl-test', options))
    assert.equal(home.entries[1].name, 'Documents')
    assert.equal(existsSync(targetRoot('wsl-test', options)), true)

    // mount tree root: one row per configured target, marker written
    const tree = await capability.list(treeRoot)
    assert.deepEqual(tree.entries.map(entry => entry.name), ['wsl-test'])
    assert.equal(tree.entries[0].path, root)
    assert.equal(existsSync(win32.join(root, '.dsh-target.json')), true)

    // a remote level: entries are real, existing directories
    const level = await capability.list(win32.join(root, 'home', 'me'))
    assert.deepEqual(level.entries.map(entry => entry.name), ['alpha', 'beta'])
    for (const entry of level.entries) {
      assert.equal(existsSync(entry.path), true, 'listed entry must exist: ' + entry.path)
      assert.ok(entry.path.startsWith(root))
    }
    assert.equal(level.crumbs.at(-1).path, win32.join(root, 'home', 'me'))
    assert.match(pool.commands[0], /cd -- '\/home\/me'/u)

    // a new remote folder is created remotely and mirrored locally
    const created = await capability.createDirectory(win32.join(root, 'home', 'me'), 'newdir')
    assert.equal(created, win32.join(root, 'home', 'me', 'newdir'))
    assert.equal(existsSync(created), true)
    assert.match(pool.commands.at(-1), /mkdir -p -- '\/home\/me\/newdir'/u)

    // paths outside the tree still go to the capability that owns the dialog
    const plain = await capability.list('C:\\Users\\me\\Documents')
    assert.equal(plain.entries.length, 1)

    restore()
  } finally {
    scope.restore()
  }
})

test('a real home entry that happens to be the mount tree root does not suppress the SSH row', async () => {
  const scope = scratch()
  try {
    const pool = fakePool()
    const service = fakeService()
    // A listing that already contains the real ~/.dsh-ssh directory row.
    class CollisionService {
      capability() {
        return {
          kind: 'browse',
          list: async () => ({
            path: 'C:\\Users\\me',
            home: 'C:\\Users\\me',
            crumbs: [],
            entries: [{ name: '.dsh-ssh', path: 'C:\\Users\\me\\.dsh-ssh', hidden: true }],
            truncated: false,
          }),
          createDirectory: async () => 'native',
        }
      }
    }
    const colliding = new CollisionService()
    patchDirectoryPicker(colliding, {
      pool,
      config: { host: 'wsl-test', fileTimeoutMs: 1000, mountHome: 'C:\\Users\\me' },
      logger: { warn() {} },
    })
    const home = await colliding.capability().list(undefined)
    assert.equal(home.entries[0].name, SSH_ENTRY_NAME)
    assert.equal(home.entries.length, 2)
  } finally {
    scope.restore()
  }
})

test('treeListing without a configured host lists nothing', () => {
  const scope = scratch()
  try {
    const listing = treeListing('', { home: 'C:\\Users\\me' })
    assert.deepEqual(listing.entries, [])
  } finally {
    scope.restore()
  }
})
