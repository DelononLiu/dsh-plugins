/**
 * COMMITS row decorations: a commit that is both the checked-out branch and
 * pushed to `origin` must show its local branch and its remote-tracking branch.
 * The row used to keep only the first `%D` decoration (`HEAD -> main`), so the
 * `origin/main` badge never appeared.
 *
 * The real client bundle is captured through a fake ModuleLoader and rendered
 * from a seeded hook snapshot; the commit shape comes from the real
 * `readCommits` on a temporary repository with remote-tracking refs.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureGit, readCommits } from '../src/git.js'

configureGit({})

let loadedDefinition
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      loadedDefinition = definition
    },
  },
}
await import(new URL('../client.js', import.meta.url).href)

/** Minimal React: enough to invoke function components of one seeded snapshot. */
let hookContext = null
const ReactStub = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
  useState(initial) {
    const index = hookContext.index++
    const seeded = hookContext.seeds === null ? undefined : hookContext.seeds[index]
    const value = seeded === undefined ? (typeof initial === 'function' ? initial() : initial) : seeded
    return [value, () => {}]
  },
  useRef(initial) {
    return { current: initial }
  },
  useEffect() {},
  useCallback(fn) {
    return fn
  },
  useMemo(fn) {
    return fn()
  },
}

const plugin = loadedDefinition.factory((name) => {
  if (name === 'react') return ReactStub
  throw new Error('unexpected client require: ' + name)
})

/** Register the panel against a minimal slots/locale scope and return it. */
function registeredComponents() {
  const registrations = []
  const scope = {
    effect() {
      return () => {}
    },
    sidebarRightTabs: { register() { return () => {} } },
    slots: {
      inject(name, fn) { fn() },
      register(meta, component) {
        registrations.push({ meta, component })
        return () => {}
      },
    },
  }
  plugin.apply({
    effect(fn) { fn(); return () => {} },
    locale: {
      register() { return () => {} },
      bind() { return (key) => key },
    },
    inject(names, callback) { callback(scope) },
  })
  return registrations
}

const registrations = registeredComponents()
const panel = registrations.find((entry) => entry.meta.name === 'sidebar.right.pane.tab')
assert.ok(panel, 'the right-sidebar panel slot is registered')

/** Expand function components with a hook snapshot until only host elements remain. */
function expand(node, seeds) {
  if (node === null || node === undefined || typeof node === 'boolean') return node
  if (typeof node === 'string' || typeof node === 'number') return node
  if (Array.isArray(node)) return node.map((child) => expand(child, null))
  if (typeof node.type === 'function') {
    const previous = hookContext
    hookContext = { seeds: seeds ?? null, index: 0 }
    let rendered
    try {
      rendered = node.type({
        ...node.props,
        children: node.children.length === 1 ? node.children[0] : node.children,
      })
    } finally {
      hookContext = previous
    }
    return expand(rendered, null)
  }
  return {
    type: node.type,
    props: node.props,
    children: node.children.map((child) => expand(child, null)),
  }
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('')
}

function findByClass(node, className, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findByClass(child, className, out)
    return out
  }
  if (typeof node.props?.className === 'string' && node.props.className.split(/\s+/u).includes(className)) out.push(node)
  for (const child of node.children ?? []) findByClass(child, className, out)
  return out
}

/** Render the panel in its post-`/status` + post-`/commits` state. */
function renderPanelTree(commits, action = '', extra = [], statusPatch = {}) {
  const status = {
    git: true,
    isRepo: true,
    vcs: 'git',
    cwd: '/repo',
    root: '/repo',
    branch: 'main',
    detached: false,
    head: commits[0]?.hash ?? null,
    ahead: 0,
    behind: 0,
    staged: [],
    changes: [],
    conflicts: [],
    branches: ['main'],
    worktrees: [{
      path: '/repo', cwd: '/repo', branch: 'main', head: commits[0]?.hash ?? '', primary: true,
      current: true, prunable: false,
    }],
  }
  Object.assign(status, statusPatch)
  const seeds = [
    status,
    false,
    '',
    '',
    { kind: 'list' },
    { loading: false, error: '', diff: null },
    { loading: false, error: '', detail: null, diff: null },
    { loading: false, error: '', list: commits, hasMore: false },
    50,
    true,
    0.5,
    false,
    null,
    action,
    ...extra,
  ]
  hookContext = { seeds, index: 0 }
  const tree = expand(panel.component({
    t: (key) => key,
    useSessions: () => '/repo',
    sessionId: 'session-1',
  }), seeds)
  hookContext = null
  return tree
}

function renderBadges(commits) {
  const tree = renderPanelTree(commits)
  return findByClass(tree, 'dsc-commitRow')
    .map((row) => findByClass(row, 'dsc-ref').map((badge) => ({
      label: textOf(badge),
      kind: badge.props['data-kind'],
      icon: badge.children.some((child) => child !== null && typeof child === 'object' && child.type === 'svg'),
    })))
}

function allNodes(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) allNodes(child, out)
    return out
  }
  out.push(node)
  for (const child of node.children ?? []) allNodes(child, out)
  return out
}

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
}

function makeRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sc-refs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, ['init', '-q', '-b', 'main'])
  git(dir, ['config', 'user.name', 'Test Author'])
  git(dir, ['config', 'user.email', 'author@example.com'])
  git(dir, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(dir, 'file.txt'), 'one\n')
  git(dir, ['add', 'file.txt'])
  git(dir, ['commit', '-q', '-m', 'first commit'])
  writeFileSync(join(dir, 'file.txt'), 'one\ntwo\n')
  git(dir, ['commit', '-q', '-am', 'second commit'])
  return dir
}

test('a pushed tip shows both its local branch and its origin branch', async (t) => {
  const dir = makeRepo(t)
  const tip = git(dir, ['rev-parse', 'HEAD']).trim()
  git(dir, ['update-ref', 'refs/remotes/origin/main', tip])
  git(dir, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'])

  const history = await readCommits(dir, { limit: 10 })
  assert.equal(history.ok, true)
  const [head] = history.commits
  assert.deepEqual(head.refs, [
    { name: 'main', kind: 'head' },
    { name: 'origin/main', kind: 'remote' },
  ], 'origin/HEAD is an alias and is dropped')

  assert.deepEqual(renderBadges(history.commits), [
    [
      { label: 'main', kind: 'head', icon: true },
      { label: 'origin/main', kind: 'remote', icon: true },
    ],
    [],
  ])
})

test('remote-tracking branches and tags keep their own badges', async (t) => {
  const dir = makeRepo(t)
  const first = git(dir, ['rev-parse', 'HEAD~1']).trim()
  git(dir, ['update-ref', 'refs/remotes/origin/release', first])
  git(dir, ['tag', 'v1.0.0', first])
  git(dir, ['branch', 'feature/z', first])

  const history = await readCommits(dir, { limit: 10 })
  assert.equal(history.ok, true)
  assert.deepEqual(renderBadges(history.commits), [
    [{ label: 'main', kind: 'head', icon: true }],
    [
      { label: 'feature/z', kind: 'branch', icon: true },
      { label: 'origin/release', kind: 'remote', icon: true },
      { label: 'v1.0.0', kind: 'tag', icon: true },
    ],
  ])
})

test('badge palette follows VS Code: solid blue head, solid purple remote', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /data-kind="head"\][^}]*background:#1a5cff/u)
  assert.match(source, /data-kind="remote"\]\)?\{[^}]*background:#652d90/u)
})

test('COMMITS toolbar: the active action spins its own icon and leaves the list alone', async (t) => {
  const dir = makeRepo(t)
  const history = await readCommits(dir, { limit: 10 })
  for (const action of ['refresh', 'fetch', 'pull', 'push']) {
    const tree = renderPanelTree(history.commits, action)
    const buttons = allNodes(tree).filter((node) => node.type === 'button'
      && typeof node.props?.['aria-label'] === 'string'
      && node.props['aria-label'].startsWith('action.'))
    assert.deepEqual(buttons.map((button) => button.props['aria-label']).sort(), [
      'action.fetch', 'action.pull', 'action.push', 'action.refresh',
    ])
    for (const button of buttons) {
      const name = button.props['aria-label'].slice('action.'.length)
      const glyph = allNodes(button).find((node) => typeof node.props?.className === 'string'
        && node.props.className.includes('dsc-toolGlyph'))
      assert.ok(glyph, 'toolbar icon glyph is missing')
      assert.equal(glyph.props.className.includes('dsc-toolGlyphSpin'), name === action)
      assert.equal(button.props.disabled, name !== action)
      assert.equal(button.props['aria-busy'], name === action ? 'true' : undefined)
      if (name === action) {
        // Busy 时显示的是旋转的 loading 弧线，不是把语义图标本身转起来。
        const d = allNodes(glyph).find((node) => node.type === 'path')?.props?.d ?? ''
        assert.match(d, /^M13\.5 8\.5C13\.224/u)
      }
    }
    assert.equal(findByClass(tree, 'dsc-commitRow').length, history.commits.length, 'rows stay rendered')
  }
})

test('toolbar spin uses a CSS rotation rather than swapping the list', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /\.dsc-toolGlyphSpin\{animation:dsc-tool-spin 1s linear infinite\}/u)
  assert.match(source, /@keyframes dsc-tool-spin\{to\{transform:rotate\(360deg\)\}\}/u)
})

test('COMMITS rows: no commit id; first row of a day shows MM-DD HH:mm, later rows HH:mm, days divided', () => {
  const base = { author: 'A', email: 'a@b.c', refs: [] }
  const commits = [
    { ...base, hash: '1'.repeat(40), shortHash: '1111111', subject: 'noon', time: new Date(2026, 11, 17, 11, 2).getTime() },
    { ...base, hash: '2'.repeat(40), shortHash: '2222222', subject: 'morning', time: new Date(2026, 11, 17, 9, 22).getTime() },
    { ...base, hash: '3'.repeat(40), shortHash: '3333333', subject: 'late', time: new Date(2026, 11, 16, 23, 15).getTime() },
    { ...base, hash: '4'.repeat(40), shortHash: '4444444', subject: 'early', time: new Date(2026, 11, 16, 8, 5).getTime() },
  ]
  const tree = renderPanelTree(commits)
  assert.equal(findByClass(tree, 'dsc-commitHash').length, 0, 'commit id is not shown')
  assert.deepEqual(findByClass(tree, 'dsc-commitTime').map(textOf), [
    '12-17 11:02', '09:22', '12-16 23:15', '08:05',
  ])
  const rows = findByClass(tree, 'dsc-commitRow')
  assert.equal(rows.length, 4)
  for (const row of rows) {
    assert.doesNotMatch(textOf(row), /\b[0-9a-f]{7}\b/u, 'short hash must not appear in the row')
  }
  assert.equal(findByClass(tree, 'dsc-commitDaySep').length, 1, 'one divider between the two days')
})

test('REPOSITORIES header counts rows; the primary row shows its branch on the right', () => {
  const commit = { hash: 'a'.repeat(40), shortHash: 'aaaaaaa', author: 'A', email: 'a@b.c', time: 1700000000000, refs: [], subject: 'x' }
  const tree = renderPanelTree([commit])
  assert.equal(findByClass(tree, 'dsc-repositories').length, 1)
  const head = findByClass(tree, 'dsc-repoHead')[0]
  assert.ok(head, 'REPOSITORIES header exists')
  assert.equal(head.props['aria-expanded'], true)
  assert.deepEqual(findByClass(head, 'dsc-count').map(textOf), ['1'])
  assert.equal(textOf(head).includes('repos.title'), true)
  assert.equal(textOf(findByClass(tree, 'dsc-wtName')[0]), 'REPO')
  assert.equal(textOf(findByClass(tree, 'dsc-wtBranchName')[0]), 'main')
  assert.equal(allNodes(findByClass(tree, 'dsc-wtBranch')[0]).some((node) => node.type === 'svg'), true)
})

test('section titles use CHANGES / COMMITS English labels in both locales', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const line of [
    "'changes.unstaged': 'Changes'",
    "'changes.staged': 'Staged Changes'",
    "'changes.conflicts': 'Merge Changes'",
    "'commits.title': 'Commits'",
    "'repos.title': 'Repositories'",
  ]) {
    assert.equal(source.split(line).length - 1, 2, line + ' must be in zh and en dictionaries')
  }
})

function graphCommit(hash, parents, time) {
  return { hash: hash.repeat(40), shortHash: hash.repeat(7), author: 'A', email: 'a@b.c', refs: [], subject: 'commit ' + hash, parents, time }
}

test('COMMITS graph: a linear history stays in one lane, connected top to bottom, one colour', () => {
  const c3 = graphCommit('3', [], 1700000003000)
  const c2 = graphCommit('2', [c3.hash], 1700000002000)
  const c1 = graphCommit('1', [c2.hash], 1700000001000)
  const tree = renderPanelTree([c1, c2, c3])
  const graphs = findByClass(tree, 'dsc-commitGraph')
  assert.equal(graphs.length, 3)
  const circles = graphs.map((g) => allNodes(g).find((node) => node.type === 'circle'))
  assert.deepEqual(circles.map((circle) => circle.props.fill), ['#FFB000', '#FFB000', '#FFB000'])
  // top row → down only; middle → up + down; bottom → up only: the chain is unbroken.
  assert.deepEqual(graphs.map((g) => allNodes(g).filter((node) => node.type === 'line').length), [1, 2, 1])
})

test('COMMITS graph: a merge forks a second coloured lane and joins the parent back in', () => {
  const root = graphCommit('4', [], 1700000004000)
  const left = graphCommit('2', [root.hash], 1700000002000)
  const right = graphCommit('3', [root.hash], 1700000003000)
  const merge = graphCommit('1', [left.hash, right.hash], 1700000001000)
  const tree = renderPanelTree([merge, left, right, root])
  const graphs = findByClass(tree, 'dsc-commitGraph')
  assert.equal(graphs.length, 4)
  const circles = graphs.map((g) => allNodes(g).find((node) => node.type === 'circle'))
  assert.deepEqual(circles.map((circle) => circle.props.fill), ['#FFB000', '#FFB000', '#DC267F', '#FFB000'])
  // merge row forks into the new lane; the branch row joins back into lane 0.
  assert.equal(allNodes(graphs[0]).filter((node) => node.type === 'path').length, 1)
  assert.equal(allNodes(graphs[2]).filter((node) => node.type === 'path').length, 1)
  assert.ok(allNodes(graphs[1]).some((node) => node.type === 'line' && node.props.key === 'pass:1'))
})

test('readCommits supplies the parent hashes the graph is drawn from', async (t) => {
  const dir = makeRepo(t)
  const history = await readCommits(dir, { limit: 10 })
  assert.equal(history.ok, true)
  const [head, parent] = history.commits
  assert.deepEqual(head.parents, [parent.hash])
  assert.deepEqual(parent.parents, [])
})

test('commit expansion: clicking a row seeds an inline changed-file list; hover callbacks are wired', () => {
  const hash = 'a'.repeat(40)
  const commit = { hash, shortHash: 'aaaaaaa', author: 'A', email: 'a@b.c', refs: [], time: 1700000000000, subject: 'subject', parents: [] }
  const entry = { loading: false, error: '', detail: null, patch: '', files: [
    { status: 'M', path: 'src/a.js' },
    { status: 'A', path: 'new.txt' },
  ] }
  const collapsed = renderPanelTree([commit])
  assert.equal(findByClass(collapsed, 'dsc-commitFiles').length, 0)
  assert.equal(findByClass(collapsed, 'dsc-commitRow')[0].props['aria-expanded'], false)

  const expanded = renderPanelTree([commit], '', [true, hash, { [hash]: entry }])
  const row = findByClass(expanded, 'dsc-commitRow')[0]
  assert.equal(row.props['aria-expanded'], true)
  assert.equal(typeof row.props.onMouseEnter, 'function')
  assert.equal(typeof row.props.onMouseLeave, 'function')
  assert.equal(typeof row.props.onClick, 'function')
  const files = findByClass(expanded, 'dsc-commitFile')
  assert.equal(files.length, 2)
  assert.match(textOf(findByClass(expanded, 'dsc-commitFiles')[0]), /src\/a\.js/u)
  assert.match(textOf(findByClass(expanded, 'dsc-commitFiles')[0]), /new\.txt/u)
  assert.equal(typeof files[0].props.onMouseEnter, 'function')
})

test('commit hover: a full-sidebar-width detail card lists the commit files', () => {
  const hash = 'b'.repeat(40)
  const commit = { hash, shortHash: 'bbbbbbb', author: 'A', email: 'a@b.c', refs: [], time: 1700000000000, subject: 'subject', parents: [] }
  const entry = {
    loading: false,
    error: '',
    detail: { subject: 'Hover subject', author: 'A', email: 'a@b.c', shortHash: 'bbbbbbb', time: 1700000000000, stat: '1 file changed', body: '' },
    patch: '',
    files: [{ status: 'M', path: 'src/a.js' }],
  }
  const tree = renderPanelTree([commit], '', [true, '', { [hash]: entry }, { hash, style: { top: 10 } }])
  const cards = findByClass(tree, 'dsc-hoverCard')
  assert.equal(cards.length, 1)
  assert.equal(cards[0].props['data-dsc-hover'], 'commit')
  assert.deepEqual(cards[0].props.style, { top: 10 })
  const text = textOf(cards[0])
  assert.match(text, /Hover subject/u)
  assert.match(text, /src\/a\.js/u)
  assert.match(text, /commitDetail\.files/u)
})

test('file hover: shows only the hovered file section of the commit patch', () => {
  const hash = 'c'.repeat(40)
  const commit = { hash, shortHash: 'ccccccc', author: 'A', email: 'a@b.c', refs: [], time: 1700000000000, subject: 'subject', parents: [] }
  const patch = [
    'diff --git a/src/a.js b/src/a.js',
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -1 +1 @@',
    '-old',
    '+new',
    'diff --git a/new.txt b/new.txt',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/new.txt',
    '@@ -0,0 +1 @@',
    '+hello',
  ].join('\n')
  const entry = { loading: false, error: '', detail: null, patch, files: [
    { status: 'M', path: 'src/a.js' },
    { status: 'A', path: 'new.txt' },
  ] }
  const tree = renderPanelTree([commit], '', [true, '', { [hash]: entry }, null, { hash, path: 'src/a.js', style: { top: 20 } }])
  const cards = findByClass(tree, 'dsc-hoverCard')
  assert.equal(cards.length, 1)
  assert.equal(cards[0].props['data-dsc-hover'], 'file')
  const text = textOf(cards[0])
  assert.match(text, /\+new/u)
  assert.doesNotMatch(text, /\+hello/u)
})

test('hover intent waits before a card appears; stale-host responses fall back to parsing the patch', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /const HOVER_DELAY_MS = 1500/u)
  assert.match(source, /const FILE_HOVER_DELAY_MS = 1000/u)
  assert.ok(source.includes('}, FILE_HOVER_DELAY_MS)'))
  assert.match(source, /hoverTimerRef\.current = setTimeout\(\(\) => \{/u)
  assert.match(source, /function filesFromPatch\(patch\)/u)
  assert.match(source, /const files = hostFiles === null \|\| \(hostFiles\.length === 0 && patch\.trim\(\) !== ''\)/u)
})

test('file diff preview is portalled to body and fixed to the left of the right Sidebar', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /ReactDOM\.createPortal\(hoverFileCard, document\.body\)/u)
  assert.ok(source.includes('.dsc-fileHoverCard{position:fixed;left:auto;right:auto;z-index:60;overflow-y:auto;overscroll-behavior:contain;pointer-events:auto;max-height:min(60vh,480px)}'))
  assert.match(source, /right: Math\.max\(0, window\.innerWidth - rect\.left\) \+ 'px'/u)
  assert.match(source, /width = Math\.min\(760, Math\.max\(320, rect\.left - 24\)\)/u)
  // top follows the pointer's y at hover time (clamped), not the sidebar top.
  assert.match(source, /const pointerY = typeof event\?\.clientY === 'number' \? event\.clientY : undefined/u)
  assert.match(source, /const pointer = typeof pointerY === 'number' && Number\.isFinite\(pointerY\) \? pointerY : rect\.top \+ 24/u)
  // fixed max height + scrollable card that survives the pointer travelling into it.
  assert.match(source, /max-height:min\(60vh,480px\)/u)
  assert.ok(source.includes('onMouseEnter: () => clearHoverHideTimer()'))
  assert.ok(source.includes('HOVER_HIDE_DELAY_MS = 300'))
})

test('expanded changed-file rows use the hand (pointer) cursor on hover', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /\.dsc-commitFile\{[^}]*cursor:pointer/u)
})

test('CHANGES sections fold from their header toggle (default expanded)', () => {
  const commit = graphCommit('1', [], 1700000001000)
  const change = { path: 'src/a.txt', code: 'M' }
  const tree = renderPanelTree([commit], '', [], { changes: [change] })
  const toggles = findByClass(tree, 'dsc-sectionToggle')
  assert.equal(toggles.length, 1)
  assert.equal(toggles[0].props['aria-expanded'], true)
  assert.equal(findByClass(tree, 'dsc-row').length, 1)
  assert.match(textOf(toggles[0]), /changes\.unstaged/u)

  const hidden = renderPanelTree([commit], '', [undefined, undefined, undefined, undefined, undefined, { changes: true }], { changes: [change] })
  const hiddenToggle = findByClass(hidden, 'dsc-sectionToggle')[0]
  assert.equal(hiddenToggle.props['aria-expanded'], false)
  assert.equal(findByClass(hidden, 'dsc-row').length, 0)
  assert.equal(typeof hiddenToggle.props.onClick, 'function')
})

test('REPOSITORIES: upper-case primary root folds the linked worktrees below it', () => {
  const commit = graphCommit('1', [], 1700000001000)
  const worktrees = [
    { path: '/repo', cwd: '/repo', branch: 'main', head: commit.hash.slice(0, 7), primary: true, current: true, prunable: false },
    { path: '/repo-wt', cwd: '/repo-wt', branch: 'feat/x', head: commit.hash.slice(0, 7), primary: false, current: false, prunable: false },
  ]
  const tree = renderPanelTree([commit], '', [], { worktrees })
  assert.deepEqual(findByClass(tree, 'dsc-wtName').map(textOf), ['REPO', 'repo-wt'])
  assert.equal(findByClass(tree, 'dsc-wtRow').length, 2)
  const toggle = findByClass(tree, 'dsc-wtToggle')[0]
  assert.ok(toggle, 'primary worktree has the fold chevron')
  assert.equal(toggle.props['aria-expanded'], true)
  assert.equal(typeof toggle.props.onClick, 'function')

  const folded = renderPanelTree([commit], '', [undefined, undefined, undefined, undefined, undefined, undefined, false], { worktrees })
  assert.deepEqual(findByClass(folded, 'dsc-wtName').map(textOf), ['REPO'])
  assert.equal(findByClass(folded, 'dsc-wtRow').length, 1)
  assert.equal(findByClass(folded, 'dsc-wtToggle')[0].props['aria-expanded'], false)
  const repoBox = findByClass(folded, 'dsc-repositories')[0]
  assert.deepEqual(findByClass(repoBox, 'dsc-count').map(textOf), ['2'], 'the REPOSITORIES count stays the total')
})
