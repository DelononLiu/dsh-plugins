/**
 * VCS detection for the composer button: a workspace that is neither a Git
 * repository nor an SVN working copy must not show the button, while an SVN
 * working copy is recognized (the panel itself manages Git only).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureGit, readBranch, readStatus } from '../src/git.js'

configureGit({})

test('a plain directory is not a repo and reports no VCS', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-vcs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const branch = await readBranch(dir, 20000)
  assert.equal(branch.ok, true)
  assert.equal(branch.status.isRepo, false)
  assert.equal(branch.status.vcs, null)
  const status = await readStatus(dir, 20000)
  assert.equal(status.status.isRepo, false)
  assert.equal(status.status.vcs, null)
})

test('an SVN working copy is recognized without being treated as Git', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-vcs-svn-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, '.svn'))
  const branch = await readBranch(dir, 20000)
  assert.equal(branch.status.isRepo, false)
  assert.equal(branch.status.vcs, 'svn')
  const status = await readStatus(dir, 20000)
  assert.equal(status.status.isRepo, false)
  assert.equal(status.status.vcs, 'svn')
})