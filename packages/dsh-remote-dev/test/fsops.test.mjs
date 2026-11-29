import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRunner } from '../src/exec.js'
import { editText, readText, writeText } from '../src/fsops.js'

const runner = createRunner({ platform: 'linux' })
const run = (script, options = {}) => runner.runArgv(['bash', '-lc', script], options)

async function tempDir() {
  return mkdtemp(join(tmpdir(), 'rd-fsops-'))
}

test('writeText writes atomically and readText returns the bytes plus sha256', async () => {
  const dir = await tempDir()
  try {
    const file = join(dir, 'note.txt')
    const written = await writeText(run, { path: file, text: 'hello 世界\n' })
    assert.equal(written.ok, true)
    assert.equal(written.bytes, Buffer.byteLength('hello 世界\n', 'utf8'))
    assert.equal(written.sha256, createHash('sha256').update('hello 世界\n').digest('hex'))

    const read = await readText(run, { path: file })
    assert.equal(read.text, 'hello 世界\n')
    assert.equal(read.truncated, false)
    assert.equal(read.sha256, written.sha256)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('writeText refuses a stale write and leaves the file alone', async () => {
  const dir = await tempDir()
  try {
    const file = join(dir, 'stale.txt')
    await writeFile(file, 'current\n')
    const result = await writeText(run, {
      path: file,
      text: 'replacement\n',
      expectedSha256: createHash('sha256').update('old').digest('hex'),
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, 'stale')
    assert.equal(await readFile(file, 'utf8'), 'current\n')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('writeText succeeds with the matching sha256', async () => {
  const dir = await tempDir()
  try {
    const file = join(dir, 'ok.txt')
    await writeFile(file, 'one\n')
    const expected = createHash('sha256').update('one\n').digest('hex')
    const result = await writeText(run, { path: file, text: 'two\n', expectedSha256: expected })
    assert.equal(result.ok, true)
    assert.equal(await readFile(file, 'utf8'), 'two\n')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('writeText reports a missing parent directory', async () => {
  const dir = await tempDir()
  try {
    await assert.rejects(
      writeText(run, { path: join(dir, 'nope', 'file.txt'), text: 'x' }),
      /cannot write/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('readText truncates at the byte budget', async () => {
  const dir = await tempDir()
  try {
    const file = join(dir, 'big.txt')
    await writeFile(file, 'a'.repeat(2_048))
    const read = await readText(run, { path: file, maxBytes: 1_024 })
    assert.equal(read.truncated, true)
    assert.equal(read.bytes, 1_024)
    assert.equal(read.text.length, 1_024)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('editText replaces a unique string, refuses ambiguity and supports replaceAll', async () => {
  const dir = await tempDir()
  try {
    const file = join(dir, 'edit.txt')
    await writeFile(file, 'alpha beta alpha\n')
    await assert.rejects(
      editText(run, { path: file, oldString: 'alpha', newString: 'gamma' }),
      /appears 2 times/,
    )
    const once = await editText(run, { path: file, oldString: 'beta', newString: 'BETA' })
    assert.equal(once.ok, true)
    assert.equal(once.replacements, 1)
    const all = await editText(run, { path: file, oldString: 'alpha', newString: 'gamma', replaceAll: true })
    assert.equal(all.ok, true)
    assert.equal(all.replacements, 2)
    assert.equal(await readFile(file, 'utf8'), 'gamma BETA gamma\n')
    await assert.rejects(
      editText(run, { path: file, oldString: 'missing', newString: 'x' }),
      /was not found/,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
