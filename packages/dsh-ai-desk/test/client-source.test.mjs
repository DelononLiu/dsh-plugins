import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

test('project and task rows expose right-click menus', () => {
  assert.ok((source.match(/onContextMenu:/gu) ?? []).length >= 3)
  assert.match(source, /openRowContextMenu\(event, 'project'/u)
  assert.match(source, /openRowContextMenu\(event, 'task'/u)
})

test('unbound tasks open the official new-session view with the task title as unsent draft', () => {
  assert.match(source, /ctx\.sessions\.create\(\{ workspaceId: workspace\.workspaceId \}\)/u)
  assert.match(source, /ctx\.uiWorkspace\.openSession\(sessionId\)/u)
  assert.match(source, /requestDraftInitialization\(binding, \{\s*prompt: task\.title,\s*whenDraftExists: 'replace',?\s*\}\)/u)
  assert.doesNotMatch(source, /conversation\.send\(|scope\.conversation\.send\b|renderNewSessionModal/u)
  assert.match(source, /action: 'linkSession'/u)
  assert.match(source, /void createNewSession\(task\)/u)
})
