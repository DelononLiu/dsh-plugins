import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { createRoute } from '../src/route.js'
import { createLocalFs } from './local-fs.mjs'
import { project } from './helpers.mjs'

function call(route, url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = { url, method, socket: { remoteAddress: '127.0.0.1' } }
    const chunks = []
    const res = {
      headersSent: false,
      writeHead(status, headers) { this.status = status; this.headers = headers },
      end(body) { resolve({ status: this.status, body: JSON.parse(body) }) },
    }
    try { route.handler(req, res) } catch (error) { reject(error) }
  })
}

test('route lists normalized tasks and returns one detail', async t => {
  const dir = await project(t)
  await mkdir(join(dir, 'tasks'), { recursive: true })
  await writeFile(join(dir, 'tasks', 'T0001-one.md'), [
    '---', 'id: T0001-one', 'number: 1', 'type: bug', 'title: One',
    'stage: draft', 'turn: human', 'created_at: 2026-01-01',
    'verify: ["A1: node --test tests/a.test.mjs"]',
    '---', '', '## 验收契约', '', '1. one', '',
  ].join('\n'))
  const route = createRoute({
    config: { root: '', tasksDir: 'tasks' },
    fs: createLocalFs(),
  })
  const list = await call(route, `/api/dsh-ai-project/tasks?cwd=${encodeURIComponent(dir)}`)
  assert.equal(list.status, 200)
  assert.equal(list.body.tasks.length, 1)
  assert.equal(list.body.tasks[0].id, 'T0001-one')
  assert.equal(list.body.tasks[0].stage, 'draft')
  const detail = await call(route, `/api/dsh-ai-project/task?cwd=${encodeURIComponent(dir)}&id=T0001-one`)
  assert.equal(detail.status, 200)
  assert.equal(detail.body.task.id, 'T0001-one')
  assert.match(detail.body.task.raw, /number: 1/u)
})

test('route refuses non-loopback callers', async () => {
  const route = createRoute({ config: { root: '', tasksDir: 'tasks' }, fs: createLocalFs() })
  const responded = await new Promise(resolve => route.handler(
    { url: '/api/dsh-ai-project/tasks', method: 'GET', socket: { remoteAddress: '10.0.0.8' } },
    { writeHead(status) { this.status = status }, end(body) { resolve({ status: this.status, body: JSON.parse(body) }) } },
  ))
  assert.equal(responded.status, 403)
  assert.equal(responded.body.ok, false)
})
