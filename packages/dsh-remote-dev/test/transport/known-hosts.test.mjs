import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import {
  hostPatternMatches,
  knownHostLine,
  knownHostName,
  keyTypeOf,
  parseKnownHosts,
  verifyKnownHost,
} from '../../src/transport/known-hosts.js'

/** A fake SSH wire-format public key: length-prefixed algorithm + junk. */
function publicBlob(type, padding = 8) {
  const algorithm = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(algorithm.length, 0)
  return Buffer.concat([length, algorithm, Buffer.alloc(padding, 7)])
}

const HOST_KEY = publicBlob('ssh-ed25519')
const TYPE = keyTypeOf(HOST_KEY)

test('parses plain and marked entries and skips comments', () => {
  const text = [
    '# comment',
    '',
    'example.com ssh-ed25519 AAAA1',
    '@revoked bad.example ssh-rsa AAAA2',
    'a.example,b.example ssh-rsa AAAA3',
    'broken',
  ].join('\n')
  const entries = parseKnownHosts(text)
  assert.equal(entries.length, 3)
  assert.deepEqual(entries[1], { patterns: ['bad.example'], marker: 'revoked', type: 'ssh-rsa', key: 'AAAA2' })
  assert.deepEqual(entries[2].patterns, ['a.example', 'b.example'])
})

test('verifies a plain host key and reports a mismatch', () => {
  const text = 'example.com ' + TYPE + ' ' + HOST_KEY.toString('base64') + '\n'
  assert.equal(verifyKnownHost({ text, host: 'example.com', port: 22, key: HOST_KEY }), 'match')
  const other = publicBlob('ssh-ed25519', 9)
  assert.equal(verifyKnownHost({ text, host: 'example.com', port: 22, key: other }), 'mismatch')
  assert.equal(verifyKnownHost({ text, host: 'elsewhere.example', port: 22, key: HOST_KEY }), 'unknown')
})

test('verifies hashed known_hosts entries', () => {
  const salt = Buffer.from('0123456789abcdef', 'utf8')
  const digest = createHmac('sha1', salt).update('example.com').digest('base64')
  const text = '|1|' + salt.toString('base64') + '|' + digest + ' ' + TYPE + ' '
    + HOST_KEY.toString('base64') + '\n'
  assert.equal(verifyKnownHost({ text, host: 'example.com', port: 22, key: HOST_KEY }), 'match')
  assert.equal(verifyKnownHost({ text, host: 'example.org', port: 22, key: HOST_KEY }), 'unknown')
})

test('non-default ports use the bracketed name', () => {
  assert.equal(knownHostName('example.com', 22), 'example.com')
  assert.equal(knownHostName('example.com', 2222), '[example.com]:2222')
  const text = knownHostLine('example.com', 2222, HOST_KEY) + '\n'
  assert.equal(verifyKnownHost({ text, host: 'example.com', port: 2222, key: HOST_KEY }), 'match')
  assert.equal(verifyKnownHost({ text, host: 'example.com', port: 22, key: HOST_KEY }), 'unknown')
})

test('revoked entries never verify', () => {
  const text = '@revoked example.com ' + TYPE + ' ' + HOST_KEY.toString('base64') + '\n'
  assert.equal(verifyKnownHost({ text, host: 'example.com', port: 22, key: HOST_KEY }), 'revoked')
})

test('wildcard patterns are case-insensitive globs', () => {
  assert.equal(hostPatternMatches('*.example.com', 'host.example.com'), true)
  assert.equal(hostPatternMatches('host?.example.com', 'host1.example.com'), true)
  assert.equal(hostPatternMatches('host?.example.com', 'host12.example.com'), false)
  assert.equal(hostPatternMatches('EXAMPLE.com', 'example.com'), true)
})

test('reads the algorithm from the wire-format blob', () => {
  assert.equal(keyTypeOf(HOST_KEY), 'ssh-ed25519')
  assert.equal(keyTypeOf(Buffer.alloc(2)), '')
})
