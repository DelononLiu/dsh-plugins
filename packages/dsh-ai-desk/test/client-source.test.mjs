import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

test('project and task rows expose right-click menus', () => {
  assert.ok((source.match(/onContextMenu:/gu) ?? []).length >= 3)
  assert.match(source, /openRowContextMenu\(event, 'project'/u)
  assert.match(source, /openRowContextMenu\(event, 'task'/u)
})

test('unbound tasks create, open and auto-bind a new session', () => {
  assert.match(source, /ctx\.sessions\.create\(\{ workspaceId: newSessionWorkspaceId \}\)/u)
  assert.match(source, /ctx\.uiWorkspace\.openSession\(sessionId\)/u)
  assert.match(source, /action: 'linkSession'/u)
  assert.match(source, /scope\.conversation\.send\(prompt\)/u)
  assert.match(source, /beginNewSession\(task\)/u)
})
