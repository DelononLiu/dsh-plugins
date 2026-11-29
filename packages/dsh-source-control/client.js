/**
 * Browser half of dsh-source-control: a VS Code-style Source Control panel.
 *
 * Registers the original main-column pair plus the right-Sidebar path:
 *  - `sidebar.panellist` — the sidebar row (id `source-control`) with a branch
 *    glyph; clicking it selects the panel through the layout store.
 *  - `main` (keyed, key `source-control`) — the panel itself.
 *  - right Sidebar tab type `source-control` (`sidebarRightTabs` + the keyed
 *    `sidebar.right.pane.tab` body) with a guide entry, and
 *  - `conversation.input.left` — the branch button in the composer input row,
 *    opens that tab.
 *
 * All Git work happens on the Host through `/api/dsh-source-control`; this file
 * only renders state and posts operations.
 *
 * @module dsh-source-control/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-source-control',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'sourceControl'
    const PANEL_ID = 'source-control'
    /** Right-Sidebar tab type identity: unique in the tab system, and the key its body registers under. */
    const TAB_ID = 'dsh-source-control'
    /** Right-Sidebar tab kind: what the composer button names when it opens the panel. */
    const TAB_KIND = 'source-control'
    const API = '/api/dsh-source-control'
    const POLL_MS = 4000
    const BRANCH_POLL_MS = 15000
    const MAX_DIFF_LINES = 6000

    // ── dictionaries ────────────────────────────────────────────────────────
    const zh = {
      'panel.title': '源代码管理',
      'panel.open': '打开源代码管理',
      'panel.description': '查看并提交当前工作区的 Git 更改',
      'action.refresh': '刷新',
      'action.more': '更多操作',
      'action.fetch': '获取',
      'action.pull': '拉取',
      'action.push': '推送',
      'action.stage': '暂存更改',
      'action.unstage': '取消暂存',
      'action.discard': '放弃更改',
      'action.stageAll': '全部暂存',
      'action.unstageAll': '全部取消暂存',
      'action.discardAll': '放弃所有更改',
      'action.switchBranch': '切换分支',
      'action.newBranch': '新建分支',
      'action.createBranch': '创建并切换',
      'action.back': '返回列表',
      'action.init': '初始化仓库',
      'action.cancel': '取消',
      'changes.unstaged': '更改',
      'changes.staged': '暂存的更改',
      'changes.conflicts': '合并冲突',
      'changes.none': '没有更改',
      'changes.trackedHint': '工作区干净',
      'branch.detached': '分离 HEAD',
      'branch.noHead': '尚无提交',
      'branch.ahead': '领先 {count}',
      'branch.behind': '落后 {count}',
      'diff.staged': '已暂存',
      'diff.working': '工作区',
      'diff.empty': '没有可显示的差异',
      'diff.loading': '正在读取差异…',
      'diff.truncated': '差异过大，已截断',
      'commits.title': '提交记录',
      'commits.empty': '还没有提交',
      'commits.error': '读取提交历史失败',
      'commits.staleHost': '宿主端插件未更新：重启一次 DeepSeek Harness 后即可加载提交记录',
      'commits.more': '加载更多',
      'commits.open': '查看提交详情',
      'commits.toggle': '展开或折叠提交记录',
      'split.label': '拖动调整改动区与提交历史区的高度',
      'worktrees.label': '工作树',
      'worktrees.current': '当前',
      'worktrees.open': '点击查看该工作树',
      'worktrees.viewing': '工作树',
      'worktrees.back': '返回当前工作区',
      'commitDetail.loading': '正在读取提交…',
      'commitDetail.author': '作者',
      'commitDetail.committed': '提交时间',
      'commitDetail.missing': '找不到该提交',
      'empty.noWorkspace.title': '没有活动工作区',
      'empty.noWorkspace.body': '选择一个会话后即可查看其工作区的 Git 状态。',
      'empty.notRepo.title': '不是 Git 仓库',
      'empty.notRepo.body': '当前工作区尚未初始化 Git。',
      'empty.gitMissing.title': 'Git 不可用',
      'empty.gitMissing.body': '未在系统中找到 git 命令。',
      'error.operationFailed': '操作失败',
      'error.readStatus': '读取 Git 状态失败',
      'confirm.discard': '放弃 {path} 的更改？此操作不可撤销。',
      'confirm.discardAll': '放弃所有更改？未跟踪的文件会被删除，此操作不可撤销。',
      'notice.none': '完成',
      'untracked': '未跟踪',
      'vcs.svn': 'SVN',
      'empty.svn.title': 'SVN 工作副本',
      'empty.svn.body': '这是 SVN 工作副本；源代码管理面板目前只支持 Git，暂不在此管理 SVN。',
      'loading': '加载中…',
    }

    const en = {
      'panel.title': 'Source control',
      'panel.open': 'Open Source Control',
      'panel.description': 'Review and commit Git changes in the current workspace',
      'action.refresh': 'Refresh',
      'action.more': 'More actions',
      'action.fetch': 'Fetch',
      'action.pull': 'Pull',
      'action.push': 'Push',
      'action.stage': 'Stage changes',
      'action.unstage': 'Unstage changes',
      'action.discard': 'Discard changes',
      'action.stageAll': 'Stage all changes',
      'action.unstageAll': 'Unstage all changes',
      'action.discardAll': 'Discard all changes',
      'action.switchBranch': 'Switch branch',
      'action.newBranch': 'Create branch',
      'action.createBranch': 'Create and switch',
      'action.back': 'Back to changes',
      'action.init': 'Initialize repository',
      'action.cancel': 'Cancel',
      'changes.unstaged': 'Changes',
      'changes.staged': 'Staged changes',
      'changes.conflicts': 'Merge conflicts',
      'changes.none': 'No changes',
      'changes.trackedHint': 'Working tree clean',
      'branch.detached': 'Detached HEAD',
      'branch.noHead': 'No commits yet',
      'branch.ahead': '{count} ahead',
      'branch.behind': '{count} behind',
      'diff.staged': 'Staged',
      'diff.working': 'Working tree',
      'diff.empty': 'No diff to display',
      'diff.loading': 'Reading diff…',
      'diff.truncated': 'Diff too large, truncated',
      'commits.title': 'Commits',
      'commits.empty': 'No commits yet',
      'commits.error': 'Could not read commit history',
      'commits.staleHost': 'Host plugin is stale: restart DeepSeek Harness once to load commits',
      'commits.more': 'Load more',
      'commits.open': 'Show commit details',
      'commits.toggle': 'Expand or collapse commits',
      'split.label': 'Drag to resize the changes and commits areas',
      'worktrees.label': 'Worktrees',
      'worktrees.current': 'Current',
      'worktrees.open': 'Open this worktree',
      'worktrees.viewing': 'Worktree',
      'worktrees.back': 'Back to the workspace worktree',
      'commitDetail.loading': 'Reading commit…',
      'commitDetail.author': 'Author',
      'commitDetail.committed': 'Committed',
      'commitDetail.missing': 'Commit not found',
      'empty.noWorkspace.title': 'No active workspace',
      'empty.noWorkspace.body': 'Select a session to inspect the Git state of its workspace.',
      'empty.notRepo.title': 'Not a Git repository',
      'empty.notRepo.body': 'The current workspace has no Git repository yet.',
      'empty.gitMissing.title': 'Git is unavailable',
      'empty.gitMissing.body': 'The git command was not found on this machine.',
      'error.operationFailed': 'Operation failed',
      'error.readStatus': 'Could not read Git status',
      'confirm.discard': 'Discard changes in {path}? This cannot be undone.',
      'confirm.discardAll': 'Discard all changes? Untracked files are deleted. This cannot be undone.',
      'notice.none': 'Done',
      'untracked': 'Untracked',
      'vcs.svn': 'SVN',
      'empty.svn.title': 'SVN working copy',
      'empty.svn.body': 'This is an SVN working copy. The Source Control panel manages Git only and does not operate on SVN here.',
      'loading': 'Loading…',
    }

    /** English/Chinese fallback when the slot does not hand us a `t` seat. */
    function fallbackTranslate() {
      let lang = 'en'
      try {
        lang = document.documentElement.lang || navigator.language || 'en'
      } catch {
        lang = 'en'
      }
      const dict = String(lang).toLowerCase().startsWith('zh') ? zh : en
      return (key, params) => {
        let text = dict[key] ?? en[key] ?? key
        if (params !== undefined && params !== null) {
          for (const name of Object.keys(params)) {
            text = text.split('{' + name + '}').join(String(params[name]))
          }
        }
        return text
      }
    }

    // ── tiny icons ──────────────────────────────────────────────────────────
    const ICONS = {
      branch: ['M6 3a2 2 0 1 0-2 2v6a2 2 0 1 0 2 0V5', 'M6 4h3a3 3 0 0 1 3 3v3', 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4'],
      refresh: ['M13 8a5 5 0 1 1-1.5-3.5', 'M13 2v3h-3'],
      more: ['M4 8h.01M8 8h.01M12 8h.01'],
      chevron: ['M4 6l4 4 4-4'],
      chevronLeft: ['M10 4L6 8l4 4'],
      plus: ['M8 3v10M3 8h10'],
      minus: ['M3 8h10'],
      undo: ['M4 6h6a4 4 0 0 1 0 8H6', 'M4 6l3-3M4 6l3 3'],
      fetch: ['M8 2v8', 'M5 7l3 3 3-3', 'M3 13h10'],
      pull: ['M8 2v8', 'M5 7l3 3 3-3', 'M3 13h10'],
      push: ['M8 13V5', 'M5 8l3-3 3 3', 'M3 2h10'],
      alert: ['M8 5v4', 'M8 11h.01', 'M8 2l6 11H2z'],
      file: ['M4 2h5l3 3v9H4z', 'M9 2v3h3'],
    }

    function Glyph(props) {
      const paths = ICONS[props.name] ?? []
      return h(
        'svg',
        {
          width: props.size ?? 16,
          height: props.size ?? 16,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: false,
        },
        paths.map((d, index) => h('path', { key: index, d })),
      )
    }

    // ── host API ────────────────────────────────────────────────────────────
    async function requestJson(url, init) {
      let response
      try {
        response = await fetch(url, init)
      } catch (error) {
        return { ok: false, error: messageOf(error) }
      }
      const text = await response.text().catch(() => '')
      let data = null
      try {
        data = text === '' ? null : JSON.parse(text)
      } catch {
        data = null
      }
      if (data === null) return { ok: false, error: 'HTTP ' + String(response.status) }
      if (data.ok === false) return data
      if (!response.ok) return { ok: false, error: 'HTTP ' + String(response.status) }
      return data
    }

    const fetchStatus = (cwd) => requestJson(API + '/status?' + new URLSearchParams({ cwd }).toString())
    const fetchBranch = (cwd) => requestJson(API + '/branch?' + new URLSearchParams({ cwd }).toString())
    const fetchCommits = (cwd, limit) => requestJson(
      API + '/commits?' + new URLSearchParams({ cwd, limit: String(limit) }).toString(),
    )
    const fetchCommit = (cwd, hash) => requestJson(
      API + '/commit?' + new URLSearchParams({ cwd, hash }).toString(),
    )
    const fetchDiff = (cwd, path, staged) => requestJson(
      API + '/diff?' + new URLSearchParams({ cwd, path, staged: staged === true ? '1' : '0' }).toString(),
    )
    const postOperation = (payload) => requestJson(API + '/op', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    // ── helpers ─────────────────────────────────────────────────────────────
    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    /**
     * The Host is running an older copy of this plugin: the client bundle was
     * refreshed but the process never loaded the `/commits` route, so it answers
     * the 404 fallback (`error: 'not found'`). Worth naming, because a raw
     * "not found" reads like a workspace bug.
     *
     * @param {string} text
     * @returns {boolean}
     */
    function isStaleHostError(text) {
      return text === 'not found' || text === 'HTTP 404'
    }

    function selectActiveCwd(state) {
      const byId = state?.byId
      if (byId === undefined || byId === null) return ''
      for (const row of Object.values(byId)) {
        if (row !== undefined && row !== null && (row.retainedBy?.mainView ?? 0) > 0) {
          return typeof row.cwd === 'string' ? row.cwd : ''
        }
      }
      return ''
    }

    /**
     * Workspace directory of one seat's Session: the Session the slot was rendered
     * for (right Sidebar tabs, composer controls), or — for the root-scoped
     * `main` panel, which carries no Session — the Session filling the center.
     */
    function selectSessionCwd(state, sessionId) {
      if (sessionId === undefined || sessionId === null) return selectActiveCwd(state)
      const row = state?.byId?.[sessionId]
      return row !== undefined && row !== null && typeof row.cwd === 'string' ? row.cwd : ''
    }

    /** localStorage key of the CHANGES/COMMITS split ratio (a number, 0..1). */
    const SPLIT_STORAGE_KEY = 'dsh-source-control:split'
    /** Default share of the panel body the COMMITS region takes. */
    const SPLIT_DEFAULT = 0.42
    /** The COMMITS header must stay visible while dragging. */
    const SPLIT_MIN_COMMITS = 72
    /** The changes list keeps enough room for at least one section head + row. */
    const SPLIT_MIN_CHANGES = 96

    /** The persisted split ratio, or the default when absent/unreadable. */
    function readSplitRatio() {
      try {
        const parsed = Number.parseFloat(String(window.localStorage.getItem(SPLIT_STORAGE_KEY) ?? ''))
        if (Number.isFinite(parsed) && parsed >= 0.1 && parsed <= 0.9) return parsed
      } catch {
        // private mode or no storage
      }
      return SPLIT_DEFAULT
    }

    /** Persist the split ratio; storage failures are not worth surfacing. */
    function storeSplitRatio(value) {
      try {
        window.localStorage.setItem(SPLIT_STORAGE_KEY, String(value))
      } catch {
        // private mode or no storage
      }
    }

    /**
     * Whether two working-tree paths name the same directory. Windows spellings
     * compare case-insensitively; POSIX ones stay exact.
     *
     * @param {unknown} a
     * @param {unknown} b
     * @returns {boolean}
     */
    function sameWorktreePath(a, b) {
      const normalize = (value) => String(value ?? '').replace(/[\\/]+$/u, '')
      const left = normalize(a)
      const right = normalize(b)
      if (left === '' || right === '') return false
      if (left === right) return true
      const windowsStyle = /^[A-Za-z]:[\\/]/u.test(left) || left.includes('\\')
      return windowsStyle && left.toLowerCase() === right.toLowerCase()
    }

    function baseName(path) {
      const parts = String(path).split('/')
      return parts[parts.length - 1]
    }

    function dirName(path) {
      const parts = String(path).split('/')
      parts.pop()
      return parts.join('/')
    }

    function codeLabel(entry) {
      if (entry.untracked === true) return 'U'
      const code = typeof entry.code === 'string' && entry.code !== '' && entry.code !== ' ' ? entry.code : 'M'
      return code
    }

    function diffLines(patch) {
      const lines = String(patch).split('\n')
      const out = []
      for (const line of lines) {
        let kind = 'context'
        if (line.startsWith('@@')) kind = 'hunk'
        else if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')
          || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file')
          || line.startsWith('similarity') || line.startsWith('rename ') || line.startsWith('old mode')
          || line.startsWith('new mode') || line.startsWith('Binary files')) kind = 'meta'
        else if (line.startsWith('+')) kind = 'add'
        else if (line.startsWith('-')) kind = 'del'
        else if (line.startsWith('\\')) kind = 'note'
        out.push({ kind, text: line })
        if (out.length >= MAX_DIFF_LINES) break
      }
      return out
    }

    /** `Intl.RelativeTimeFormat` in the page language, built once. */
    let relativeFormatter = null

    function pageLanguage() {
      try {
        return document.documentElement.lang || navigator.language || 'en'
      } catch {
        return 'en'
      }
    }

    const RELATIVE_UNITS = [
      ['year', 31536000000],
      ['month', 2592000000],
      ['week', 604800000],
      ['day', 86400000],
      ['hour', 3600000],
      ['minute', 60000],
      ['second', 1000],
    ]

    /**
     * Relative time for a commit timestamp ("2 小时前"), using the page locale.
     *
     * @param {number} time epoch milliseconds.
     * @returns {string}
     */
    function relativeTime(time) {
      if (!Number.isFinite(time) || time <= 0) return ''
      const delta = time - Date.now()
      const magnitude = Math.abs(delta)
      let unit = RELATIVE_UNITS[RELATIVE_UNITS.length - 1]
      for (const candidate of RELATIVE_UNITS) {
        if (magnitude >= candidate[1]) {
          unit = candidate
          break
        }
      }
      const count = Math.round(delta / unit[1])
      try {
        if (relativeFormatter === null) relativeFormatter = new Intl.RelativeTimeFormat(pageLanguage(), { numeric: 'auto' })
        return relativeFormatter.format(count, unit[0])
      } catch {
        return String(Math.abs(count)) + ' ' + unit[0] + (Math.abs(count) === 1 ? '' : 's')
      }
    }

    /**
     * Absolute timestamp for the commit detail header.
     *
     * @param {number} time epoch milliseconds.
     * @returns {string}
     */
    function absoluteTime(time) {
      if (!Number.isFinite(time) || time <= 0) return ''
      try {
        return new Date(time).toLocaleString(pageLanguage())
      } catch {
        return new Date(time).toISOString()
      }
    }

    /**
     * Shorten one `git log %D` decoration for the narrow panel.
     *
     * @param {string} ref
     * @returns {{ label: string, head: boolean }}
     */
    function decorateRef(ref) {
      const text = String(ref)
      const head = text.startsWith('HEAD -> ') || text === 'HEAD'
      let label = text.replace(/^HEAD -> /u, '')
      label = label.replace(/^tag: /u, '')
      return { label, head }
    }

    // ── components ──────────────────────────────────────────────────────────
    function SourceControlIcon(props) {
      return h(
        'span',
        { className: 'dsc-panelIcon', 'data-active': props.active === true ? 'true' : undefined },
        h(Glyph, { name: 'branch', size: props.size ?? 16 }),
      )
    }

    /** Guide-page glyph: the branch mark without the sidebar row's selected-state wrapper. */
    function BranchIcon(props) {
      return h(Glyph, { name: 'branch', size: props.size ?? 16 })
    }

    /**
     * Composer-dock entry: the current branch, below the input box. Clicking it
     * opens the Source Control tab in the right Sidebar. It reads its own
     * Session's workspace (the composer is session-scoped) and renders nothing
     * without one, so the Hero and empty seats stay clean.
     */
    function BranchButton(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate()
      const useSessions = props.useSessions
      const sessionId = props.sessionId
      const cwd = typeof useSessions === 'function'
        ? useSessions((state) => selectSessionCwd(state, sessionId))
        : ''
      const [branch, setBranch] = useState('')
      const [repo, setRepo] = useState(false)
      const [vcs, setVcs] = useState('')

      useEffect(() => {
        if (cwd === '') {
          setBranch('')
          setRepo(false)
          setVcs('')
          return undefined
        }
        let disposed = false
        const load = async () => {
          const data = await fetchBranch(cwd)
          if (disposed) return
          const status = data.ok === true ? data.status : null
          const isRepo = status !== null && status !== undefined && status.isRepo === true
          setRepo(isRepo)
          setVcs(isRepo ? String(status.vcs ?? 'git') : '')
          setBranch(isRepo && typeof status.branch === 'string' ? status.branch : '')
        }
        load()
        const timer = setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          load()
        }, BRANCH_POLL_MS)
        const onFocus = () => { load() }
        window.addEventListener('focus', onFocus)
        return () => {
          disposed = true
          clearInterval(timer)
          window.removeEventListener('focus', onFocus)
        }
      }, [cwd])

      // A workspace that is neither a Git nor an SVN working copy has nothing
      // for this panel: no button at all.
      if (cwd === '' || !repo) return null

      const label = branch !== '' ? branch : (vcs === 'svn' ? t('vcs.svn') : '')

      const open = () => {
        try {
          props.openSourceControl()
        } catch {
          // No on-screen Session (mid-switch): the button is inert, not broken.
        }
      }

      return h(
        'div',
        { className: 'dsc-inputSlot' },
        h('style', null, BUTTON_CSS),
        h(
          'button',
          {
            type: 'button',
            className: 'dsc-inputBtn',
            title: t('panel.open'),
            'aria-label': t('panel.open'),
            'data-dsc-branch-button': 'true',
            'data-branch': branch,
            onClick: open,
          },
          h(Glyph, { name: 'branch', size: 14 }),
          label === '' ? null : h('span', { className: 'dsc-inputBtnLabel' }, label),
        ),
      )
    }

    function StatusChip(props) {
      return h('span', { className: 'dsc-status', 'data-code': props.label }, props.label)
    }

    function FileRow(props) {
      const t = props.t
      const file = props.file
      const staged = props.staged === true
      const name = baseName(file.path)
      const dir = dirName(file.path)
      return h(
        'div',
        {
          className: 'dsc-row',
          role: 'button',
          tabIndex: 0,
          title: file.originalPath === undefined ? file.path : file.path + ' ← ' + file.originalPath,
          onClick: () => props.onOpen(file, staged),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              props.onOpen(file, staged)
            }
          },
        },
        h(StatusChip, { label: codeLabel(file) }),
        h('span', { className: 'dsc-fileName' }, name),
        dir === '' ? null : h('span', { className: 'dsc-fileDir' }, dir),
        h(
          'span',
          { className: 'dsc-rowActions' },
          staged
            ? h('button', {
              type: 'button',
              className: 'dsc-iconBtn small',
              title: t('action.unstage'),
              'aria-label': t('action.unstage'),
              onClick: (event) => {
                event.stopPropagation()
                props.onUnstage(file)
              },
            }, h(Glyph, { name: 'minus', size: 14 }))
            : h('button', {
              type: 'button',
              className: 'dsc-iconBtn small',
              title: t('action.stage'),
              'aria-label': t('action.stage'),
              onClick: (event) => {
                event.stopPropagation()
                props.onStage(file)
              },
            }, h(Glyph, { name: 'plus', size: 14 })),
          staged
            ? null
            : h('button', {
              type: 'button',
              className: 'dsc-iconBtn small',
              title: t('action.discard'),
              'aria-label': t('action.discard'),
              onClick: (event) => {
                event.stopPropagation()
                props.onDiscard(file)
              },
            }, h(Glyph, { name: 'undo', size: 14 })),
        ),
      )
    }

    function Section(props) {
      const t = props.t
      const files = props.files
      const kind = props.kind
      if (files.length === 0) return null
      const title = kind === 'staged' ? t('changes.staged') : kind === 'conflicts' ? t('changes.conflicts') : t('changes.unstaged')
      return h(
        'div',
        { className: 'dsc-section', 'data-kind': kind },
        h(
          'div',
          { className: 'dsc-sectionHead' },
          h('span', { className: 'dsc-sectionTitle' }, title),
          h('span', { className: 'dsc-count' }, String(files.length)),
          h('span', { className: 'dsc-flex' }),
          h(
            'span',
            { className: 'dsc-sectionActions' },
            kind === 'staged'
              ? h('button', {
                type: 'button',
                className: 'dsc-iconBtn small',
                title: t('action.unstageAll'),
                'aria-label': t('action.unstageAll'),
                onClick: props.onUnstageAll,
              }, h(Glyph, { name: 'minus', size: 14 }))
              : h('button', {
                type: 'button',
                className: 'dsc-iconBtn small',
                title: t('action.stageAll'),
                'aria-label': t('action.stageAll'),
                onClick: props.onStageAll,
              }, h(Glyph, { name: 'plus', size: 14 })),
            kind === 'staged'
              ? null
              : h('button', {
                type: 'button',
                className: 'dsc-iconBtn small',
                title: t('action.discardAll'),
                'aria-label': t('action.discardAll'),
                onClick: props.onDiscardAll,
              }, h(Glyph, { name: 'undo', size: 14 })),
          ),
        ),
        files.map((file) => h(FileRow, {
          key: kind + ':' + file.path,
          t,
          file,
          staged: kind === 'staged',
          onOpen: props.onOpen,
          onStage: props.onStage,
          onUnstage: props.onUnstage,
          onDiscard: props.onDiscard,
        })),
      )
    }

    /** One row of the COMMITS list: dot, subject, tip ref, short hash, relative time. */
    function CommitRow(props) {
      const t = props.t
      const commit = props.commit
      const refs = Array.isArray(commit.refs) ? commit.refs.map(decorateRef).slice(0, 1) : []
      return h(
        'div',
        {
          className: 'dsc-commitRow',
          role: 'button',
          tabIndex: 0,
          title: t('commits.open') + '\n' + commit.subject + '\n' + commit.shortHash + ' · ' + commit.author,
          onClick: () => props.onOpen(commit),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              props.onOpen(commit)
            }
          },
        },
        h('span', { className: 'dsc-commitDot' }),
        h('span', { className: 'dsc-commitSubject' }, commit.subject),
        refs.map((ref) => h('span', {
          key: 'ref',
          className: 'dsc-ref',
          'data-head': ref.head ? 'true' : undefined,
          title: ref.label,
        }, ref.label)),
        h('span', { className: 'dsc-commitHash' }, commit.shortHash),
        h('span', { className: 'dsc-commitTime' }, relativeTime(commit.time)),
      )
    }

    /** The COMMITS block: collapsible header, list, and a load-more row. */
    function CommitsSection(props) {
      const t = props.t
      const commits = props.commits
      const open = props.open === true
      const toggle = () => props.onToggle(!open)
      const count = commits.list.length + (commits.hasMore ? '+' : '')
      let content
      if (commits.loading && commits.list.length === 0) {
        content = h('div', { className: 'dsc-commitsEmpty' }, t('loading'))
      } else if (commits.error !== '') {
        content = h('div', { className: 'dsc-commitsEmpty', 'data-error': 'true' }, commits.error)
      } else if (commits.list.length === 0) {
        content = h('div', { className: 'dsc-commitsEmpty' }, t('commits.empty'))
      } else {
        content = commits.list.map((commit) => h(CommitRow, {
          key: commit.hash,
          t,
          commit,
          onOpen: props.onOpen,
        }))
      }
      return h(
        'div',
        {
          className: 'dsc-commitsRegion',
          'data-open': open ? 'true' : 'false',
          style: props.height === null || props.height === undefined ? undefined : { height: props.height },
        },
        h(
          'div',
          {
            className: 'dsc-sectionHead dsc-commitsHead',
            role: 'button',
            tabIndex: 0,
            title: t('commits.toggle'),
            'aria-expanded': open,
            onClick: toggle,
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                toggle()
              }
            },
          },
          h('span', { className: 'dsc-chevron' }, h(Glyph, { name: 'chevron', size: 12 })),
          h('span', { className: 'dsc-sectionTitle' }, t('commits.title')),
          h('span', { className: 'dsc-count' }, count),
          h('span', { className: 'dsc-flex' }),
          h('button', {
            type: 'button',
            className: 'dsc-iconBtn small',
            title: t('action.refresh'),
            'aria-label': t('action.refresh'),
            onClick: (event) => {
              event.stopPropagation()
              props.onRefresh()
            },
          }, h(Glyph, { name: 'refresh', size: 14 })),
          h('button', {
            type: 'button',
            className: 'dsc-iconBtn small',
            title: t('action.fetch'),
            'aria-label': t('action.fetch'),
            disabled: props.busy === true,
            onClick: (event) => {
              event.stopPropagation()
              props.onFetch()
            },
          }, h(Glyph, { name: 'fetch', size: 14 })),
          h('button', {
            type: 'button',
            className: 'dsc-iconBtn small',
            title: t('action.pull'),
            'aria-label': t('action.pull'),
            disabled: props.busy === true,
            onClick: (event) => {
              event.stopPropagation()
              props.onPull()
            },
          }, h(Glyph, { name: 'pull', size: 14 })),
          h('button', {
            type: 'button',
            className: 'dsc-iconBtn small',
            title: t('action.push'),
            'aria-label': t('action.push'),
            disabled: props.busy === true,
            onClick: (event) => {
              event.stopPropagation()
              props.onPush()
            },
          }, h(Glyph, { name: 'push', size: 14 })),
        ),
        open
          ? h(
            'div',
            { className: 'dsc-commitList' },
            content,
            commits.hasMore
              ? h('button', {
                type: 'button',
                className: 'dsc-loadMore',
                disabled: commits.loading,
                onClick: props.onMore,
              }, t('commits.more'))
              : null,
          )
          : null,
      )
    }

    function DiffPane(props) {
      const t = props.t
      const state = props.state
      if (state.loading) {
        return h('div', { className: 'dsc-diffBody' }, h('div', { className: 'dsc-placeholder' }, t('diff.loading')))
      }
      if (state.error !== '') {
        return h('div', { className: 'dsc-diffBody' }, h('div', { className: 'dsc-placeholder', 'data-error': 'true' }, state.error))
      }
      if (state.diff === null || state.diff.empty === true) {
        return h('div', { className: 'dsc-diffBody' }, h('div', { className: 'dsc-placeholder' }, t('diff.empty')))
      }
      const lines = diffLines(state.diff.patch)
      return h(
        'div',
        { className: 'dsc-diffBody' },
        h(
          'div',
          { className: 'dsc-diffCode' },
          lines.map((line, index) => h('div', { key: index, className: 'dsc-line', 'data-kind': line.kind }, line.text === '' ? '\u00a0' : line.text)),
        ),
      )
    }

    function BranchMenu(props) {
      const t = props.t
      return h(
        'div',
        { className: 'dsc-menu', 'data-dsc-menu': 'branch' },
        h('div', { className: 'dsc-menuHead' }, t('action.switchBranch')),
        h(
          'div',
          { className: 'dsc-menuList' },
          props.branches.map((branch) => h('button', {
            key: branch,
            type: 'button',
            className: 'dsc-menuRow',
            'data-current': branch === props.current ? 'true' : undefined,
            onClick: () => props.onCheckout(branch),
          }, h('span', { className: 'dsc-menuLabel' }, branch), branch === props.current ? h('span', { className: 'dsc-menuCheck' }, '✓') : null)),
          props.branches.length === 0 ? h('div', { className: 'dsc-menuEmpty' }, t('branch.noHead')) : null,
        ),
        h(
          'div',
          { className: 'dsc-menuForm' },
          h('input', {
            className: 'dsc-input',
            placeholder: t('action.newBranch'),
            value: props.draft,
            onChange: (event) => props.onDraft(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                props.onCreate()
              }
            },
          }),
          h('button', { type: 'button', className: 'dsc-btn', disabled: props.draft.trim() === '', onClick: props.onCreate }, t('action.createBranch')),
        ),
      )
    }

    function MoreMenu(props) {
      const t = props.t
      const items = [
        { key: 'stageAll', label: t('action.stageAll'), run: props.onStageAll, disabled: props.hasChanges !== true },
        { key: 'unstageAll', label: t('action.unstageAll'), run: props.onUnstageAll, disabled: props.hasStaged !== true },
        { key: 'discardAll', label: t('action.discardAll'), run: props.onDiscardAll, disabled: props.hasChanges !== true, danger: true, separatorBefore: true },
      ]
      return h(
        'div',
        { className: 'dsc-menu compact', 'data-dsc-menu': 'more' },
        items.map((item) => h(
          'button',
          {
            key: item.key,
            type: 'button',
            className: 'dsc-menuRow',
            'data-danger': item.danger === true ? 'true' : undefined,
            'data-separator': item.separatorBefore === true ? 'true' : undefined,
            disabled: item.disabled === true,
            onClick: item.run,
          },
          h('span', { className: 'dsc-menuLabel' }, item.label),
        )),
      )
    }

    // ── the panel ───────────────────────────────────────────────────────────
    function SourceControlPanel(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate()
      const useSessions = props.useSessions
      const sessionId = props.sessionId
      const cwd = typeof useSessions === 'function'
        ? useSessions((state) => selectSessionCwd(state, sessionId))
        : ''

      const [status, setStatus] = useState(null)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [view, setView] = useState({ kind: 'list' })
      const [diffState, setDiffState] = useState({ loading: false, error: '', diff: null })
      const [commitState, setCommitState] = useState({ loading: false, error: '', detail: null, diff: null })
      const [commits, setCommits] = useState({ loading: false, error: '', list: [], hasMore: false })
      const [commitsLimit, setCommitsLimit] = useState(50)
      const [commitsOpen, setCommitsOpen] = useState(true)
      const [splitRatio, setSplitRatio] = useState(readSplitRatio)
      const [resizing, setResizing] = useState(false)
      const [menu, setMenu] = useState(null)
      const [branchDraft, setBranchDraft] = useState('')
      /** Worktree being viewed; null = the one the session runs in. */
      const [worktreeView, setWorktreeView] = useState(null)

      const busyRef = useRef(false)
      const cwdRef = useRef(cwd)
      cwdRef.current = cwd

      const viewCwd = worktreeView === null
        ? cwd
        : (typeof worktreeView.cwd === 'string' && worktreeView.cwd !== '' ? worktreeView.cwd : worktreeView.path)
      const viewCwdRef = useRef(viewCwd)
      viewCwdRef.current = viewCwd
      const worktreeViewRef = useRef(worktreeView)
      worktreeViewRef.current = worktreeView

      const repo = typeof status?.root === 'string' && status.root !== '' ? status.root : cwd
      const repoRef = useRef(repo)
      repoRef.current = repo
      /** `repo + branch + head` of the history currently shown: a cheap cache key. */
      const commitsSignatureRef = useRef('')
      const splitRef = useRef(null)
      /** Latest COMMITS share, readable from drag/keyboard handlers without a stale closure. */
      const splitRatioRef = useRef(splitRatio)
      /** In-flight pointer drag of the splitter. */
      const splitDragRef = useRef(null)

      const refresh = useCallback(async () => {
        const target = viewCwdRef.current
        if (target === '') {
          setStatus(null)
          return
        }
        const data = await fetchStatus(target)
        if (data.ok === false) {
          setError(typeof data.error === 'string' && data.error !== '' ? data.error : t('error.readStatus'))
          // A stale/pruned worktree: fall back to the session's own worktree.
          if (worktreeViewRef.current !== null) {
            setWorktreeView(null)
            setStatus(null)
          }
          return
        }
        if (worktreeViewRef.current !== null && data.status?.isRepo !== true) {
          setWorktreeView(null)
          setStatus(null)
          return
        }
        setStatus(data.status)
      }, [t])

      /** Identity of the history the COMMITS list shows. */
      const historySignature = (root, shape) => String(root) + '\n' + String(shape?.branch ?? '') + '\n' + String(shape?.head ?? '')

      const loadCommits = useCallback(async (limit) => {
        const target = repoRef.current
        if (target === '') {
          setCommits({ loading: false, error: '', list: [], hasMore: false })
          return
        }
        setCommits((previous) => ({ ...previous, loading: true, error: '' }))
        const data = await fetchCommits(target, limit)
        if (data.ok === false) {
          const raw = typeof data.error === 'string' && data.error !== '' ? data.error : t('commits.error')
          setCommits({
            loading: false,
            error: isStaleHostError(raw) ? t('commits.staleHost') : raw,
            list: [],
            hasMore: false,
          })
          return
        }
        setCommits({
          loading: false,
          error: '',
          list: Array.isArray(data.commits) ? data.commits : [],
          hasMore: data.hasMore === true,
        })
      }, [t])

      // History loads when the repository, branch, or HEAD changes — not on
      // every 4-second status tick, because `git log` is a real git call.
      useEffect(() => {
        if (status === null) return
        if (status.isRepo !== true) {
          commitsSignatureRef.current = ''
          setCommits((previous) => (previous.list.length === 0 && previous.error === '' && !previous.loading
            ? previous
            : { loading: false, error: '', list: [], hasMore: false }))
          return
        }
        const signature = historySignature(repo, status)
        if (commitsSignatureRef.current === signature) return
        commitsSignatureRef.current = signature
        loadCommits(commitsLimit)
      }, [status, repo, commitsLimit, loadCommits])

      // Switching worktree (or session) reloads: the old status belongs to
      // another working tree.
      useEffect(() => {
        setStatus(null)
        if (viewCwd === '') return
        refresh()
      }, [viewCwd, refresh])

      // A different working tree gets a clean panel (no stale diff/commit view).
      useEffect(() => {
        setView({ kind: 'list' })
        setDiffState({ loading: false, error: '', diff: null })
        setCommitState({ loading: false, error: '', detail: null, diff: null })
      }, [viewCwd])

      useEffect(() => {
        setWorktreeView(null)
      }, [cwd])

      useEffect(() => {
        let disposed = false
        const tick = () => {
          if (disposed) return
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          refresh()
        }
        const timer = setInterval(tick, POLL_MS)
        const onFocus = () => refresh()
        window.addEventListener('focus', onFocus)
        return () => {
          disposed = true
          clearInterval(timer)
          window.removeEventListener('focus', onFocus)
        }
      }, [refresh])

      useEffect(() => {
        if (notice === '') return undefined
        const timer = setTimeout(() => setNotice(''), 4000)
        return () => clearTimeout(timer)
      }, [notice])

      useEffect(() => {
        if (error === '') return undefined
        const timer = setTimeout(() => setError(''), 9000)
        return () => clearTimeout(timer)
      }, [error])

      useEffect(() => {
        if (menu === null) return undefined
        const onPointerDown = (event) => {
          const target = event.target
          if (target instanceof Element && target.closest('[data-dsc-menu]') !== null) return
          setMenu(null)
        }
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setMenu(null)
        }
        document.addEventListener('mousedown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [menu])

      const runOperation = useCallback(async (op, payload, options) => {
        if (busyRef.current) return null
        const target = options?.root ?? repo
        if (target === '') return null
        busyRef.current = true
        setBusy(true)
        try {
          const data = await postOperation({ op, cwd: target, ...payload })
          if (data.ok === false) {
            setError(typeof data.error === 'string' && data.error !== '' ? data.error : t('error.operationFailed'))
            return null
          }
          if (typeof data.message === 'string' && data.message !== '' && data.message !== t('notice.none')) setNotice(data.message)
          else setNotice('')
          await refresh()
          return data
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }, [repo, refresh, t])

      const changes = Array.isArray(status?.changes) ? status.changes : []
      const staged = Array.isArray(status?.staged) ? status.staged : []
      const conflicts = Array.isArray(status?.conflicts) ? status.conflicts : []
      const branches = Array.isArray(status?.branches) ? status.branches : []
      const hasChanges = changes.length > 0 || conflicts.length > 0
      const hasStaged = staged.length > 0

      const openDiff = useCallback(async (file, isStaged) => {
        setView({ kind: 'diff', file, staged: isStaged })
        setDiffState({ loading: true, error: '', diff: null })
        const data = await fetchDiff(repo, file.path, isStaged)
        if (data.ok === false) {
          setDiffState({ loading: false, error: typeof data.error === 'string' ? data.error : t('diff.empty'), diff: null })
          return
        }
        setDiffState({ loading: false, error: '', diff: data.diff })
      }, [repo, t])

      const closeDiff = useCallback(() => {
        setView({ kind: 'list' })
        setDiffState({ loading: false, error: '', diff: null })
        setCommitState({ loading: false, error: '', detail: null, diff: null })
      }, [])

      /** Manual history refresh: drop the cache key, then let the next status tick reload. */
      const reloadCommits = useCallback(() => {
        commitsSignatureRef.current = ''
        refresh()
      }, [refresh])

      const loadMoreCommits = useCallback(() => {
        const next = commitsLimit + 50
        setCommitsLimit(next)
        loadCommits(next)
      }, [commitsLimit, loadCommits])

      /** Clamp a candidate COMMITS share to the current split-container height. */
      const clampSplit = useCallback((ratio, height) => {
        if (!Number.isFinite(ratio) || !Number.isFinite(height) || height <= 0) return SPLIT_DEFAULT
        const min = Math.max(0.1, SPLIT_MIN_COMMITS / height)
        const max = Math.min(0.9, 1 - SPLIT_MIN_CHANGES / height)
        const low = Math.min(min, max)
        const high = Math.max(min, max)
        return Math.min(Math.max(ratio, low), high)
      }, [])

      const applySplit = useCallback((ratio, height) => {
        const next = clampSplit(ratio, height)
        splitRatioRef.current = next
        setSplitRatio(next)
        return next
      }, [clampSplit])

      const onSplitterPointerDown = useCallback((event) => {
        if (typeof event.button === 'number' && event.button !== 0) return
        const container = splitRef.current
        if (container === null) return
        const height = container.getBoundingClientRect().height
        if (height <= 0) return
        event.preventDefault()
        splitDragRef.current = { pointerId: event.pointerId, startY: event.clientY, startRatio: splitRatioRef.current, height }
        setResizing(true)
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // pointer capture is best-effort
        }
      }, [])

      const onSplitterPointerMove = useCallback((event) => {
        const drag = splitDragRef.current
        if (drag === null || event.pointerId !== drag.pointerId) return
        event.preventDefault()
        applySplit(drag.startRatio - (event.clientY - drag.startY) / drag.height, drag.height)
      }, [applySplit])

      const endSplitterDrag = useCallback((event) => {
        const drag = splitDragRef.current
        if (drag === null) return
        if (event !== undefined && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return
        splitDragRef.current = null
        setResizing(false)
        storeSplitRatio(splitRatioRef.current)
        try {
          event?.currentTarget?.releasePointerCapture?.(drag.pointerId)
        } catch {
          // capture may already be gone
        }
      }, [])

      const onSplitterKeyDown = useCallback((event) => {
        const container = splitRef.current
        if (container === null) return
        const height = container.getBoundingClientRect().height
        const step = event.shiftKey ? 0.08 : 0.03
        let next
        if (event.key === 'ArrowUp') next = splitRatioRef.current + step
        else if (event.key === 'ArrowDown') next = splitRatioRef.current - step
        else if (event.key === 'Home') next = 1
        else if (event.key === 'End') next = 0
        if (next === undefined) return
        event.preventDefault()
        storeSplitRatio(applySplit(next, height))
      }, [applySplit])

      const resetSplit = useCallback(() => {
        const container = splitRef.current
        if (container === null) return
        storeSplitRatio(applySplit(SPLIT_DEFAULT, container.getBoundingClientRect().height))
      }, [applySplit])

      const openCommit = useCallback(async (commit) => {
        setView({ kind: 'commit', commit })
        setCommitState({ loading: true, error: '', detail: null, diff: null })
        const data = await fetchCommit(repoRef.current, commit.hash)
        if (data.ok === false) {
          const raw = typeof data.error === 'string' && data.error !== '' ? data.error : t('commitDetail.missing')
          setCommitState({
            loading: false,
            error: isStaleHostError(raw) ? t('commits.staleHost') : raw,
            detail: null,
            diff: null,
          })
          return
        }
        const patch = typeof data.patch === 'string' ? data.patch : ''
        setCommitState({
          loading: false,
          error: '',
          detail: data.commit ?? null,
          diff: { patch, empty: patch === '' },
        })
      }, [t])

      const stageFile = useCallback((file) => { runOperation('stage', { paths: [file.path] }) }, [runOperation])
      const unstageFile = useCallback((file) => { runOperation('unstage', { paths: [file.path] }) }, [runOperation])
      const discardFile = useCallback((file) => {
        const message = t('confirm.discard', { path: file.path })
        if (typeof window.confirm === 'function' && !window.confirm(message)) return
        runOperation('discard', file.untracked === true
          ? { tracked: [], untracked: [file.path] }
          : { tracked: [file.path], untracked: [] })
      }, [runOperation, t])

      const stageAll = useCallback(() => {
        const paths = changes.map((file) => file.path).concat(conflicts.map((file) => file.path))
        if (paths.length === 0) return
        runOperation('stage', { paths })
      }, [changes, conflicts, runOperation])

      const unstageAll = useCallback(() => {
        const paths = staged.map((file) => file.path)
        if (paths.length === 0) return
        runOperation('unstage', { paths })
      }, [staged, runOperation])

      const discardAll = useCallback(() => {
        if (typeof window.confirm === 'function' && !window.confirm(t('confirm.discardAll'))) return
        const tracked = changes.filter((file) => file.untracked !== true).map((file) => file.path)
        const untracked = changes.filter((file) => file.untracked === true).map((file) => file.path)
        runOperation('discard', { tracked, untracked })
      }, [changes, runOperation, t])

      const checkoutBranch = useCallback((branch) => {
        setMenu(null)
        setBranchDraft('')
        runOperation('checkout', { branch })
      }, [runOperation])

      const createBranch = useCallback(() => {
        const name = branchDraft.trim()
        if (name === '') return
        const data = runOperation('createBranch', { name })
        if (data !== null) {
          setMenu(null)
          setBranchDraft('')
        }
      }, [branchDraft, runOperation])

      const panelClass = 'dsc-root' + (busy ? ' busy' : '') + (resizing ? ' resizing' : '')
      const styleTag = h('style', null, CSS)

      // ── header ────────────────────────────────────────────────────────────
      const branchLabel = status?.isRepo === true
        ? (status.branch !== null && status.branch !== undefined
          ? status.branch
          : (status.head !== null && status.head !== undefined ? 'HEAD ' + status.head : t('branch.noHead')))
        : ''

      // The right-Sidebar tab already shows `panel.title` in its tab strip, so the
      // in-panel title row exists for the root-scoped `main` panel only.
      const titleRow = props.showTitle === true
        ? h(
          'div',
          { className: 'dsc-titleRow' },
          h('span', { className: 'dsc-brand' }, h(Glyph, { name: 'branch', size: 16 })),
          h('span', { className: 'dsc-title' }, t('panel.title')),
        )
        : null

      // Linked worktrees sit indented under the branch row (VS Code lists the
      // same hierarchy in its Source Control Repositories view). When the panel
      // reads the primary worktree, that row is the branch row itself and only
      // the linked ones are indented below it; when the session runs inside a
      // linked worktree, the primary gets its own root row so the hierarchy
      // still reads "main → worktrees" instead of nesting main under a feature.
      const worktreeList = status?.isRepo === true && Array.isArray(status.worktrees) ? status.worktrees : []
      const primaryWorktree = worktreeList.find((entry) => entry.primary === true) ?? null
      // `current` is what `/status` was asked for — i.e. the worktree on screen.
      const currentWorktree = worktreeList.find((entry) => entry.current === true) ?? null
      const worktreeRoot = currentWorktree === null || currentWorktree.primary === true ? null : primaryWorktree
      const worktreeChildren = worktreeList.filter((entry) => {
        if (entry === worktreeRoot) return false
        if (entry.current === true) return false
        return true
      })
      const worktreeCount = worktreeChildren.length + (worktreeRoot === null ? 0 : 1)

      const openWorktree = (entry) => {
        if (entry.current === true || entry.prunable === true) return
        setMenu(null)
        const target = typeof entry.cwd === 'string' && entry.cwd !== '' ? entry.cwd : entry.path
        // Clicking the worktree the session already runs in is the same as
        // clearing the selection (no chip for the workspace itself).
        if (sameWorktreePath(target, cwdRef.current)) {
          setWorktreeView(null)
          return
        }
        setWorktreeView({ path: entry.path, cwd: entry.cwd, branch: entry.branch })
      }

      const renderWorktreeRow = (entry, isRoot) => {
        const label = entry.branch ?? ('HEAD ' + (entry.head === '' ? '?' : entry.head))
        return h(
          'button',
          {
            key: (isRoot ? 'root:' : 'wt:') + entry.path + '\n' + label,
            type: 'button',
            className: 'dsc-wtRow',
            'data-root': isRoot ? 'true' : undefined,
            'data-prunable': entry.prunable === true ? 'true' : undefined,
            disabled: entry.prunable === true,
            title: t('worktrees.open') + '\n' + label + '\n' + entry.path,
            onClick: () => openWorktree(entry),
          },
          h(Glyph, { name: 'branch', size: 12 }),
          h('span', { className: 'dsc-wtBranch' }, label),
          h('span', { className: 'dsc-wtPath' }, baseName(entry.path)),
        )
      }

      const worktreeRows = worktreeList.length < 2 || worktreeCount === 0
        ? null
        : h(
          'div',
          { className: 'dsc-worktrees', 'aria-label': t('worktrees.label') },
          worktreeRoot === null ? null : renderWorktreeRow(worktreeRoot, true),
          worktreeChildren.map((entry) => renderWorktreeRow(entry, false)),
        )

      const syncRow = status?.isRepo === true
        ? h(
          'div',
          { className: 'dsc-repoRow' },
          h('button', {
            type: 'button',
            className: 'dsc-branchBtn',
            title: t('action.switchBranch'),
            'data-dsc-menu': 'trigger-branch',
            'aria-expanded': menu === 'branch',
            onClick: () => setMenu(menu === 'branch' ? null : 'branch'),
          }, h(Glyph, { name: 'branch', size: 14 }), h('span', { className: 'dsc-branchName' }, branchLabel), h(Glyph, { name: 'chevron', size: 12 })),
          (status.ahead ?? 0) > 0
            ? h('span', { className: 'dsc-counter', title: t('branch.ahead', { count: status.ahead }) }, '↑' + String(status.ahead))
            : null,
          (status.behind ?? 0) > 0
            ? h('span', { className: 'dsc-counter', title: t('branch.behind', { count: status.behind }) }, '↓' + String(status.behind))
            : null,
          worktreeView === null
            ? null
            : h('button', {
              type: 'button',
              className: 'dsc-wtChip',
              title: t('worktrees.back'),
              'aria-label': t('worktrees.back'),
              onClick: () => setWorktreeView(null),
            },
            h(Glyph, { name: 'branch', size: 12 }),
            h('span', { className: 'dsc-wtChipLabel' }, baseName(worktreeView.path)),
            h('span', { className: 'dsc-wtChipReset', 'aria-hidden': true }, '×')),
          h('span', { className: 'dsc-flex' }),
          h('button', {
            type: 'button',
            className: 'dsc-iconBtn',
            title: t('action.more'),
            'aria-label': t('action.more'),
            'data-dsc-menu': 'trigger-more',
            'aria-expanded': menu === 'more',
            onClick: () => setMenu(menu === 'more' ? null : 'more'),
          }, h(Glyph, { name: 'more', size: 15 })),
          menu === 'more'
            ? h(MoreMenu, {
              t,
              hasChanges,
              hasStaged,
              onStageAll: () => { setMenu(null); stageAll() },
              onUnstageAll: () => { setMenu(null); unstageAll() },
              onDiscardAll: () => { setMenu(null); discardAll() },
            })
            : null,
          menu === 'branch'
            ? h(BranchMenu, {
              t,
              branches,
              current: status.branch ?? '',
              draft: branchDraft,
              onDraft: setBranchDraft,
              onCheckout: checkoutBranch,
              onCreate: createBranch,
            })
            : null,
        )
        : null

      // ── body ──────────────────────────────────────────────────────────────
      let body
      if (cwd === '') {
        body = h(
          'div',
          { className: 'dsc-emptyState' },
          h('span', { className: 'dsc-emptyIcon' }, h(Glyph, { name: 'branch', size: 30 })),
          h('div', { className: 'dsc-emptyTitle' }, t('empty.noWorkspace.title')),
          h('div', { className: 'dsc-emptyText' }, t('empty.noWorkspace.body')),
        )
      } else if (status === null) {
        body = h('div', { className: 'dsc-emptyState' }, h('div', { className: 'dsc-placeholder' }, t('loading')))
      } else if (status.git === false) {
        body = h(
          'div',
          { className: 'dsc-emptyState' },
          h('span', { className: 'dsc-emptyIcon' }, h(Glyph, { name: 'alert', size: 30 })),
          h('div', { className: 'dsc-emptyTitle' }, t('empty.gitMissing.title')),
          h('div', { className: 'dsc-emptyText' }, t('empty.gitMissing.body')),
        )
      } else if (status.isRepo !== true && status.vcs === 'svn') {
        body = h(
          'div',
          { className: 'dsc-emptyState' },
          h('span', { className: 'dsc-emptyIcon' }, h(Glyph, { name: 'branch', size: 30 })),
          h('div', { className: 'dsc-emptyTitle' }, t('empty.svn.title')),
          h('div', { className: 'dsc-emptyText' }, t('empty.svn.body')),
        )
      } else if (status.isRepo !== true) {
        body = h(
          'div',
          { className: 'dsc-emptyState' },
          h('span', { className: 'dsc-emptyIcon' }, h(Glyph, { name: 'branch', size: 30 })),
          h('div', { className: 'dsc-emptyTitle' }, t('empty.notRepo.title')),
          h('div', { className: 'dsc-emptyText' }, t('empty.notRepo.body')),
          h('button', {
            type: 'button',
            className: 'dsc-btn primary',
            disabled: busy,
            onClick: () => runOperation('init', {}, { root: cwd }),
          }, t('action.init')),
        )
      } else if (view.kind === 'commit') {
        const detail = commitState.detail ?? view.commit
        const when = detail.commitTime ?? detail.time
        body = h(
          'div',
          { className: 'dsc-commitView' },
          h(
            'div',
            { className: 'dsc-diffHeader' },
            h('button', {
              type: 'button',
              className: 'dsc-iconBtn',
              title: t('action.back'),
              'aria-label': t('action.back'),
              onClick: closeDiff,
            }, h(Glyph, { name: 'chevronLeft', size: 15 })),
            h('span', { className: 'dsc-diffPath' }, detail.shortHash),
            h('span', { className: 'dsc-commitHeaderSubject', title: detail.subject }, detail.subject),
          ),
          h(
            'div',
            { className: 'dsc-commitMeta' },
            h('div', { className: 'dsc-commitMetaLine' }, t('commitDetail.author') + ' · ' + detail.author + (detail.email === undefined || detail.email === '' ? '' : ' <' + detail.email + '>')),
            h('div', { className: 'dsc-commitMetaLine' }, t('commitDetail.committed') + ' · ' + absoluteTime(when) + (relativeTime(when) === '' ? '' : ' · ' + relativeTime(when))),
            typeof detail.stat === 'string' && detail.stat !== '' ? h('div', { className: 'dsc-commitMetaLine' }, detail.stat) : null,
            typeof detail.body === 'string' && detail.body !== '' ? h('pre', { className: 'dsc-commitBody' }, detail.body) : null,
          ),
          commitState.loading
            ? h('div', { className: 'dsc-diffBody' }, h('div', { className: 'dsc-placeholder' }, t('commitDetail.loading')))
            : h(DiffPane, { t, state: commitState }),
        )
      } else if (view.kind === 'diff') {
        body = h(
          'div',
          { className: 'dsc-diffView' },
          h(
            'div',
            { className: 'dsc-diffHeader' },
            h('button', {
              type: 'button',
              className: 'dsc-iconBtn',
              title: t('action.back'),
              'aria-label': t('action.back'),
              onClick: closeDiff,
            }, h(Glyph, { name: 'chevronLeft', size: 15 })),
            h('span', { className: 'dsc-diffPath', title: view.file.path }, view.file.path),
            h('span', { className: 'dsc-flex' }),
            h('span', { className: 'dsc-diffMeta' }, view.staged ? t('diff.staged') : t('diff.working')),
            view.staged
              ? h('button', {
                type: 'button',
                className: 'dsc-iconBtn',
                title: t('action.unstage'),
                'aria-label': t('action.unstage'),
                onClick: () => unstageFile(view.file),
              }, h(Glyph, { name: 'minus', size: 15 }))
              : h('button', {
                type: 'button',
                className: 'dsc-iconBtn',
                title: t('action.stage'),
                'aria-label': t('action.stage'),
                onClick: () => stageFile(view.file),
              }, h(Glyph, { name: 'plus', size: 15 })),
          ),
          h(DiffPane, { t, state: diffState }),
        )
      } else {
        const sections = []
        if (conflicts.length > 0) {
          sections.push(h(Section, {
            key: 'conflicts',
            t,
            kind: 'conflicts',
            files: conflicts,
            onOpen: openDiff,
            onStage: stageFile,
            onUnstage: unstageFile,
            onDiscard: discardFile,
            onStageAll: stageAll,
            onUnstageAll: unstageAll,
            onDiscardAll: discardAll,
          }))
        }
        sections.push(h(Section, {
          key: 'changes',
          t,
          kind: 'changes',
          files: changes,
          onOpen: openDiff,
          onStage: stageFile,
          onUnstage: unstageFile,
          onDiscard: discardFile,
          onStageAll: stageAll,
          onUnstageAll: unstageAll,
          onDiscardAll: discardAll,
        }))
        sections.push(h(Section, {
          key: 'staged',
          t,
          kind: 'staged',
          files: staged,
          onOpen: openDiff,
          onStage: stageFile,
          onUnstage: unstageFile,
          onDiscard: discardFile,
          onStageAll: stageAll,
          onUnstageAll: unstageAll,
          onDiscardAll: discardAll,
        }))
        const nothing = changes.length === 0 && staged.length === 0 && conflicts.length === 0
        body = h(
          'div',
          { className: 'dsc-split', ref: splitRef },
          h(
            'div',
            { className: 'dsc-changesRegion' },
            nothing
              ? h('div', { className: 'dsc-emptyState inline' }, h('div', { className: 'dsc-emptyText' }, t('changes.none')))
              : sections,
          ),
          commitsOpen
            ? h('div', {
              className: 'dsc-splitter',
              role: 'separator',
              'aria-orientation': 'horizontal',
              'aria-label': t('split.label'),
              'aria-valuenow': String(Math.round(splitRatio * 100)),
              'aria-valuemin': 10,
              'aria-valuemax': 90,
              tabIndex: 0,
              'data-dragging': resizing ? 'true' : undefined,
              onPointerDown: onSplitterPointerDown,
              onPointerMove: onSplitterPointerMove,
              onPointerUp: endSplitterDrag,
              onPointerCancel: endSplitterDrag,
              onLostPointerCapture: endSplitterDrag,
              onKeyDown: onSplitterKeyDown,
              onDoubleClick: resetSplit,
            })
            : null,
          h(CommitsSection, {
            t,
            commits,
            open: commitsOpen,
            height: commitsOpen ? String(Math.round(splitRatio * 1000) / 10) + '%' : null,
            onToggle: setCommitsOpen,
            busy,
            onOpen: openCommit,
            onMore: loadMoreCommits,
            onRefresh: reloadCommits,
            onFetch: () => runOperation('fetch'),
            onPull: () => runOperation('pull'),
            onPush: () => runOperation('push'),
          }),
        )
      }

      const footer = (error !== '' || notice !== '')
        ? h('div', { className: 'dsc-statusBar', 'data-tone': error !== '' ? 'error' : 'info' }, error !== '' ? error : notice)
        : null

      return h(
        'div',
        { className: panelClass, 'data-dsc-panel': PANEL_ID },
        styleTag,
        titleRow === null && syncRow === null && worktreeRows === null
          ? null
          : h('div', { className: 'dsc-header' }, titleRow, syncRow, worktreeRows),
        h('div', { className: 'dsc-main' }, body),
        footer,
      )
    }

    // ── styles (component-owned; unmount removes them) ──────────────────────
    const CSS = `
.dsc-root{height:100%;display:flex;flex-direction:column;min-height:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.5;position:relative}
.dsc-root.busy .dsc-main{opacity:.65}
.dsc-root.resizing{user-select:none;cursor:row-resize}
.dsc-root *{box-sizing:border-box}
.dsc-flex{flex:1}
.dsc-header{flex:none;display:flex;flex-direction:column;gap:8px;padding:10px 12px 8px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.dsc-titleRow{display:flex;align-items:center;gap:8px;position:relative;min-height:24px}
.dsc-brand{display:inline-flex;color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-title{font-size:13px;font-weight:600;letter-spacing:.01em}
.dsc-iconBtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer}
.dsc-iconBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-iconBtn:disabled{opacity:.45;cursor:default}
.dsc-iconBtn.small{width:22px;height:22px}
.dsc-worktrees{display:flex;flex-direction:column;gap:1px;padding-left:16px;max-height:120px;overflow-y:auto}
.dsc-wtRow{position:relative;display:flex;align-items:center;gap:6px;width:100%;min-height:22px;padding:2px 4px 2px 12px;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;font:inherit;font-size:12px;text-align:left;color:var(--dsw-alias-label-primary,#1f2328);cursor:pointer}
.dsc-wtRow::before{content:'';position:absolute;left:0;top:0;bottom:0;width:1px;background:var(--dsw-alias-border-l2,rgba(0,0,0,.12))}
.dsc-wtRow:last-child::before{bottom:50%}
.dsc-wtRow::after{content:'';position:absolute;left:0;top:50%;width:9px;height:1px;background:var(--dsw-alias-border-l2,rgba(0,0,0,.12))}
.dsc-wtRow:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dsc-wtRow svg{flex:none;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-wtRow[data-prunable="true"]{opacity:.5;cursor:default}
.dsc-wtRow:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dsc-wtChip{display:inline-flex;align-items:center;gap:4px;max-width:180px;height:20px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:11px;line-height:1;cursor:pointer}
.dsc-wtChip:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-wtChip svg{flex:none;color:var(--dsw-alias-state-business-primary,#0969da)}
.dsc-wtChipLabel{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dsc-wtChipReset{flex:none;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-wtRow[data-root="true"]{padding-left:4px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-wtRow[data-root="true"]::before,.dsc-wtRow[data-root="true"]::after{display:none}
.dsc-wtBadge{flex:none;margin-left:auto;padding:0 6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#57606a);font-size:10px;line-height:16px}
.dsc-wtBranch{flex:none;max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-wtPath{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px}
.dsc-repoRow{display:flex;align-items:center;gap:6px;position:relative;flex-wrap:wrap}
.dsc-branchBtn{display:inline-flex;align-items:center;gap:4px;max-width:240px;padding:3px 6px;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-primary,#1f2328);cursor:pointer;font:inherit;min-width:0}
.dsc-branchBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.dsc-branchName{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-counter{font-size:11px;color:var(--dsw-alias-label-secondary,#57606a);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.04));border-radius:8px;padding:0 6px;line-height:16px}
.dsc-btn{display:inline-flex;align-items:center;justify-content:center;height:26px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.18));border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.03));color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;cursor:pointer}
.dsc-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.dsc-btn.primary{background:var(--dsw-alias-state-business-primary,#0969da);border-color:transparent;color:#fff;font-weight:500}
.dsc-btn.primary:hover:not(:disabled){filter:brightness(1.05);background:var(--dsw-alias-state-business-primary,#0969da)}
.dsc-btn:disabled{opacity:.5;cursor:default}
.dsc-main{flex:1;min-height:0;display:flex;flex-direction:column;overflow:hidden}
.dsc-split{flex:1;min-height:0;display:flex;flex-direction:column}
.dsc-changesRegion{flex:1 1 auto;min-height:0;overflow-y:auto;padding:6px 8px 12px}
.dsc-commitsRegion{flex:0 0 auto;display:flex;flex-direction:column;min-height:0}
.dsc-commitsRegion[data-open="false"]{border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.dsc-splitter{flex:none;height:7px;position:relative;cursor:row-resize;touch-action:none;background:transparent}
.dsc-splitter::after{content:'';position:absolute;left:0;right:0;top:3px;height:1px;background:var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.dsc-splitter:hover::after,.dsc-splitter[data-dragging="true"]::after,.dsc-splitter:focus-visible::after{top:2px;height:2px;background:var(--dsw-alias-state-business-primary,#0969da)}
.dsc-splitter:focus-visible{outline:none}
.dsc-commitsHead{padding:5px 8px;cursor:pointer;user-select:none;flex:none}
.dsc-commitsHead:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04))}
.dsc-chevron{display:inline-flex;color:var(--dsw-alias-label-tertiary,#8c959f);transition:transform .12s ease}
.dsc-commitsHead[data-open="false"] .dsc-chevron{transform:rotate(-90deg)}
@media (prefers-reduced-motion:reduce){.dsc-chevron{transition:none}}
.dsc-commitList{flex:1;min-height:0;overflow-y:auto;padding:2px 8px 8px}
.dsc-commitsEmpty{padding:8px 4px;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-commitsEmpty[data-error="true"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-commitRow{display:flex;align-items:center;gap:6px;padding:3px 4px 3px 6px;border-radius:var(--dsw-radius-sm,4px);cursor:pointer;min-height:24px}
.dsc-commitRow:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dsc-commitRow:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dsc-commitDot{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#0969da);opacity:.6}
.dsc-commitSubject{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-commitHash{flex:none;font-family:var(--dsh-code-font-family,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-commitTime{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f);white-space:nowrap}
.dsc-ref{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 5px;border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:999px;font-size:10px;line-height:14px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-ref[data-head="true"]{color:var(--dsw-alias-state-business-primary,#0969da);border-color:currentColor}
.dsc-loadMore{display:block;width:100%;margin-top:2px;padding:4px 8px;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-state-business-primary,#0969da);font:inherit;font-size:12px;cursor:pointer}
.dsc-loadMore:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dsc-loadMore:disabled{opacity:.5;cursor:default}
.dsc-commitView{flex:1;min-height:0;display:flex;flex-direction:column}
.dsc-commitHeaderSubject{flex:1;min-width:0;font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-commitMeta{flex:none;max-height:38%;overflow-y:auto;padding:6px 12px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-commitMetaLine{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-commitBody{margin:4px 0 0;font:inherit;font-size:12px;white-space:pre-wrap;color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-section{margin-top:6px}
.dsc-sectionHead{display:flex;align-items:center;gap:6px;padding:4px 4px;border-radius:var(--dsw-radius-sm,4px);cursor:default}
.dsc-sectionHead:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04))}
.dsc-sectionTitle{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-count{font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));border-radius:8px;padding:0 6px;line-height:16px}
.dsc-sectionActions{display:none;align-items:center;gap:2px}
.dsc-sectionHead:hover .dsc-sectionActions{display:inline-flex}
.dsc-row{display:flex;align-items:center;gap:6px;width:100%;padding:3px 4px 3px 6px;border-radius:var(--dsw-radius-sm,4px);cursor:pointer;min-height:26px}
.dsc-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dsc-row:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dsc-status{flex:none;width:14px;text-align:center;font-size:11px;font-weight:700;font-family:var(--dsh-code-font-family,ui-monospace,SFMono-Regular,Consolas,monospace)}
.dsc-status[data-code="M"]{color:var(--dsw-alias-state-warning-primary,#9a6700)}
.dsc-status[data-code="A"]{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.dsc-status[data-code="U"]{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.dsc-status[data-code="D"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-status[data-code="R"]{color:var(--dsw-alias-state-business-primary,#0969da)}
.dsc-status[data-code="C"]{color:var(--dsw-alias-state-business-primary,#0969da)}
.dsc-status[data-code="!"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-fileName{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:60%}
.dsc-fileDir{color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
.dsc-rowActions{display:none;align-items:center;gap:1px;flex:none}
.dsc-row:hover .dsc-rowActions,.dsc-row:focus-within .dsc-rowActions{display:inline-flex}
.dsc-emptyState{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:32px 20px;text-align:center;color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-emptyState.inline{padding:20px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-emptyIcon{color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-emptyTitle{font-size:13px;font-weight:600;color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-emptyText{font-size:12px;max-width:300px}
.dsc-placeholder{padding:20px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-placeholder[data-error="true"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-diffView{flex:1;min-height:0;display:flex;flex-direction:column}
.dsc-diffHeader{flex:none;display:flex;align-items:center;gap:6px;padding:6px 8px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.dsc-diffPath{font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:55%;font-family:var(--dsh-code-font-family,ui-monospace,monospace)}
.dsc-diffMeta{font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-diffBody{flex:1;min-height:0;overflow:auto;background:var(--dsw-alias-bg-base,#fff)}
.dsc-diffCode{font-family:var(--dsh-code-font-family,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:12px;line-height:1.55;padding-bottom:12px;min-width:100%;width:max-content}
.dsc-line{white-space:pre;padding:0 10px;min-height:18px}
.dsc-line[data-kind="add"]{background:rgba(46,160,67,.12);color:var(--dsw-alias-state-success-primary,#1a7f37)}
.dsc-line[data-kind="del"]{background:rgba(248,81,73,.12);color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-line[data-kind="hunk"]{background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.04));color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-line[data-kind="meta"]{color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-line[data-kind="note"]{color:var(--dsw-alias-label-tertiary,#8c959f);font-style:italic}
.dsc-statusBar{flex:none;padding:5px 12px;font-size:11px;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-statusBar[data-tone="info"]{color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-statusBar[data-tone="error"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-menu{position:absolute;top:100%;left:0;z-index:40;min-width:220px;margin-top:4px;padding:6px;border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:var(--dsw-radius-md,6px);background:var(--dsw-alias-bg-overlay,#fff);box-shadow:0 6px 24px rgba(0,0,0,.14);color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-menu.compact{right:0;left:auto;min-width:180px}
.dsc-menuHead{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary,#57606a);padding:2px 6px 6px}
.dsc-menuList{max-height:240px;overflow-y:auto;display:flex;flex-direction:column}
.dsc-menuForm{display:flex;gap:6px;padding:6px 4px 2px;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));margin-top:4px}
.dsc-input{flex:1;min-width:0;height:26px;padding:0 8px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.18));border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;outline:none}
.dsc-input:focus{border-color:var(--dsw-alias-state-business-primary,#0969da)}
.dsc-menuRow{display:flex;align-items:center;gap:8px;width:100%;padding:5px 8px;border:none;background:transparent;border-radius:var(--dsw-radius-sm,4px);color:inherit;font:inherit;font-size:12px;text-align:left;cursor:pointer}
.dsc-menuRow:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.dsc-menuRow:disabled{opacity:.45;cursor:default}
.dsc-menuRow[data-danger="true"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-menuRow[data-separator="true"]{margin-top:4px;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));padding-top:6px;border-radius:0}
.dsc-menuRow[data-current="true"]{font-weight:600}
.dsc-menuLabel{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-menuCheck{color:var(--dsw-alias-state-business-primary,#0969da)}
.dsc-menuEmpty{padding:6px 8px;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:12px}
.dsc-panelIcon{display:inline-flex;align-items:center;justify-content:center}
`

    // Composer input-row branch control: sits in `conversation.input.left`, right
    // of the permission ("完全权限") and plan controls, matching their metrics.
    const BUTTON_CSS = `
.dsc-inputSlot{display:inline-flex;align-items:center;min-width:0;max-width:100%}
.dsc-inputBtn{box-sizing:border-box;display:inline-flex;align-items:center;gap:6px;height:26px;max-width:220px;padding:0 8px;border:.5px solid transparent;border-radius:var(--dsw-radius-md,6px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12px;line-height:1;white-space:nowrap;cursor:pointer}
.dsc-inputBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-inputBtn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:1px}
.dsc-inputBtnLabel{overflow:hidden;text-overflow:ellipsis;min-width:0}
`

    // ── plugin ──────────────────────────────────────────────────────────────
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-source-control: dictionaries')

        const translate = (key) => {
          try {
            return ctx.locale.bind(NS)(key)
          } catch {
            return key
          }
        }
        const label = () => translate('panel.title')

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: 20, label, locale: NS },
          SourceControlIcon,
        ))

        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID, locale: NS },
          function MainSourceControlPanel(props) {
            return h(SourceControlPanel, { ...props, showTitle: true })
          },
        ))

        // The right Sidebar is composition-optional: a deployment without it keeps
        // the left panel, and a deployment with it gets the tab and the input-row
        // branch button that opens that tab.
        ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
          scope.effect(() => scope.sidebarRightTabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            priority: 'extension',
            keepMounted: true,
            title: () => label(),
            guide: [{
              id: 'source-control',
              order: 20,
              title: () => label(),
              description: () => translate('panel.description'),
              icon: BranchIcon,
            }],
          }), 'dsh-source-control: rightbar tab type')

          scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register(
            { name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS },
            SourceControlPanel,
          ))

          // The branch control lives in the composer's input row, to the right of
          // the permission ("完全权限") and plan controls.
          scope.slots.inject('conversation.input.left', () => scope.slots.register(
            {
              name: 'conversation.input.left',
              id: PANEL_ID,
              order: -100,
              locale: NS,
              inject: () => ({ openSourceControl: () => scope.sidebarRight.openTab(TAB_KIND) }),
            },
            BranchButton,
          ))
        })
      },
    }
  },
})
