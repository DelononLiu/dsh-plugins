/**
 * A workspace whose checkout sits one or two levels below it: discovery and the
 * single-repository adoption the panel uses instead of a dead "not a repo" view.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { adoptNestedRepo, configureGit, discoverRepos, readStatus, searchRepos } from '../src/git.js'
import { configureRemoteGit } from '../src/remote-git.js'

configureGit({})

function git(dir, args) {
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
}

function makeRepo(dir) {
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-q', '-b', 'main'])
  git(dir, ['config', 'user.name', 'Test Author'])
  git(dir, ['config', 'user.email', 'author@example.com'])
  git(dir, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(dir, 'file.txt'), 'one\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '-q', '-m', 'first'])
}

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sc-nested-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('a checkout one level down is discovered', async (t) => {
  const root = workspace(t)
  makeRepo(join(root, 'repo'))
  const repos = await discoverRepos(root, 20000)
  assert.equal(repos.length, 1)
  assert.equal(repos[0].name, 'repo')
  assert.equal(repos[0].relative, 'repo')
  assert.equal(repos[0].path, join(root, 'repo'))
})

test('a checkout two levels down is discovered and adopted', async (t) => {
  const root = workspace(t)
  makeRepo(join(root, 'vendor', 'deep'))
  const repos = await discoverRepos(root, 20000)
  assert.equal(repos.length, 1)
  assert.equal(repos[0].relative, 'vendor/deep')
  const adopted = await adoptNestedRepo(root, 20000)
  assert.equal(adopted.path, join(root, 'vendor', 'deep'))
  const status = await readStatus(root, 20000)
  assert.equal(status.status.isRepo, true)
  assert.equal(status.status.root, join(root, 'vendor', 'deep'))
  assert.equal(status.status.adopted.relative, 'vendor/deep')
})

test('node_modules and dot directories are never walked, and ambiguity is not adopted', async (t) => {
  const root = workspace(t)
  makeRepo(join(root, 'node_modules', 'dep'))
  makeRepo(join(root, '.cache', 'hidden'))
  makeRepo(join(root, 'a'))
  makeRepo(join(root, 'b'))
  const repos = await discoverRepos(root, 20000)
  assert.deepEqual(repos.map((repo) => repo.name).sort(), ['a', 'b'])
  assert.equal(await adoptNestedRepo(root, 20000), undefined)
  const status = await readStatus(root, 20000)
  assert.equal(status.status.isRepo, false)
})

test('a remote workspace reports why discovery could not run', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'sc-dsh-home-'))
  const previous = process.env.DSH_HOME
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    configureRemoteGit({})
    rmSync(home, { recursive: true, force: true })
  })
  process.env.DSH_HOME = home
  mkdirSync(join(home, 'remote-dev'), { recursive: true })
  writeFileSync(join(home, 'remote-dev', 'devices.json'), JSON.stringify({
    version: 1,
    devices: [{ id: 'rd-x', name: 'x', enabled: true, protocol: 'ftp', defaultPath: '/', ssh: {}, wsl: {} }],
  }))
  configureRemoteGit({})
  const mountPath = join(homedir(), '.dsh-remote-dev', 'rd-x', 'home', 'me')
  const result = await searchRepos(mountPath, 5000)
  assert.equal(result.repos.length, 0)
  // The message must be the command-shape failure, not a missing helper: this is
  // what "buildRemoteArgv is not defined" looked like in the panel before.
  assert.match(result.error, /unsupported protocol/u)
})
