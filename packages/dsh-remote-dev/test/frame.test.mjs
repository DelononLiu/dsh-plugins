import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { test } from 'node:test'
import { buildFrame, createFrameParser, makeNonce } from '../src/frame.js'

/**
 * Run one frame through a real bash, standing in for the remote shell.
 * @param {string} command
 * @param {{stderr?: string}} [options]
 */
function runFrame(command) {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-l', '-s'], { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    child.stderr.on('data', (chunk) => { stderr += String(chunk) })
    const { payload, nonce } = buildFrame(command)
    child.stdin.end(payload)
    child.on('close', () => resolve({ stdout, stderr, nonce }))
  })
}

test('nonces are random hex words', () => {
  const first = makeNonce()
  const second = makeNonce()
  assert.match(first, /^[0-9a-f]{32}$/)
  assert.notEqual(first, second)
})

test('a frame carries the command verbatim and a matching nonce', () => {
  const { payload, nonce } = buildFrame('echo "hi"\nexit 4')
  assert.ok(payload.includes('echo "hi"'))
  assert.ok(payload.includes('__DSH_REMOTE_DEV_BEGIN_' + nonce + '__'))
  assert.ok(payload.includes(". /dev/stdin <<'__DSH_REMOTE_DEV_END_" + nonce + "__'"))
})

test('the parser recovers stdout, stderr and the exit status', async () => {
  const { stdout, stderr } = await runFrame('printf "line1\\nline2\\n"; printf "warn\\n" >&2; false')
  const parser = createFrameParser()
  parser.feed(stderr, 'stderr')
  const result = parser.feed(stdout)
  assert.equal(result.matched, true)
  assert.equal(result.stdout, 'line1\nline2\n')
  assert.equal(result.stderr, 'warn\n')
  assert.equal(result.exitCode, 1)
  assert.equal(stderr, 'warn\n')
})

test('the parser tolerates chunk splits anywhere in the frame', async () => {
  const { stdout } = await runFrame('printf "abcdef"; true')
  const parser = createFrameParser()
  let result = { matched: false }
  for (let index = 0; index < stdout.length; index += 3) {
    result = parser.feed(stdout.slice(index, index + 3))
    if (result.matched) break
  }
  assert.equal(result.matched, true)
  assert.equal(result.stdout, 'abcdef')
  assert.equal(result.exitCode, 0)
})

test('a command cannot forge the end marker without the nonce', async () => {
  const { stdout } = await runFrame('printf "__DSH_REMOTE_DEV_END__deadbeef__0\\n"; printf "real"; false')
  const parser = createFrameParser()
  const result = parser.feed(stdout)
  assert.equal(result.matched, true)
  assert.match(result.stdout, /__DSH_REMOTE_DEV_END__deadbeef__0/)
  assert.ok(result.stdout.endsWith('real'))
  assert.equal(result.exitCode, 1)
})

test('a syntax error does not wedge the shell', async () => {
  const child = spawn('bash', ['-l', '-s'], { stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = ''
  child.stdout.on('data', (chunk) => { stdout += String(chunk) })
  const first = buildFrame('if then')
  child.stdin.write(first.payload)
  const second = buildFrame('echo recovered')
  child.stdin.write(second.payload)
  await new Promise((resolve) => setTimeout(resolve, 300))
  child.stdin.end()
  child.kill()
  const parser = createFrameParser()
  let matched = parser.feed(stdout)
  const results = []
  while (matched.matched) {
    results.push(matched)
    parser.reset()
    matched = parser.feed(matched.rest ?? '')
  }
  assert.equal(results.length, 2)
  assert.notEqual(results[0].exitCode, 0)
  assert.equal(results[1].stdout.trim(), 'recovered')
  assert.equal(results[1].exitCode, 0)
})
