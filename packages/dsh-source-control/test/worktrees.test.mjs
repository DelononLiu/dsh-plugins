/**
 * Worktree awareness: the status response lists the primary worktree and every
 * linked worktree (`git worktree list --porcelain`), and the panel indents the
 * linked ones under the branch row.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureGit, parseWorktreeList, readStatus } from '../src/git.js'

configureGit({})

/** Run one git command in a test repository. */
function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
}

/** A repository on `main` plus one linked worktree on `feature/x`. */
function makeWorktreeFixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'sc-wt-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const repo = join(root, 'repo')
  const linked = join(root, 'linked')
  mkdirSync(repo)
  git(repo, ['init', '-q', '-b', 'main'])
  git(repo, ['config', 'user.name', 'Test Author'])
  git(repo, ['config', 'user.email', 'author@example.com'])
  git(repo, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(repo, 'file.txt'), 'one\n')
  git(repo, ['add', 'file.txt'])
  git(repo, ['commit', '-q', '-m', 'first commit'])
  git(repo, ['worktree', 'add', '-q', '-b', 'feature/x', linked])
  return { root, repo, linked }
}

test('parseWorktreeList reads primary, linked, detached, and prunable records', () => {
  const text = [
    'worktree /home/me/repo',
    'HEAD 1111111111111111111111111111111111111111',
    'branch refs/heads/main',
    '',
    'worktree /home/me/wt-feature',
    'HEAD 2222222222222222222222222222222222222222',
    'branch refs/heads/feature/x',
    '',
    'worktree /home/me/wt-detached',
    'HEAD 3333333333333333333333333333333333333333',
    'detached',
    'locked reason',
    '',
    'worktree /home/me/wt-gone',
    'HEAD 4444444444444444444444444444444444444444',
    'branch refs/heads/gone',
    'prunable gitdir file points to non-existent location',
    '',
  ].join('\n')
  const worktrees = parseWorktreeList(text, { currentPath: '/home/me/repo' })
  assert.equal(worktrees.length, 4)
  assert.equal(worktrees[0].primary, true)
  assert.equal(worktrees[0].current, true)
  assert.equal(worktrees[0].branch, 'main')
  assert.equal(worktrees[0].cwd, '/home/me/repo')
  assert.equal(worktrees[1].cwd, '/home/me/wt-feature')
  assert.equal(worktrees[1].branch, 'feature/x')
  assert.equal(worktrees[1].current, false)
  assert.equal(worktrees[2].detached, true)
  assert.equal(worktrees[2].branch, null)
  assert.equal(worktrees[2].locked, true)
  assert.equal(worktrees[2].head.length, 7)
  assert.equal(worktrees[3].prunable, true)
})

test('parseWorktreeList applies the host path conversion and trailing-slash matching', () => {
  const text = 'worktree /mnt/c/repo\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main\n'
  const converted = parseWorktreeList(text, {
    // `currentPath` arrives in git's spelling (the toplevel), the conversion is
    // only for display.
    currentPath: '/mnt/c/repo/',
    convert: (path) => 'C:' + path.slice('/mnt/c'.length).replaceAll('/', '\\'),
    resolveCwd: (path) => 'mount:' + path,
  })
  assert.equal(converted.length, 1)
  assert.equal(converted[0].path, 'C:\\repo')
  assert.equal(converted[0].cwd, 'mount:/mnt/c/repo')
  assert.equal(converted[0].current, true)
})

test('readStatus reports the worktree list and marks the current one', async (t) => {
  const { repo, linked } = makeWorktreeFixture(t)

  const fromPrimary = await readStatus(repo, 20000)
  assert.equal(fromPrimary.ok, true)
  assert.equal(fromPrimary.status.isRepo, true)
  assert.equal(fromPrimary.status.worktrees.length, 2)
  const [primary, linkedFromPrimary] = fromPrimary.status.worktrees
  assert.equal(primary.primary, true)
  assert.equal(primary.current, true)
  assert.equal(primary.branch, 'main')
  assert.equal(linkedFromPrimary.current, false)
  assert.equal(linkedFromPrimary.branch, 'feature/x')
  assert.equal(linkedFromPrimary.path, linked)
  assert.equal(linkedFromPrimary.cwd, linked)
  assert.equal(primary.cwd, repo)

  const fromLinked = await readStatus(linked, 20000)
  assert.equal(fromLinked.ok, true)
  assert.equal(fromLinked.status.isRepo, true)
  assert.equal(fromLinked.status.worktrees.length, 2)
  const current = fromLinked.status.worktrees.find((entry) => entry.current === true)
  assert.equal(current.branch, 'feature/x')
  assert.equal(current.path, linked)
  assert.equal(current.cwd, linked)
})

test('readStatus on a plain single-worktree repository has one current entry', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sc-wt-single-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  git(root, ['init', '-q', '-b', 'main'])
  git(root, ['config', 'user.name', 'Test Author'])
  git(root, ['config', 'user.email', 'author@example.com'])
  writeFileSync(join(root, 'file.txt'), 'one\n')
  git(root, ['add', 'file.txt'])
  git(root, ['commit', '-q', '-m', 'first commit'])
  const status = await readStatus(root, 20000)
  assert.equal(status.status.worktrees.length, 1)
  assert.equal(status.status.worktrees[0].primary, true)
  assert.equal(status.status.worktrees[0].current, true)
})
