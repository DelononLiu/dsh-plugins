/**
 * COMMITS half of the panel: `git log` rows for the history list and one
 * commit's metadata plus unified patch for the detail view.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clampCommitLimit, configureGit, parseCommitFileStatus, parseCommitLog, parseCommitMeta, parseRefDecoration, readCommitDetail, readCommits,
} from '../src/git.js'

configureGit({})

/** Run one git command in a test repository. */
function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
}

/** A repository with two commits: "first" (with a body) and "second". */
function makeRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sc-commits-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, ['init', '-q', '-b', 'main'])
  git(dir, ['config', 'user.name', 'Test Author'])
  git(dir, ['config', 'user.email', 'author@example.com'])
  git(dir, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(dir, 'file.txt'), 'one\n')
  git(dir, ['add', 'file.txt'])
  git(dir, ['commit', '-q', '-m', 'first commit', '-m', 'the body line'])
  writeFileSync(join(dir, 'file.txt'), 'one\ntwo\n')
  git(dir, ['commit', '-q', '-am', 'second commit'])
  return dir
}

test('readCommits lists commits newest first with refs and author', async (t) => {
  const dir = makeRepo(t)
  const result = await readCommits(dir, { limit: 10 })
  assert.equal(result.ok, true)
  assert.equal(result.commits.length, 2)
  assert.equal(result.hasMore, false)
  assert.deepEqual(result.commits.map((commit) => commit.subject), ['second commit', 'first commit'])
  const [head] = result.commits
  assert.match(head.hash, /^[0-9a-f]{40}$/u)
  assert.match(head.shortHash, /^[0-9a-f]{7,}$/u)
  assert.equal(head.author, 'Test Author')
  assert.equal(head.email, 'author@example.com')
  assert.ok(head.time > 0)
  assert.deepEqual(head.refs, [{ name: 'main', kind: 'head' }])
  assert.equal(head.parents.length, 1, 'commit parents feed the COMMITS graph')
})

test('readCommits reports hasMore when the limit cuts the history', async (t) => {
  const dir = makeRepo(t)
  const result = await readCommits(dir, { limit: 1 })
  assert.equal(result.ok, true)
  assert.equal(result.commits.length, 1)
  assert.equal(result.hasMore, true)
})

test('readCommits treats a branch without commits as empty, not an error', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-commits-empty-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, ['init', '-q'])
  const result = await readCommits(dir, { limit: 10 })
  assert.equal(result.ok, true)
  assert.deepEqual(result.commits, [])
  assert.equal(result.hasMore, false)
})

test('readCommitDetail returns metadata, stat, body, and patch', async (t) => {
  const dir = makeRepo(t)
  const history = await readCommits(dir, { limit: 10 })
  const first = history.commits[1]
  const detail = await readCommitDetail(dir, first.hash, { timeoutMs: 20000 })
  assert.equal(detail.ok, true)
  assert.equal(detail.commit.hash, first.hash)
  assert.equal(detail.commit.subject, 'first commit')
  assert.equal(detail.commit.body, 'the body line')
  assert.equal(detail.commit.author, 'Test Author')
  assert.equal(detail.commit.parents.length, 0)
  assert.match(detail.commit.stat, /1 file changed/u)
  assert.match(detail.patch, /diff --git a\/file\.txt b\/file\.txt/u)
  assert.match(detail.patch, /^\+one$/mu)
  assert.deepEqual(detail.files, [{ status: 'A', path: 'file.txt' }])
})

test('readCommitDetail rejects a hash that is not a commit id', async (t) => {
  const dir = makeRepo(t)
  const result = await readCommitDetail(dir, '--help', { timeoutMs: 20000 })
  assert.equal(result.ok, false)
  assert.match(result.error, /哈希无效/u)
})

test('parseCommitLog skips malformed rows and fills untitled subjects', () => {
  const row = [
    'a'.repeat(40), 'aaaaaaa', 'A', 'a@b.c', '1700000000', 'HEAD -> main', '', 'p1 p2',
  ].join('\u001f')
  const commits = parseCommitLog(row + '\nlooks like junk\n')
  assert.equal(commits.length, 1)
  assert.equal(commits[0].subject, '(无提交信息)')
  assert.deepEqual(commits[0].refs, [{ name: 'main', kind: 'head' }])
  assert.equal(commits[0].time, 1700000000000)
  assert.deepEqual(commits[0].parents, ['p1', 'p2'])
})

test('parseCommitMeta splits stat and body from the formatted record', () => {
  const format = (fields) => fields.join('\u001f')
  const record = [
    format(['b'.repeat(40), 'bbbbbbb', 'A', 'a@b.c', '1700000000', 'A', '1700000001', 'parent1 parent2', 'subject', 'body line']),
    '',
    ' 2 files changed, 3 insertions(+)',
  ].join('\n')
  const meta = parseCommitMeta(record)
  assert.equal(meta.body, 'body line')
  assert.equal(meta.stat, '2 files changed, 3 insertions(+)')
  assert.deepEqual(meta.parents, ['parent1', 'parent2'])
  assert.equal(parseCommitMeta('junk'), null)
})

test('clampCommitLimit keeps the history length sane', () => {
  assert.equal(clampCommitLimit(undefined), 50)
  assert.equal(clampCommitLimit(0), 50)
  assert.equal(clampCommitLimit('abc'), 50)
  assert.equal(clampCommitLimit(12), 12)
  assert.equal(clampCommitLimit(5000), 200)
})

test('parseRefDecoration classifies full refs for the badge icon', () => {
  assert.deepEqual(parseRefDecoration('HEAD -> refs/heads/main'), { name: 'main', kind: 'head' })
  assert.deepEqual(parseRefDecoration('refs/heads/feature/x'), { name: 'feature/x', kind: 'branch' })
  assert.deepEqual(parseRefDecoration('refs/remotes/origin/main'), { name: 'origin/main', kind: 'remote' })
  assert.deepEqual(parseRefDecoration('tag: refs/tags/v1.0.0'), { name: 'v1.0.0', kind: 'tag' })
  assert.deepEqual(parseRefDecoration('HEAD'), { name: 'HEAD', kind: 'detached' })
  assert.equal(parseRefDecoration(''), null)
})

test('parseCommitFileStatus reads NUL tokens for modified and renamed files', () => {
  assert.deepEqual(parseCommitFileStatus('M\0src/a.js\0R100\0old.txt\0new.txt\0'), [
    { status: 'M', path: 'src/a.js' },
    { status: 'R', path: 'new.txt', oldPath: 'old.txt' },
  ])
})
