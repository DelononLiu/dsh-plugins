/**
 * The workbench entry is a pair of slot registrations. Exercise the real client
 * module through a fake ModuleLoader so the sidebar id, ordering, label and
 * page shell stay wired together.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const pkgDir = new URL('../', import.meta.url)

test('manifest ships the client half as a bundle', () => {
  assert.equal(pkg.name, 'dsh-ai-desk')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.main, 'index.js')
  assert.equal(pkg.exports['./client'], './client.js')
})

test('client registers the 工作台 panellist entry and its page', async () => {
  let loaded
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        loaded = definition
      },
    },
  }
  await import(new URL('client.js', pkgDir))

  assert.equal(loaded.id, 'dsh-ai-desk')
  const fakeReact = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
  }
  const plugin = loaded.factory((name) => {
    if (name === 'react') return fakeReact
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected client require: ${name}`)
  })

  const registrations = []
  const dictionaries = {}
  const ctx = {
    effect(fn) {
      fn()
      return () => {}
    },
    locale: {
      register(ns, dict) {
        dictionaries[ns] = dict
        return () => {}
      },
      bind(ns) {
        return (key) => dictionaries[ns].zh[key] ?? key
      },
    },
    slots: {
      inject(name, fn) {
        fn()
      },
      register(meta, component) {
        registrations.push({ meta, component })
        return () => {}
      },
    },
  }

  plugin.apply(ctx)

  assert.deepEqual(plugin.inject, ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'uiSession', 'uiSession.sessionStatus'])
  assert.deepEqual(Object.keys(dictionaries.aiDesk.zh).sort(), Object.keys(dictionaries.aiDesk.en).sort())

  const entry = registrations.find((r) => r.meta.name === 'sidebar.panellist')
  const page = registrations.find((r) => r.meta.name === 'main')
  assert.ok(entry, 'sidebar.panellist registration is missing')
  assert.ok(page, 'main slot registration is missing')
  assert.equal(entry.meta.id, 'ai-desk')
  assert.ok(entry.meta.order < 0, 'the workbench entry must sort before the built-in rows')
  assert.equal(entry.meta.label(), '工作台')

  assert.equal(page.meta.key, 'ai-desk')
  assert.equal(page.meta.locale, entry.meta.locale)

  const menu = registrations.find((r) => r.meta.name === 'sidebar.workspaces.session.menu.item')
  assert.ok(menu, 'session context-menu registration is missing')
  assert.equal(menu.meta.id, 'dsh-ai-desk/task-link')
  assert.ok(menu.meta.order > 500, 'the task link row follows the official and focus-session entries')

  const tree = page.component({ t: (key) => dictionaries.aiDesk.zh[key] ?? key })
  const rendered = JSON.stringify(tree)
  assert.match(rendered, /"data-ai-desk"\s*:\s*"page"/)
  assert.match(rendered, /工作台/)
  assert.doesNotMatch(rendered, /个人 AI IDE/)
})
