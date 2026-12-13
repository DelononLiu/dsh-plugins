import assert from 'node:assert/strict'
import { cp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { project, run } from './helpers.mjs'

const EXAMPLE = new URL('../../../eval/ai-project-example', import.meta.url).pathname

test('example project walks the full stage machine', async t => {
  const dir = await project(t)
  await cp(EXAMPLE, dir, { recursive: true })
  const id = 'T0001-login-fix'
  const path = join(dir, 'tasks', `${id}.md`)

  const check = await run(dir, `check ${id}`)
  assert.match(check.text, /✓ 契约检查通过/u)

  assert.equal((await run(dir, `submit ${id}`)).kind, 'success')
  assert.equal((await run(dir, `approve ${id}`)).kind, 'success')
  assert.match(await readFile(path, 'utf8'), /^stage: ready$/mu)

  assert.equal((await run(dir, `start ${id}`)).kind, 'success')
  assert.match(await readFile(path, 'utf8'), /^stage: executing$/mu)

  // Simulate the Worker hand-back for v1 (v2 automates task_submit).
  await writeFile(path, (await readFile(path, 'utf8')).replace('stage: executing', 'stage: br-review')
    .replace('<!-- Agent', '- verified locally\n\n<!-- Agent'))
  const review = await run(dir, `review ${id}`)
  assert.match(review.text, /受保护路径：✓ 未变化/u)

  assert.equal((await run(dir, `approve ${id}`)).kind, 'success')
  assert.equal((await run(dir, `close ${id}`)).kind, 'success')
  assert.match(await readFile(path, 'utf8'), /^stage: closed$/mu)

  // The sample's verify command still passes.
  const { execFileSync } = await import('node:child_process')
  execFileSync(process.execPath, ['--test', 'tests/auth.test.mjs'], { cwd: dir, stdio: 'pipe' })
})
