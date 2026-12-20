/**
 * The Source Control panel is opened from the composer branch button and the
 * right Sidebar guide; the old left-sidebar row and root main panel must stay
 * unregistered so the sidebar's workbench entry has the slot to itself.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8')

test('registers only the right-sidebar tab and composer entry', () => {
  assert.doesNotMatch(client, /\.slots\.inject\('sidebar\.panellist'/)
  assert.doesNotMatch(client, /\.slots\.inject\('main'/)
  assert.match(client, /\.slots\.inject\('sidebar\.right\.pane\.tab'/)
  assert.match(client, /\.slots\.inject\('conversation\.input\.left'/)
})
