/**
 * dsh-focus-session 左侧栏「置顶」区测试：只读镜像固定会话并注入官方侧边栏
 * （regionArea 之前），订阅 settings/会话列表变更实时同步，点击打开会话，
 * React 重排/重挂自愈，折叠态经 CSS 隐藏。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { derivePinnedRows, moveInOrder, sidebarSeat, startPinnedStrip, type PinnedList, type PinnedStripDeps } from '../src/client/PinnedStrip.ts'
import type { PendingInteractionKind } from '../src/client/session-status'
import { closeRowMenu } from '../src/client/menu.ts'
import { closeTagEditor } from '../src/client/tags.ts'

/** 官方 SidebarRoot.module.css 的 hash 类前缀（css-modules 形式）。 */
const H = (name: string): string => `_${name}_abc123`

/** 构建官方结构侧边栏（SidebarRoot.tsx 树）：root > logoRow/newSession/regionArea/footArea。 */
function buildSidebar(): HTMLElement {
  const root = document.createElement('div')
  root.dataset.pane = 'sidebar'
  root.className = H('root')

  const logoRow = document.createElement('div')
  logoRow.className = H('logoRow')
  const newSession = document.createElement('button')
  newSession.className = H('newSession')
  logoRow.appendChild(newSession)

  const region = document.createElement('div')
  region.className = H('regionArea')
  const browser = document.createElement('div')
  browser.className = H('root')
  region.appendChild(browser)

  const foot = document.createElement('div')
  foot.className = H('footArea')

  root.append(logoRow, newSession, region, foot)
  document.body.appendChild(root)
  return root
}

/** 在官方侧栏里渲染官方会话行（`data-row-key=session:<id>` + `aria-selected`）——
 *  模拟官方侧栏的当前会话选中态（见 src/client/currentSession.ts）。 */
function renderOfficialRows(ids: string[], selected?: string): void {
  const region = document.querySelector('[class*="regionArea"]') ?? document.body
  for (const id of ids) {
    const row = document.createElement('div')
    row.setAttribute('data-row-key', `session:${id}`)
    row.setAttribute('role', 'treeitem')
    row.setAttribute('aria-selected', String(id === selected))
    region.appendChild(row)
  }
}

/** 切换官方选中行（只改 `aria-selected`，模拟用户切会话）。 */
function selectOfficial(id: string | null): void {
  document.querySelectorAll('[data-row-key^="session:"]').forEach((row) => {
    row.setAttribute('aria-selected', String(row.getAttribute('data-row-key') === `session:${id}`))
  })
}

/** 状态 + 订阅记录 harness（settings/list/pending 三个可手动触发的变更源）。 */
interface Harness {
  pinned: string[]
  ids: string[]
  byId: Record<string, { displayTitle?: string; running?: boolean; completed?: boolean; parentId?: string; origin?: string }>
  opened: string[]
  settingCbs: Array<() => void>
  listCbs: Array<() => void>
  pendingCbs: Array<() => void>
  tags: Record<string, { text: string; tone?: string }[]>
  tagCbs: Array<() => void>
  pending: Record<string, PendingInteractionKind>
  renamed: Array<{ id: string; title: string }>
}

function makeHarness(): Harness {
  return {
    pinned: [],
    ids: [],
    byId: {},
    opened: [],
    settingCbs: [],
    listCbs: [],
    pendingCbs: [],
    tags: {},
    tagCbs: [],
    pending: {},
    renamed: [],
  }
}

function makeDeps(h: Harness): PinnedStripDeps {
  const list: PinnedList = {
    getSnapshot: () => ({ ids: h.ids, byId: h.byId as Record<string, { displayTitle?: string; running?: boolean; completed?: boolean; parentId?: string; origin?: string }> }),
    subscribe: (fn) => { h.listCbs.push(fn); return () => {} },
  }
  return {
    getPinned: () => h.pinned,
    subscribeSettings: (fn) => { h.settingCbs.push(fn); return () => {} },
    sessions: list,
    open: (id) => { h.opened.push(id) },
    setPinned: (ids) => {
      h.pinned = [...ids]
      // 模拟真实 settings.set：写回后触发 settings 订阅 → sync 收敛。
      h.settingCbs.forEach((cb) => cb())
    },
    getTags: (id) => h.tags[id] ?? [],
    setTags: (id, tags) => {
      if (tags.length === 0) delete h.tags[id]
      else h.tags[id] = tags.map((t) => ({ ...t }))
      h.tagCbs.forEach((cb) => cb())
    },
    subscribeTags: (fn) => { h.tagCbs.push(fn); return () => {} },
    pendingKindOf: (id) => h.pending[id],
    subscribePending: (fn) => { h.pendingCbs.push(fn); return () => {} },
    officialActions: {
      fork: async () => {},
      displayTitleOf: (id) => h.byId[id]?.displayTitle ?? id,
      rename: async (id, title) => { h.renamed.push({ id, title }) },
    },
  }
}

function stripEl(): HTMLElement | null {
  return document.querySelector('[data-dsh-pinned-strip]')
}

function rowIds(): string[] {
  const el = stripEl()
  if (el === null) return []
  return Array.from(el.querySelectorAll('[data-dsh-pinned-row]'))
    .map((row) => (row as HTMLElement).dataset.sessionId ?? '')
}

function rowTitles(): string[] {
  const el = stripEl()
  if (el === null) return []
  return Array.from(el.querySelectorAll('[data-dsh-pinned-title]'))
    .map((row) => row.textContent ?? '')
}

function rowEls(): HTMLElement[] {
  const el = stripEl()
  return el === null ? [] : Array.from(el.querySelectorAll<HTMLElement>('[data-dsh-pinned-row]'))
}

describe('derivePinnedRows', () => {
  const byId = { a: { displayTitle: '会话甲' }, b: {}, c: { displayTitle: '会话丙' } }

  it('按钉顺序派生，剔除已不存在的会话并去重', () => {
    const rows = derivePinnedRows(['b', 'a', 'b', 'ghost'], { ids: ['a', 'b', 'c'], byId }, 'a')
    expect(rows.map((r) => r.id)).toEqual(['b', 'a'])
  })

  it('标题取 displayTitle，缺省回退 id；current 只在钉内标记', () => {
    const rows = derivePinnedRows(['b', 'a', 'c'], { ids: ['a', 'b', 'c'], byId }, 'c')
    expect(rows.map((r) => [r.title, r.current])).toEqual([
      ['b', false],
      ['会话甲', false],
      ['会话丙', true],
    ])
  })

  it('current 不在钉内 / null 时不标任何行', () => {
    const rows = derivePinnedRows(['a'], { ids: ['a'], byId }, null)
    expect(rows[0].current).toBe(false)
  })
})

describe('startPinnedStrip', () => {
  let h: Harness
  let disposers: Array<() => void>

  beforeEach(() => {
    buildSidebar()
    h = makeHarness()
    h.pinned = ['a', 'b']
    h.ids = ['a', 'b', 'c']
    h.byId = { a: { displayTitle: '会话甲' }, b: {}, c: { displayTitle: '会话丙' } }
    disposers = []
  })

  afterEach(() => {
    for (const d of disposers) d()
    document.body.innerHTML = ''
  })

  it('把置顶区插到 regionArea 之前，标题+行按钉顺序渲染', () => {
    disposers.push(startPinnedStrip(makeDeps(h)))
    const root = document.querySelector('[data-pane="sidebar"]') as HTMLElement
    const strip = stripEl()
    expect(strip).not.toBeNull()
    // 目标位置：「更多」之后、「工作区」之前 —— regionArea 的首个子节点
    const region = root.querySelector('[class*="regionArea"]') as HTMLElement
    expect(strip?.parentElement).toBe(region)
    expect(region.firstElementChild).toBe(strip)
    expect(strip?.querySelector('[data-dsh-pinned-label]')?.textContent).toBe('置顶区')
    expect(rowIds()).toEqual(['a', 'b'])
    expect(rowTitles()).toEqual(['1. 会话甲', '2. b'])
  })

  it('无固定会话时不注入（无空置顶区残留）', () => {
    h.pinned = []
    disposers.push(startPinnedStrip(makeDeps(h)))
    expect(stripEl()).toBeNull()
  })

  it('点击置顶行 = 打开对应会话', () => {
    disposers.push(startPinnedStrip(makeDeps(h)))
    const rows = stripEl()?.querySelectorAll('[data-dsh-pinned-row]') ?? []
    ;(rows[1] as HTMLElement).click()
    expect(h.opened).toEqual(['b'])
  })

  it('settings/list 变更实时同步：取消钉删行、会话消失滤行', () => {
    disposers.push(startPinnedStrip(makeDeps(h)))
    // 取消钉 a（settings 变更）→ 只剩 b
    h.pinned = ['b']
    h.settingCbs.forEach((cb) => cb())
    expect(rowIds()).toEqual(['b'])
    expect(rowTitles()).toEqual(['1. b'])

    // b 会话被归档消失（list 变更）→ 无钉 → 整区移除
    h.ids = ['c']
    h.listCbs.forEach((cb) => cb())
    expect(stripEl()).toBeNull()
  })

  it('当前会话标记来自官方选中行（aria-selected=true）：X 行有、其它行无', () => {
    renderOfficialRows(['a', 'b', 'c'], 'a')
    disposers.push(startPinnedStrip(makeDeps(h)))
    const rows = rowEls()
    expect(rows[0].hasAttribute('data-dsh-pinned-current')).toBe(true)
    expect(rows[0].getAttribute('aria-current')).toBe('true')
    expect(rows[1].hasAttribute('data-dsh-pinned-current')).toBe(false)
    expect(rows[1].hasAttribute('aria-current')).toBe(false)
  })

  it('官方选中切到另一会话 → 标记移动（观察 aria-selected）', async () => {
    renderOfficialRows(['a', 'b', 'c'], 'a')
    disposers.push(startPinnedStrip(makeDeps(h)))
    expect(rowEls()[0].hasAttribute('data-dsh-pinned-current')).toBe(true)

    selectOfficial('b')
    await vi.waitFor(() => {
      expect(rowEls()[0].hasAttribute('data-dsh-pinned-current')).toBe(false)
      expect(rowEls()[1].hasAttribute('data-dsh-pinned-current')).toBe(true)
    })
  })

  it('官方无选中行（含全 false）/ 无会话行 → 我们所有行都不带标记', () => {
    renderOfficialRows(['a', 'b', 'c']) // 全 aria-selected="false"
    disposers.push(startPinnedStrip(makeDeps(h)))
    expect(rowEls().every((el) => !el.hasAttribute('data-dsh-pinned-current'))).toBe(true)

    selectOfficial(null)
    expect(rowEls().every((el) => !el.hasAttribute('aria-current'))).toBe(true)
  })

  it('dispose 后官方选中变化不再触发同步（观察者已断开，无泄漏）', async () => {
    renderOfficialRows(['a', 'b', 'c'], 'a')
    const dispose = startPinnedStrip(makeDeps(h))
    expect(stripEl()).not.toBeNull()
    dispose()
    expect(stripEl()).toBeNull()

    selectOfficial('b')
    await new Promise((resolve) => { setTimeout(resolve, 0) })
    expect(stripEl()).toBeNull()
  })

  it('React 重排移除后自愈重插（MutationObserver）', async () => {
    disposers.push(startPinnedStrip(makeDeps(h)))
    const strip = stripEl()
    expect(strip).not.toBeNull()
    strip?.remove()
    expect(stripEl()).toBeNull()
    await vi.waitFor(() => {
      expect(stripEl()).not.toBeNull()
      expect(rowIds()).toEqual(['a', 'b'])
    })
  })

  it('注入样式含官方折叠（rail）隐藏规则', () => {
    disposers.push(startPinnedStrip(makeDeps(h)))
    const tag = document.querySelector('style[data-plugin-css="@dsh-focus-session/pinned-strip"]')
    expect(tag).not.toBeNull()
    const css = (tag as HTMLStyleElement).textContent ?? ''
    expect(css).toContain('[data-sidebar-collapsed] [data-dsh-pinned-strip]{display:none}')
    expect(css).toContain('var(--dsw-alias-state-business-primary)')
  })

  it('侧边栏未渲染 / 无 regionArea 时不报错，DOM 出现后自愈', async () => {
    document.body.innerHTML = ''
    disposers.push(startPinnedStrip(makeDeps(h)))
    buildSidebar()
    await vi.waitFor(() => {
      expect(stripEl()).not.toBeNull()
      expect(rowIds()).toEqual(['a', 'b'])
    })
  })

  it('disposer 清理：退订、移除置顶区（样式常驻）', () => {
    const dispose = startPinnedStrip(makeDeps(h))
    const strip = stripEl()
    expect(strip).not.toBeNull()
    dispose()
    expect(stripEl()).toBeNull()
    expect(document.querySelector('style[data-plugin-css="@dsh-focus-session/pinned-strip"]')).not.toBeNull()
  })

  it('运行中会话 → 状态槽渲染追逐矩阵，tooltip 带「运行中」；空闲行无点、纯标题', () => {
    h.byId.a = { ...h.byId.a, running: true }
    disposers.push(startPinnedStrip(makeDeps(h)))
    const rows = rowEls()
    expect(rows[0].querySelector('.dsh-pinned-matrix')).not.toBeNull()
    expect(rows[0].title).toBe('运行中 · 会话甲')
    expect(rows[1].querySelector('.dsh-pinned-dot, .dsh-pinned-matrix')).toBeNull()
    expect(rows[1].title).toBe('b')
  })

  it('completed → done 圆点 +「已完成」tooltip', () => {
    h.byId.a = { ...h.byId.a, completed: true }
    disposers.push(startPinnedStrip(makeDeps(h)))
    const rows = rowEls()
    const dot = rows[0].querySelector<HTMLElement>('.dsh-pinned-dot')
    expect(dot?.dataset.state).toBe('done')
    expect(rows[0].title).toBe('已完成 · 会话甲')
  })

  it('running 子代理（origin=subagent）挂在祖先 → 祖先行 ongoing + 计数 tooltip', () => {
    h.byId.sub1 = { origin: 'subagent', parentId: 'a', running: true }
    disposers.push(startPinnedStrip(makeDeps(h)))
    const rows = rowEls()
    expect(rows[0].querySelector('.dsh-pinned-matrix')).not.toBeNull()
    expect(rows[0].title).toBe('1 个子代理运行 · 会话甲')
  })

  it('pending（approval）盖过 running → warning 圆点 +「等待审批」', () => {
    h.byId.a = { ...h.byId.a, running: true }
    h.pending = { a: 'approval' }
    disposers.push(startPinnedStrip(makeDeps(h)))
    const rows = rowEls()
    const dot = rows[0].querySelector<HTMLElement>('.dsh-pinned-dot')
    expect(dot?.dataset.state).toBe('warning')
    expect(rows[0].querySelector('.dsh-pinned-matrix')).toBeNull()
    expect(rows[0].title).toBe('等待审批 · 会话甲')
  })

  it('pending 变更（pending 订阅回调触发）实时更新状态', () => {
    disposers.push(startPinnedStrip(makeDeps(h)))
    expect(rowEls()[0].querySelector('.dsh-pinned-dot, .dsh-pinned-matrix')).toBeNull()
    h.pending = { a: 'question' }
    h.pendingCbs.forEach((cb) => cb())
    const rows = rowEls()
    const dot = rows[0].querySelector<HTMLElement>('.dsh-pinned-dot')
    expect(dot?.dataset.state).toBe('warning')
    expect(rows[0].title).toBe('等待你回复 · 会话甲')
  })

  it('状态点已渲染后，状态不变再次同步零 DOM 变更（防 MutationObserver 自触发死循环）', () => {
    h.byId.a = { ...h.byId.a, running: true }
    disposers.push(startPinnedStrip(makeDeps(h)))
    expect(rowEls()[0].querySelector('.dsh-pinned-matrix')).not.toBeNull()
    const watcher = new MutationObserver(() => {})
    watcher.observe(document.body, { childList: true, subtree: true })
    // 触发一次不改变任何置顶行状态的变更：仅非钉会话元数据变化。
    h.byId.c = { displayTitle: '会话丙' }
    h.listCbs.forEach((cb) => cb())
    // 同步取回未派发记录：修复前每次 sync 都无条件重建状态点 → 必有 childList
    // 记录；收敛后期望零记录（否则真实浏览器里 observer 微任务自触发死循环）。
    const records = watcher.takeRecords()
    watcher.disconnect()
    expect(records).toEqual([])
  })

  it('状态样式注入：槽几何/圆点 token/矩阵色/动画 keyframes', () => {
    h.byId.a = { ...h.byId.a, running: true }
    disposers.push(startPinnedStrip(makeDeps(h)))
    const tag = document.querySelector('style[data-plugin-css="@dsh-focus-session/pinned-strip"]')
    const css = (tag as HTMLStyleElement).textContent ?? ''
    expect(css).toContain('[data-dsh-pinned-status]{flex:none;width:16px;height:20px')
    expect(css).toContain('dsh-focus-dot-chase')
    expect(css).toContain('var(--dsw-alias-state-warn-primary)')
    expect(css).toContain('var(--dsw-static-deepseek-450)')
  })

  it('行尾 ⋯ 菜单：官方 rename/fork 前置，后接编辑标签与「从置顶区移除」', () => {
    buildSidebar()
    h.pinned = ['a']
    h.ids = ['a']
    h.byId = { a: { displayTitle: 'A' } }
    const dispose = startPinnedStrip(makeDeps(h))
    const button = rowEls()[0].querySelector<HTMLElement>('[data-dsh-row-menu-button]')
    expect(button).not.toBeNull()
    button!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    const items = Array.from(document.querySelectorAll<HTMLElement>('[data-dsh-row-menu-item]'))
    expect(items.map((el) => el.dataset.menuItem)).toEqual(['rename', 'fork', 'edit-tags', 'focus-pin'])
    expect(items[0]?.textContent).toBe('重命名')
    expect(items[1]?.textContent).toBe('分叉会话')
    expect(items[2]?.textContent).toBe('编辑标签')
    expect(items[3]?.textContent).toBe('从置顶区移除')
    items.find((el) => el.dataset.menuItem === 'focus-pin')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(h.pinned).toEqual([])
    expect(h.opened).toEqual([])
    closeRowMenu()
    dispose()
  })

  it('行尾 ⋯ 菜单「编辑标签」：打开标签面板（不切换会话）', () => {
    buildSidebar()
    h.pinned = ['a']
    h.ids = ['a']
    h.byId = { a: { displayTitle: 'A' } }
    const dispose = startPinnedStrip(makeDeps(h))
    rowEls()[0].querySelector<HTMLElement>('[data-dsh-row-menu-button]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    Array.from(document.querySelectorAll<HTMLElement>('[data-dsh-row-menu-item]'))
      .find((el) => el.dataset.menuItem === 'edit-tags')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(document.querySelector('[data-dsh-tag-editor]')).not.toBeNull()
    expect(h.opened).toEqual([])
    closeTagEditor()
    dispose()
  })

  it('点击行（非菜单按钮区域）打开会话；行元素为 div[role=button]（可拖拽）', () => {
    disposers.push(startPinnedStrip(makeDeps(h)))
    const rows = rowEls()
    expect(rows[0].tagName).toBe('DIV')
    expect(rows[0].getAttribute('role')).toBe('button')
    expect(rows[0].draggable).toBe(true)
    rows[1].click()
    expect(h.opened).toEqual(['b'])
  })
})

describe('moveInOrder（拖拽排序纯函数）', () => {
  it('moved 移到 over 前/后，其余保序', () => {
    expect(moveInOrder(['a', 'b', 'c'], 'c', 'a', 'before')).toEqual(['c', 'a', 'b'])
    expect(moveInOrder(['a', 'b', 'c'], 'a', 'c', 'after')).toEqual(['b', 'c', 'a'])
    expect(moveInOrder(['a', 'b', 'c'], 'b', 'a', 'before')).toEqual(['b', 'a', 'c'])
    expect(moveInOrder(['a', 'b', 'c'], 'a', 'b', 'before')).toEqual(['a', 'b', 'c'])
  })

  it('over 不在列表 → moved 落末尾；moved === over → 原样', () => {
    expect(moveInOrder(['a', 'b'], 'b', 'ghost', 'before')).toEqual(['a', 'b'])
    expect(moveInOrder(['a', 'b'], 'b', 'b', 'after')).toEqual(['a', 'b'])
  })
})

describe('0.3 侧栏结构（root > scrollRegion > scrollArea > [panelList, regionArea]）', () => {
  it('置顶区落在 panelList 之后、regionArea 之前', () => {
    document.body.innerHTML = ''
    const root = document.createElement('div')
    root.dataset.pane = 'sidebar'
    root.className = H('root')
    const logoRow = document.createElement('div')
    logoRow.className = H('logoRow')
    root.appendChild(logoRow)
    const scrollRegion = document.createElement('div')
    scrollRegion.className = H('scrollRegion')
    const scrollArea = document.createElement('div')
    scrollArea.className = H('scrollArea')
    scrollArea.setAttribute('data-sidebar-scrollport', '')
    const panelList = document.createElement('nav')
    panelList.className = H('panelList')
    const region = document.createElement('div')
    region.className = H('regionArea')
    scrollArea.append(panelList, region)
    scrollRegion.appendChild(scrollArea)
    root.appendChild(scrollRegion)
    document.body.appendChild(root)

    const seat = sidebarSeat(document)
    expect(seat).not.toBeNull()
    expect(region.parentElement).toBe(scrollArea)
    const strip = document.createElement('div')
    strip.setAttribute('data-dsh-pinned-strip', 'test')
    scrollArea.insertBefore(strip, region)
    expect(strip.parentElement).toBe(scrollArea)
    expect(strip.nextElementSibling).toBe(region)
    expect(strip.previousElementSibling).toBe(panelList)
  })
})

describe('任务置顶行（与 session 置顶同区共存）', () => {
  let h: Harness
  let disposers: Array<() => void>
  let tasks: Array<{ id: string; title: string; status: 'todo' | 'doing' | 'done'; projectName?: string; sessionId?: string | null; running?: boolean }>
  let taskCbs: Array<() => void>
  let openedTasks: string[]

  beforeEach(() => {
    // An earlier strip test can leave an empty strip node behind when its
    // teardown clears body before our DOM; start from a clean document.
    document.body.innerHTML = ''
    buildSidebar()
    h = makeHarness()
    h.pinned = ['a']
    h.ids = ['a']
    h.byId = { a: { displayTitle: '会话甲' } }
    tasks = [{ id: 't1', title: '任务甲', status: 'doing', projectName: '项目甲' }]
    taskCbs = []
    openedTasks = []
    disposers = []
  })

  afterEach(() => {
    for (const dispose of disposers) dispose()
    closeRowMenu()
    closeTagEditor()
    document.body.innerHTML = ''
  })

  function startWithTasks(): void {
    disposers.push(startPinnedStrip({
      ...makeDeps(h),
      getPinnedTasks: () => tasks,
      subscribePinnedTasks: (fn) => { taskCbs.push(fn); return () => {} },
      openTask: (id) => { openedTasks.push(id) },
      unpinTask: () => {},
    }))
  }

  it('会话行之后渲染任务行；状态/标题/项目来自任务数据；点击打开任务', () => {
    startWithTasks()
    const strip = stripEl()
    expect(strip).not.toBeNull()
    expect(strip?.querySelectorAll('[data-dsh-pinned-row]')).toHaveLength(1)
    const taskRows = strip?.querySelectorAll<HTMLElement>('[data-dsh-pinned-task-row]') ?? []
    expect(taskRows).toHaveLength(1)
    expect(taskRows[0].dataset.taskId).toBe('t1')
    expect(taskRows[0].querySelector('[data-dsh-pinned-task-title]')?.textContent).toBe('任务甲')
    expect(taskRows[0].querySelector('[data-dsh-pinned-task-state]')?.getAttribute('data-state')).toBe('doing')
    expect(taskRows[0].querySelector('[data-dsh-pinned-task-project]')?.textContent).toBe('项目甲')
    const pinnedCss = document.querySelector('style[data-plugin-css="@dsh-focus-session/pinned-strip"]')?.textContent ?? ''
    expect(pinnedCss).toContain("[data-dsh-pinned-task-state][data-state='done']::after")
    expect(pinnedCss).toContain('var(--dsw-alias-label-on-color,#fff)')
    expect(strip?.querySelector('[data-dsh-pinned-list]')?.firstElementChild?.hasAttribute('data-dsh-pinned-row')).toBe(true)
    taskRows[0].click()
    expect(openedTasks).toEqual(['t1'])
  })

  it('绑定会话运行中：任务状态槽显示转圈（running），结束后回到 doing 方块', () => {
    tasks = [{ id: 't1', title: '任务甲', status: 'doing', projectName: '项目甲', sessionId: 's1', running: true }]
    startWithTasks()
    const stateEl = (): HTMLElement | null =>
      stripEl()?.querySelector<HTMLElement>('[data-dsh-pinned-task-row] [data-dsh-pinned-task-state]') ?? null
    expect(stateEl()?.dataset.state).toBe('running')
    expect(stateEl()?.querySelector('svg.dsh-pinned-task-spin path')?.getAttribute('d')).toContain('M12.596 12.596')
    expect(stripEl()?.querySelector('[data-dsh-pinned-task-row] [data-dsh-pinned-task-title]')?.textContent).toBe('任务甲')
    expect(stripEl()?.querySelector('[data-dsh-pinned-task-row]')?.getAttribute('aria-label')).toContain('会话运行中')
    const pinnedCss = document.querySelector('style[data-plugin-css="@dsh-focus-session/pinned-strip"]')?.textContent ?? ''
    expect(pinnedCss).toContain('dsh-focus-task-spin')
    // 运行结束（sessionStatus 订阅触发 sync）：任务自身仍是 doing → 回到静态蓝方块。
    tasks = [{ id: 't1', title: '任务甲', status: 'doing', projectName: '项目甲', sessionId: 's1', running: false }]
    taskCbs.forEach((cb) => cb())
    expect(stateEl()?.dataset.state).toBe('doing')
    expect(stateEl()?.querySelector('svg')).toBeNull()
  })

  it('只有任务置顶（无会话置顶）时也保留置顶区；任务钉被移除后，空置顶区清理', () => {
    h.pinned = []
    h.ids = []
    startWithTasks()
    expect(stripEl()).not.toBeNull()
    tasks = []
    taskCbs.forEach((cb) => cb())
    expect(stripEl()).toBeNull()
  })
})
