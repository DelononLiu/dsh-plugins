/**
 * Bundle-patch guard: a row that names one of this package's subpaths must have
 * a matching `exports` entry, or the whole preset composition fails to load
 * ("preset load failed" in the mode picker).
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')

test('every self-referencing row name has an exports entry', () => {
  const own = [...patch.matchAll(/name:\s*'([^']+)'/gu)]
    .map(match => match[1])
    .filter(name => name.startsWith('dsh-ssh-bridge/'))
  assert.ok(own.length >= 1, 'the preset must reference the world subpath')
  for (const name of own) {
    const subpath = './' + name.slice('dsh-ssh-bridge/'.length)
    assert.ok(manifest.exports[subpath] !== undefined,
      name + ' is referenced by the bundle patch but exports lacks ' + subpath)
  }
})

test('every exported subpath maps to a file that exists', () => {
  for (const [subpath, target] of Object.entries(manifest.exports)) {
    if (subpath.includes('*') || subpath === './package.json') continue
    assert.doesNotThrow(() => readFileSync(join(ROOT, target)), subpath + ' -> ' + target)
  }
})

test('the bundle patch declares the bridge row and the SSH composition', () => {
  assert.match(patch, /id: ssh-bridge/u)
  assert.match(patch, /name: 'dsh-ssh-bridge'/u)
  assert.match(patch, /id: preset-ssh/u)
  assert.match(patch, /id: ssh\n/u)
  assert.match(patch, /name: SSH\n/u)
  assert.match(patch, /name: 'dsh-ssh-bridge\/ssh-world'/u)
})

test('the world row carries the target so mount mapping resolves in preset scope', () => {
  const worldRow = patch.slice(patch.indexOf('id: ssh-world'))
  assert.match(worldRow, /host: 'wsl-openEuler'/u, 'the preset-scope world needs the host for mount mapping')
})
