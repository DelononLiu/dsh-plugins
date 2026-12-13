import assert from 'node:assert/strict'
import { test } from 'node:test'
import { login } from '../src/auth.mjs'

test('correct credentials', () => {
  assert.deepEqual(login('demo', 'secret'), { ok: true })
})

test('wrong password is a value, not a throw', () => {
  assert.deepEqual(login('demo', 'wrong'), { ok: false, reason: 'invalid credentials' })
})
