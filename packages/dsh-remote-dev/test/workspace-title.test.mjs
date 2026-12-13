import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installWorkspaceTitlePrefix, remoteTitleFor } from '../src/workspace-title.js'

const options = { home: '/home/me', rootName: '.dsh-remote-dev' }
const mountPath = '/home/me/.dsh-remote-dev/rd-box/home/me/proj'

test('only mount workspaces get the prefix, and only once', () => {
  assert.equal(remoteTitleFor(mountPath, options, 'proj'), '_proj')
  assert.equal(remoteTitleFor(mountPath, options, '_proj'), undefined)
  assert.equal(remoteTitleFor('/home/me/Code/proj', options, 'proj'), undefined)
  assert.equal(remoteTitleFor('', options, 'proj'), undefined)
})

test('a workspace created by any caller is retitled through the registry', async () => {
  class Registry {
    constructor() {
      this.records = new Map()
      this.next = 1
    }

    async create(path) {
      const workspaceId = 'ws-' + String(this.next++)
      this.records.set(workspaceId, { workspaceId, path, title: path.split('/').pop(), titles: [] })
      // The kernel hands back a detached view: no setTitle on it.
      return { workspace: { workspaceId, path } }
    }

    get(id) {
      const record = this.records.get(id)
      if (record === undefined) return undefined
      return {
        workspaceId: record.workspaceId,
        path: record.path,
        get title() { return record.title },
        async setTitle(title) {
          record.title = title
          record.titles.push(title)
        },
      }
    }
  }

  const registry = new Registry()
  const restore = installWorkspaceTitlePrefix(registry, options, undefined)
  try {
    const remote = await registry.create(mountPath)
    assert.equal(registry.get(remote.workspace.workspaceId).title, '_proj')
    const local = await registry.create('/home/me/Code/proj')
    assert.equal(registry.get(local.workspace.workspaceId).title, 'proj')
  } finally {
    restore()
  }
})
