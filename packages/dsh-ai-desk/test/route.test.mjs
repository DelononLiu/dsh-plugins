/**
 * The loopback routes are the only write path for 项目区: GET /state and
 * POST /action. Serve them on an ephemeral port and go through real HTTP.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRoute, ROUTE_PATH } from '../src/route.js'

async function withServer(run) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-ai-desk-route-'))
  const route = createRoute({ stateFile: join(dir, 'state.json') })
  const server = createServer((req, res) => route.handler(req, res))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const base = `http://127.0.0.1:${address.port}${ROUTE_PATH}`
  try {
    await run(base)
  } finally {
    await new Promise((resolve) => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  }
}

test('state starts empty and actions persist through the real HTTP route', async () => {
  await withServer(async (base) => {
    const initial = await (await fetch(base + '/state')).json()
    assert.equal(initial.ok, true)
    assert.deepEqual(initial.state, { version: 3, projects: [], tasks: [] })

    const created = await (await fetch(base + '/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'createProject', name: 'route test' }),
    })).json()
    assert.equal(created.ok, true)
    assert.equal(created.state.projects[0].name, 'route test')

    const reloaded = await (await fetch(base + '/state')).json()
    assert.equal(reloaded.state.projects.length, 1)
  })
})

test('invalid actions return 400 and unknown paths return 404', async () => {
  await withServer(async (base) => {
    const bad = await fetch(base + '/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'createProject', name: '' }),
    })
    assert.equal(bad.status, 400)
    const payload = await bad.json()
    assert.equal(payload.ok, false)
    assert.match(payload.error, /项目名称不能为空/)

    const missing = await fetch(base + '/nope')
    assert.equal(missing.status, 404)
    const getAction = await fetch(base + '/action')
    assert.equal(getAction.status, 405)
  })
})
