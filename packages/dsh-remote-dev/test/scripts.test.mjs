import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { buildListScript, buildProbeScript, buildReadScript, normalizeRemotePath, parseListing, parseProbe, parseRead, remoteParent, remoteJoin } from '../src/scripts.js'

const execFileAsync = promisify(execFile)

/**
 * Run one generated script through the local bash, standing in for a remote host.
 * @param {string} script
 * @returns {Promise<{stdout: string, stderr: string}>}
 */
async function runLocal(script) {
  const { stdout, stderr } = await execFileAsync('bash', ['-lc', script], { env: { ...process.env, HOME: process.env.HOME } })
  return { stdout, stderr }
}

test('normalizeRemotePath accepts absolute POSIX paths and empty as home', () => {
  assert.equal(normalizeRemotePath(''), '')
  assert.equal(normalizeRemotePath('/home/me'), '/home/me')
  assert.equal(normalizeRemotePath('/home/me/'), '/home/me')
  assert.equal(normalizeRemotePath('//home///me'), '/home/me')
  assert.equal(normalizeRemotePath('/'), '/')
  assert.equal(normalizeRemotePath('relative/path'), null)
  assert.equal(normalizeRemotePath('C:\\Users\\me'), null)
  assert.equal(normalizeRemotePath('/a\nb'), null)
  assert.equal(normalizeRemotePath('/a\0b'), null)
})

test('remoteParent and remoteJoin handle the root', () => {
  assert.equal(remoteParent('/home/me'), '/home')
  assert.equal(remoteParent('/home'), '/')
  assert.equal(remoteParent('/'), null)
  assert.equal(remoteJoin('/', 'etc'), '/etc')
  assert.equal(remoteJoin('/home/me', 'x'), '/home/me/x')
})

test('list script lists directories and files, including odd names', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rd-list-'))
  try {
    await mkdir(join(dir, 'src'))
    await mkdir(join(dir, '.hidden'))
    await writeFile(join(dir, 'README.md'), 'hello')
    await writeFile(join(dir, "a b'c;d.txt"), 'quoted')
    await writeFile(join(dir, 'unicode-目录.txt'), 'cn')
    const { stdout } = await runLocal(buildListScript(dir, 100))
    const listing = parseListing(stdout)
    assert.ok(listing, 'listing parses')
    assert.equal(listing.path, dir)
    assert.equal(listing.user, listing.user.trim(), 'user must not carry a trailing newline')
    const names = listing.entries.map((entry) => entry.name)
    assert.ok(names.includes('src'))
    assert.ok(names.includes('.hidden'))
    assert.ok(names.includes('README.md'))
    assert.ok(names.includes("a b'c;d.txt"))
    assert.ok(names.includes('unicode-目录.txt'))
    assert.equal(listing.entries.find((entry) => entry.name === 'src').kind, 'dir')
    assert.equal(listing.entries.find((entry) => entry.name === 'README.md').kind, 'file')
    assert.equal(listing.entries.find((entry) => entry.name === 'README.md').size, 5)
    assert.equal(listing.entries[0].kind, 'dir')
    assert.equal(listing.truncated, false)
    // Entry paths join the listed directory.
    assert.ok(listing.entries.some((entry) => entry.path === dir + '/README.md'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('list script truncates at the entry budget', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rd-trunc-'))
  try {
    for (let index = 0; index < 5; index += 1) await writeFile(join(dir, 'f' + String(index)), 'x')
    const { stdout } = await runLocal(buildListScript(dir, 2))
    const listing = parseListing(stdout)
    assert.ok(listing)
    assert.equal(listing.truncated, true)
    assert.equal(listing.entries.length, 2)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('list script fails on a missing directory with exit 3', async () => {
  await assert.rejects(runLocal(buildListScript('/nonexistent/rd-missing', 10)), (error) => error.code === 3)
})

test('read script returns bounded base64 and the real size', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rd-read-'))
  try {
    const file = join(dir, 'note.txt')
    await writeFile(file, 'line1\nline2\n')
    const { stdout } = await runLocal(buildReadScript(file, 65_536))
    const parsed = parseRead(stdout)
    assert.ok(parsed)
    assert.equal(parsed.size, 12)
    assert.equal(Buffer.from(parsed.base64, 'base64').toString('utf8'), 'line1\nline2\n')

    const { stdout: partial } = await runLocal(buildReadScript(file, 5))
    const short = parseRead(partial)
    assert.ok(short)
    assert.equal(short.size, 12)
    assert.equal(Buffer.from(short.base64, 'base64').toString('utf8'), 'line1')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('read script rejects directories', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rd-read-dir-'))
  try {
    await assert.rejects(runLocal(buildReadScript(dir, 1024)), (error) => error.code === 3)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('probe script reports user, host and home', async () => {
  const { stdout } = await runLocal(buildProbeScript())
  const info = parseProbe(stdout)
  assert.ok(info)
  assert.notEqual(info.user, '')
  assert.notEqual(info.host, '')
  assert.ok(info.home.startsWith('/'))
  assert.notEqual(info.uname, '')
  assert.equal(info.user, info.user.trim())
  assert.equal(info.host, info.host.trim())
  assert.equal(info.uname, info.uname.trim())
})

test('parsers reject output without markers', () => {
  assert.equal(parseListing('hello'), null)
  assert.equal(parseRead('hello'), null)
  assert.equal(parseProbe('hello'), null)
})
