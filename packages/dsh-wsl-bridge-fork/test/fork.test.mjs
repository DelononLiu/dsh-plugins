/**
 * Fork-specific unit tests: the pieces this fork added or changed.
 * Run with `node --test test/`.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { UNC_ROOT, distroUnc, isDistributionPath, isUncRoot, parseWslUnc } from '../src/unc.js'
import { parseLxss, parseWslList, listDistributions } from '../src/distros.js'
import { WSL_ENTRY_NAME, rootListing, withWslRootEntry } from '../src/picker.js'
import { WRAPPED, patchMethod, patchPrototypeMethod } from '../src/patch.js'
import { isWslLauncher } from '../src/terminal.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

test('parseWslUnc accepts both share spellings and both slash styles', () => {
  assert.deepEqual(parseWslUnc('\\\\wsl.localhost\\Ubuntu\\home\\me'), { distro: 'Ubuntu', path: '/home/me' })
  assert.deepEqual(parseWslUnc('\\\\wsl$\\Ubuntu'), { distro: 'Ubuntu', path: '/' })
  assert.deepEqual(parseWslUnc('//wsl.localhost/Ubuntu/home/me/'), { distro: 'Ubuntu', path: '/home/me' })
  assert.equal(parseWslUnc('C:\\Users\\me'), undefined)
  assert.equal(parseWslUnc('\\\\wsl.localhost\\'), undefined)
  assert.equal(parseWslUnc(undefined), undefined)
})

test('isUncRoot matches only the synthetic parent', () => {
  assert.equal(isUncRoot(UNC_ROOT), true)
  assert.equal(isUncRoot('\\\\wsl.localhost'), true)
  assert.equal(isUncRoot('\\\\wsl.localhost\\Ubuntu'), false)
  assert.equal(isUncRoot(''), false)
})

test('distroUnc / isDistributionPath round-trip', () => {
  assert.equal(distroUnc('Ubuntu'), '\\\\wsl.localhost\\Ubuntu')
  assert.equal(isDistributionPath(distroUnc('Ubuntu')), true)
  assert.equal(isDistributionPath('\\\\wsl.localhost'), false)
})

test('parseLxss reads one block per distribution and the default GUID', () => {
  const text = [
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss',
    '    DefaultDistribution    REG_SZ    {aaaa}',
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{aaaa}',
    '    DistributionName    REG_SZ    openEuler-24.03',
    '    Version    REG_DWORD    0x2',
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss\\{bbbb}',
    '    DistributionName    REG_SZ    Ubuntu',
  ].join('\r\n')
  assert.deepEqual(parseLxss(text), [
    { name: 'openEuler-24.03', default: true },
    { name: 'Ubuntu', default: false },
  ])
})

test('parseWslList tolerates UTF-16 noise and duplicates', () => {
  assert.deepEqual(parseWslList('openEuler-24.03\r\nopenEuler-24.03\r\nUbuntu\r\n'), [
    { name: 'openEuler-24.03', default: false },
    { name: 'Ubuntu', default: false },
  ])
})

test('listDistributions answers with an array even where no WSL host exists', async () => {
  const distros = await listDistributions()
  assert.equal(Array.isArray(distros), true)
})

test('rootListing renders one row per distribution and no home ancestry', () => {
  const listing = rootListing([
    { name: 'openEuler-24.03', default: true },
    { name: 'Ubuntu', default: false },
  ])
  assert.equal(listing.path, UNC_ROOT)
  assert.equal(listing.home, '')
  assert.deepEqual(listing.crumbs, [{ name: UNC_ROOT, path: UNC_ROOT, hidden: false }])
  assert.deepEqual(listing.entries.map(entry => entry.name), ['openEuler-24.03 (default)', 'Ubuntu'])
  assert.deepEqual(listing.entries.map(entry => entry.path), [
    '\\\\wsl.localhost\\openEuler-24.03',
    '\\\\wsl.localhost\\Ubuntu',
  ])
  assert.equal(listing.truncated, false)
})

test('withWslRootEntry prepends once and is idempotent', () => {
  const entries = [{ name: 'Code', path: 'C:\\Code', hidden: false }]
  const once = withWslRootEntry(entries)
  assert.equal(once.length, 2)
  assert.equal(once[0].name, WSL_ENTRY_NAME)
  assert.equal(once[0].path, UNC_ROOT)
  assert.equal(withWslRootEntry(once), once)
})

test('patchMethod wraps, restores, and refuses to wrap its own replacement', () => {
  const owner = {
    value() { return 'original' },
  }
  const restore = patchMethod(owner, 'value', original => function (...args) {
    return 'wrapped:' + original.apply(this, args)
  })
  assert.equal(owner.value(), 'wrapped:original')
  assert.equal(owner.value[WRAPPED], true)
  const noop = patchMethod(owner, 'value', () => () => 'again')
  assert.equal(owner.value(), 'wrapped:original')
  noop()
  restore()
  assert.equal(owner.value(), 'original')
})

test('patchPrototypeMethod patches the implementation the instance calls', () => {
  class Service {
    capability() { return { kind: 'browse' } }
  }
  const service = new Service()
  const restore = patchPrototypeMethod(service, 'capability', original => function () {
    return { ...original.call(this), decorated: true }
  })
  assert.deepEqual(service.capability(), { kind: 'browse', decorated: true })
  restore()
  assert.deepEqual(service.capability(), { kind: 'browse' })
})

test('patchDirectoryPicker advertises the WSL root from the home level only', async () => {
  const { patchDirectoryPicker } = await import('../src/picker.js')
  const level = (path) => ({
    path: path ?? 'C:\\Users\\me',
    home: 'C:\\Users\\me',
    crumbs: [],
    entries: [{ name: 'Documents', path: 'C:\\Users\\me\\Documents', hidden: false }],
    truncated: false,
  })
  class Picker {
    capability() {
      return {
        kind: 'browse',
        list: async path => level(path),
        createDirectory: async () => 'unused',
      }
    }
  }
  const picker = new Picker()
  const restore = patchDirectoryPicker(picker, { warn() {} })
  const capability = picker.capability()
  const home = await capability.list(undefined)
  assert.equal(home.entries[0].name, WSL_ENTRY_NAME)
  assert.equal(home.entries.length, 2)
  const nested = await capability.list('C:\\Users\\me\\Documents')
  assert.deepEqual(nested.entries.map(entry => entry.name), ['Documents'])
  const root = await capability.list(UNC_ROOT)
  assert.equal(root.path, UNC_ROOT)
  assert.equal(root.crumbs.length, 1)
  restore()
  const plain = picker.capability()
  assert.equal(plain.decorated, undefined)
  const plainHome = await plain.list(undefined)
  assert.equal(plainHome.entries.length, 1)
})

test('patchDirectoryPicker leaves a non-browse capability alone', async () => {
  const { patchDirectoryPicker } = await import('../src/picker.js')
  class Native {
    capability() { return { kind: 'native', pick: async () => null } }
  }
  const native = new Native()
  const warnings = []
  patchDirectoryPicker(native, { warn: message => warnings.push(message) })
  assert.equal(native.capability().kind, 'native')
  assert.equal(warnings.length, 1)
})

test('isWslLauncher recognises wsl.exe and the legacy bash.exe launcher only', () => {
  assert.equal(isWslLauncher('C:\\Windows\\System32\\wsl.exe'), true)
  assert.equal(isWslLauncher('C:\\Windows\\System32\\bash.exe'), true)
  assert.equal(isWslLauncher('C:\\Program Files\\Git\\bin\\bash.exe'), false)
  assert.equal(isWslLauncher('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'), false)
})

test('client half applies the WSL composition to a blank distribution-workspace session', () => {
  const source = readFileSync(join(ROOT, 'client.js'), 'utf8')
  let plugin
  const fakeWindow = {
    __ModuleLoader__: {
      load: ({ factory }) => {
        plugin = factory(() => { throw new Error('no require expected') })
      },
    },
  }
  new Function('window', source)(fakeWindow)
  assert.equal(typeof plugin.apply, 'function')

  const run = (rows) => {
    const calls = []
    const ctx = {
      sessions: {
        list: {
          getSnapshot: () => ({ phase: 'ready', byId: rows, projectionsBySession: {} }),
          subscribe: () => () => {},
        },
      },
      remote: { agentPresets: { select: (id, preset) => { calls.push([id, preset]); return Promise.resolve({ ok: true }) } } },
      effect: (fn) => fn(),
      logger: {},
    }
    plugin.apply(ctx)
    return calls
  }

  const blankWsl = { id: 's1', blank: true, cwd: '\\\\wsl.localhost\\openEuler-24.03\\home\\me', retainedBy: { mainView: 1 }, projectionValues: { agentPreset: 'standard' } }
  assert.deepEqual(run({ s1: blankWsl }), [['s1', 'wsl']])
  assert.deepEqual(run({ s1: { ...blankWsl, blank: false } }), [])
  assert.deepEqual(run({ s1: { ...blankWsl, cwd: 'C:\\Users\\me' } }), [])
  assert.deepEqual(run({ s1: { ...blankWsl, projectionValues: { agentPreset: 'wsl' } } }), [])
  assert.deepEqual(run({ s1: { ...blankWsl, retainedBy: {} } }), [])
})

test('the package declares a web client half and a bundle patch', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
})

test('index.js loads and exports the mount contract', async () => {
  const module = await import('../index.js')
  assert.equal(module.name, 'dsh-wsl-bridge-fork')
  assert.deepEqual(module.inject, ['tools', 'subprocess', 'systemPrompt'])
  assert.equal(typeof module.apply, 'function')
})
