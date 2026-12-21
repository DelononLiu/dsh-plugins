/**
 * Browser half of dsh-source-control: a VS Code-style Source Control panel.
 *
 * Registers the right-Sidebar path and the composer entry:
 *  - right Sidebar tab type `source-control` (`sidebarRightTabs` + the keyed
 *    `sidebar.right.pane.tab` body) with a guide entry, and
 *  - `conversation.input.left` — the branch button in the composer input row,
 *    opens that tab.
 *
 * The old left-sidebar `sidebar.panellist` row and its root `main` panel were
 * removed: the panel is opened from the composer branch button or the right
 * Sidebar guide instead.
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
    // File-diff preview is portalled to body so it can sit in the main area
    // (left of the right Sidebar) instead of being clipped by the sidebar.
    let ReactDOM = null
    try { ReactDOM = require('react-dom') } catch { ReactDOM = null }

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
    /** Hover-intent delay: commit details show after resting on the row this long. */
    const HOVER_DELAY_MS = 1500
    /** File diff preview is a bit quicker than the commit hover card (1s vs 1.5s). */
    const FILE_HOVER_DELAY_MS = 1000
    /** Grace after leaving a changed-file row so the pointer can travel into the diff card to scroll it. */
    const HOVER_HIDE_DELAY_MS = 300

    // ── dictionaries ────────────────────────────────────────────────────────
    const zh = {
      'panel.title': '源代码管理',
      'panel.open': '打开源代码管理',
      'panel.description': '查看并提交当前工作区的 Git 更改',
      'action.refresh': '刷新',
      'action.fetch': '获取',
      'action.pull': '拉取',
      'action.push': '推送',
      'action.stage': '暂存更改',
      'action.unstage': '取消暂存',
      'action.discard': '放弃更改',
      'action.stageAll': '全部暂存',
      'action.unstageAll': '全部取消暂存',
      'action.discardAll': '放弃所有更改',
      'action.back': '返回列表',
      'action.init': '初始化仓库',
      'action.cancel': '取消',
      'changes.unstaged': 'Changes',
      'changes.staged': 'Staged Changes',
      'changes.conflicts': 'Merge Changes',
      'changes.none': '没有更改',
      'changes.trackedHint': '工作区干净',
      'branch.detached': '分离 HEAD',
      'branch.noHead': '尚无提交',
      'diff.staged': '已暂存',
      'diff.working': '工作区',
      'diff.empty': '没有可显示的差异',
      'diff.loading': '正在读取差异…',
      'diff.truncated': '差异过大，已截断',
      'commits.title': 'Commits',
      'commits.empty': '还没有提交',
      'commits.error': '读取提交历史失败',
      'commits.staleHost': '宿主端插件未更新：重启一次 DeepSeek Harness 后即可加载提交记录',
      'commits.more': '加载更多',
      'commits.open': '查看提交详情',
      'commits.toggle': '展开或折叠提交记录',
      'split.label': '拖动调整改动区与提交历史区的高度',
      'repos.title': 'Repositories',
      'repos.toggle': '展开或折叠仓库列表',
      'worktrees.label': '工作树',
      'worktrees.open': '点击查看该工作树',
      'worktrees.viewing': '正在查看',
      'worktrees.back': '返回工作区',
      'worktrees.toggle': '展开或折叠工作树',
      'commitDetail.loading': '正在读取提交…',
      'commitDetail.author': '作者',
      'commitDetail.committed': '提交时间',
      'commitDetail.missing': '找不到该提交',
      'commitDetail.files': '修改的文件',
      'commitDetail.noFiles': '没有文件改动',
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
      'action.fetch': 'Fetch',
      'action.pull': 'Pull',
      'action.push': 'Push',
      'action.stage': 'Stage changes',
      'action.unstage': 'Unstage changes',
      'action.discard': 'Discard changes',
      'action.stageAll': 'Stage all changes',
      'action.unstageAll': 'Unstage all changes',
      'action.discardAll': 'Discard all changes',
      'action.back': 'Back to changes',
      'action.init': 'Initialize repository',
      'action.cancel': 'Cancel',
      'changes.unstaged': 'Changes',
      'changes.staged': 'Staged Changes',
      'changes.conflicts': 'Merge Changes',
      'changes.none': 'No changes',
      'changes.trackedHint': 'Working tree clean',
      'branch.detached': 'Detached HEAD',
      'branch.noHead': 'No commits yet',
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
      'repos.title': 'Repositories',
      'repos.toggle': 'Expand or collapse repositories',
      'worktrees.label': 'Worktrees',
      'worktrees.open': 'Open this worktree',
      'worktrees.viewing': 'Viewing',
      'worktrees.back': 'Back to workspace',
      'worktrees.toggle': 'Expand or collapse worktrees',
      'commitDetail.loading': 'Reading commit…',
      'commitDetail.author': 'Author',
      'commitDetail.committed': 'Committed',
      'commitDetail.missing': 'Commit not found',
      'commitDetail.files': 'Files Changed',
      'commitDetail.noFiles': 'No file changes',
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
      chevron: ['M4 6l4 4 4-4'],
      chevronLeft: ['M10 4L6 8l4 4'],
      plus: ['M8 3v10M3 8h10'],
      minus: ['M3 8h10'],
      undo: ['M4 6h6a4 4 0 0 1 0 8H6', 'M4 6l3-3M4 6l3 3'],
      alert: ['M8 5v4', 'M8 11h.01', 'M8 2l6 11H2z'],
      file: ['M4 2h5l3 3v9H4z', 'M9 2v3h3'],
    }

    /**
     * Filled 16×16 glyphs (VS Code codicons, MIT: microsoft/vscode-codicons).
     * The worktree icon is filled rather than stroked, so it lives separately.
     */
    const FILLED_ICONS = {
      worktree: ['M4.5 0A2.503 2.503 0 0 0 2 2.5c0 1.207.86 2.217 2 2.449v6.101c-1.14.232-2 1.242-2 2.449c0 1.378 1.122 2.5 2.5 2.5s2.5-1.122 2.5-2.5c0-1.207-.86-2.217-2-2.449V4.949C6.14 4.717 7 3.707 7 2.5C7 1.122 5.878 0 4.5 0M6 13.5c0 .827-.673 1.5-1.5 1.5S3 14.327 3 13.5S3.673 12 4.5 12s1.5.673 1.5 1.5M4.5 4C3.673 4 3 3.327 3 2.5S3.673 1 4.5 1S6 1.673 6 2.5S5.327 4 4.5 4M14 5.5C14 4.122 12.878 3 11.5 3A2.503 2.503 0 0 0 9 5.5c0 1.199.849 2.201 1.977 2.443a1.5 1.5 0 0 1-.727 1.123c-.02.011-.032.03-.049.044a.5.5 0 0 0-.073.065a.5.5 0 0 0-.054.08a.4.4 0 0 0-.041.085q-.014.047-.02.098c-.003.022-.013.041-.013.064c0 .011.006.02.006.031q.005.044.018.089a.5.5 0 0 0 .035.104l.008.025c.009.016.025.026.036.041q.033.047.075.085q.033.027.071.048a.5.5 0 0 0 .091.044q.048.014.097.02c.021.003.04.013.062.013c.011 0 .02-.005.031-.006q.047-.005.094-.019a.5.5 0 0 0 .1-.034c.009-.004.018-.004.027-.009c.034-.02.059-.049.091-.07l.013-.01a2.49 2.49 0 0 0 1.12-1.899A2.5 2.5 0 0 0 14 5.503zM11.5 7c-.827 0-1.5-.673-1.5-1.5S10.673 4 11.5 4s1.5.673 1.5 1.5S12.327 7 11.5 7m-5 2a.5.5 0 1 1 0 1a.5.5 0 0 1 0-1m2.5.5a.5.5 0 1 1-1 0a.5.5 0 0 1 1 0'],
      // Repository row mark (VS Code codicon `repo`).
      repo: ['M12.5 12C12.776 12 13 11.776 13 11.5V3C13 1.895 12.105 1 11 1H5C3.895 1 3 1.895 3 3V13C3 14.105 3.895 15 5 15V15.5C5 15.702 5.122 15.885 5.309 15.962C5.495 16.039 5.711 15.997 5.854 15.854L6.5 15.208L7.146 15.854C7.242 15.95 7.37 16 7.5 16C7.564 16 7.63 15.987 7.691 15.962C7.878 15.885 8 15.702 8 15.5V15H12.5C12.776 15 13 14.776 13 14.5C13 14.224 12.776 14 12.5 14H8V13.5C8 13.224 7.776 13 7.5 13H5.5C5.224 13 5 13.224 5 13.5V14C4.448 14 4 13.552 4 13V12H12.5ZM4 3C4 2.448 4.448 2 5 2H11C11.552 2 12 2.448 12 3V11H4V3Z'],
      // Per-ref badge icons, verbatim from VS Code's git extension (Icons.head / branch / remoteBranch / tag).
      target: ['M9 8C9 8.552 8.552 9 8 9C7.448 9 7 8.552 7 8C7 7.448 7.448 7 8 7C8.552 7 9 7.448 9 8ZM12 8C12 10.209 10.209 12 8 12C5.791 12 4 10.209 4 8C4 5.791 5.791 4 8 4C10.209 4 12 5.791 12 8ZM11 8C11 6.343 9.657 5 8 5C6.343 5 5 6.343 5 8C5 9.657 6.343 11 8 11C9.657 11 11 9.657 11 8ZM15 8C15 11.866 11.866 15 8 15C4.134 15 1 11.866 1 8C1 4.134 4.134 1 8 1C11.866 1 15 4.134 15 8ZM14 8C14 4.686 11.314 2 8 2C4.686 2 2 4.686 2 8C2 11.314 4.686 14 8 14C11.314 14 14 11.314 14 8Z'],
      cloud: ['M8 4C6.34315 4 5 5.34315 5 7C5 7.27614 4.77614 7.5 4.5 7.5H4.25C3.00736 7.5 2 8.50736 2 9.75C2 10.9926 3.00736 12 4.25 12H11.75C12.9926 12 14 10.9926 14 9.75C14 8.50736 12.9926 7.5 11.75 7.5H11.5C11.2239 7.5 11 7.27614 11 7C11 5.34315 9.65685 4 8 4ZM4.03004 6.50733C4.27283 4.53062 5.95767 3 8 3C10.0423 3 11.7272 4.53063 11.97 6.50733C13.6623 6.62043 15 8.029 15 9.75C15 11.5449 13.5449 13 11.75 13H4.25C2.45507 13 1 11.5449 1 9.75C1 8.029 2.33769 6.62043 4.03004 6.50733Z'],
      tag: ['M11 6C10.4477 6 10 5.55228 10 5C10 4.44772 10.4477 4 11 4C11.5523 4 12 4.44772 12 5C12 5.55228 11.5523 6 11 6ZM2.58722 10.1357C1.80426 9.3566 1.80426 8.0934 2.58722 7.31428L7.32688 2.59785C7.70082 2.22574 8.20735 2.01572 8.73617 2.01353L11.9867 2.00002C13.1029 1.99538 14.008 2.89877 13.9999 4.00947L13.9755 7.3725C13.9717 7.89662 13.7608 8.3982 13.3884 8.76882L8.71865 13.4157C7.93569 14.1948 6.66627 14.1948 5.88331 13.4157L2.58722 10.1357ZM3.29605 8.01964C2.90458 8.4092 2.90458 9.0408 3.29606 9.43036L6.59214 12.7103C6.98362 13.0999 7.61834 13.0999 8.00982 12.7103L12.6795 8.06346C12.8658 7.87815 12.9712 7.62736 12.9731 7.3653L12.9975 4.00227C13.0016 3.44692 12.549 2.99522 11.9909 2.99754L8.74036 3.01105C8.47595 3.01215 8.22268 3.11716 8.03571 3.30321L3.29605 8.01964Z'],
      gitBranch: ['M14 5.5C14 4.121 12.879 3 11.5 3C10.121 3 9 4.121 9 5.5C9 6.682 9.826 7.669 10.93 7.928C10.744 8.546 10.177 9 9.5 9H6.5C5.935 9 5.419 9.195 5 9.512V4.949C6.14 4.717 7 3.707 7 2.5C7 1.121 5.879 0 4.5 0C3.121 0 2 1.121 2 2.5C2 3.708 2.86 4.717 4 4.949V11.05C2.86 11.282 2 12.292 2 13.499C2 14.878 3.121 15.999 4.5 15.999C5.879 15.999 7 14.878 7 13.499C7 12.317 6.174 11.33 5.07 11.071C5.256 10.453 5.823 9.999 6.5 9.999H9.5C10.723 9.999 11.74 9.115 11.954 7.953C13.116 7.738 14 6.723 14 5.5ZM3 2.5C3 1.673 3.673 1 4.5 1C5.327 1 6 1.673 6 2.5C6 3.327 5.327 4 4.5 4C3.673 4 3 3.327 3 2.5ZM6 13.5C6 14.327 5.327 15 4.5 15C3.673 15 3 14.327 3 13.5C3 12.673 3.673 12 4.5 12C5.327 12 6 12.673 6 13.5ZM11.5 7C10.673 7 10 6.327 10 5.5C10 4.673 10.673 4 11.5 4C12.327 4 13 4.673 13 5.5C13 6.327 12.327 7 11.5 7Z'],
      // COMMITS 工具栏：VS Code Source Control Graph 同款 codicon（refresh / git-fetch / repo-pull / repo-push）
      // 以及忙碌时代替语义图标的 loading 转圈。
      refresh: ['M3 8C3 5.23858 5.23858 3 8 3C9.63527 3 11.0878 3.78495 12.0005 5H10C9.72386 5 9.5 5.22386 9.5 5.5C9.5 5.77614 9.72386 6 10 6H12.8904C12.8973 6.00014 12.9041 6.00014 12.911 6H13C13.2761 6 13.5 5.77614 13.5 5.5V2.5C13.5 2.22386 13.2761 2 13 2C12.7239 2 12.5 2.22386 12.5 2.5V4.03138C11.4009 2.78613 9.79253 2 8 2C4.68629 2 2 4.68629 2 8C2 11.3137 4.68629 14 8 14C11.1301 14 13.6999 11.6035 13.9756 8.54488C14.0003 8.26985 13.7975 8.0268 13.5225 8.00202C13.2474 7.97723 13.0044 8.1801 12.9796 8.45512C12.75 11.003 10.6079 13 8 13C5.23858 13 3 10.7614 3 8Z'],
      fetch: ['M13.854 8.854L8.85401 13.854C8.75601 13.952 8.62801 14 8.50001 14C8.37201 14 8.24401 13.951 8.14601 13.854L3.14601 8.854C2.95101 8.659 2.95101 8.342 3.14601 8.147C3.34101 7.952 3.65801 7.952 3.85301 8.147L7.99901 12.293V10.427C7.99901 10.151 8.22301 9.927 8.49901 9.927C8.77501 9.927 8.99901 10.151 8.99901 10.427V12.293L13.145 8.147C13.34 7.952 13.657 7.952 13.852 8.147C14.047 8.342 14.047 8.659 13.852 8.854H13.854ZM8.50001 9C8.77601 9 9.00001 8.776 9.00001 8.5V6.5C9.00001 6.224 8.77601 6 8.50001 6C8.22401 6 8.00001 6.224 8.00001 6.5V8.5C8.00001 8.776 8.22401 9 8.50001 9ZM8.50001 5C8.77601 5 9.00001 4.776 9.00001 4.5V2.5C9.00001 2.224 8.77601 2 8.50001 2C8.22401 2 8.00001 2.224 8.00001 2.5V4.5C8.00001 4.776 8.22401 5 8.50001 5Z'],
      pull: ['M4.85 6.15C4.755 6.05 4.627 6 4.5 6C4.372 6 4.245 6.05 4.15 6.15C4.05 6.245 4 6.373 4 6.5C4 6.627 4.05 6.755 4.15 6.85L7.15 9.85C7.245 9.95 7.372 10 7.5 10C7.628 10 7.755 9.95 7.85 9.85L10.85 6.85C10.95 6.755 11 6.628 11 6.5C11 6.372 10.95 6.245 10.85 6.15C10.755 6.05 10.627 6 10.5 6C10.373 6 10.245 6.05 10.15 6.15L8 8.29V1.5C8 1.22 7.78 1 7.5 1C7.22 1 7 1.22 7 1.5V8.29L4.85 6.15Z', 'M9.95 13H12.5C12.78 13 13 13.22 13 13.5C13 13.78 12.78 14 12.5 14H9.95C9.72 15.14 8.71 16 7.5 16C6.29 16 5.28 15.14 5.05 14H2.5C2.22 14 2 13.78 2 13.5C2 13.22 2.22 13 2.5 13H5.05C5.28 11.86 6.29 11 7.5 11C8.71 11 9.72 11.86 9.95 13ZM6.09 14C6.29 14.58 6.85 15 7.5 15C8.15 15 8.71 14.58 8.91 14C8.97 13.84 9 13.68 9 13.5C9 13.32 8.97 13.16 8.91 13C8.71 12.42 8.15 12 7.5 12C6.85 12 6.29 12.42 6.09 13C6.03 13.16 6 13.32 6 13.5C6 13.68 6.03 13.84 6.09 14Z'],
      push: ['M4.85 4.85C4.755 4.95 4.627 5 4.5 5C4.372 5 4.245 4.95 4.15 4.85C4.05 4.755 4 4.627 4 4.5C4 4.373 4.05 4.245 4.15 4.15L7.15 1.15C7.245 1.05 7.372 1 7.5 1C7.628 1 7.755 1.05 7.85 1.15L10.85 4.15C10.95 4.245 11 4.372 11 4.5C11 4.628 10.95 4.755 10.85 4.85C10.755 4.95 10.627 5 10.5 5C10.373 5 10.245 4.95 10.15 4.85L8 2.71V9.5C8 9.78 7.78 10 7.5 10C7.22 10 7 9.78 7 9.5V2.71L4.85 4.85Z', 'M9.95 13H12.5C12.78 13 13 13.22 13 13.5C13 13.78 12.78 14 12.5 14H9.95C9.72 15.14 8.71 16 7.5 16C6.29 16 5.28 15.14 5.05 14H2.5C2.22 14 2 13.78 2 13.5C2 13.22 2.22 13 2.5 13H5.05C5.28 11.86 6.29 11 7.5 11C8.71 11 9.72 11.86 9.95 13ZM6.09 14C6.29 14.58 6.85 15 7.5 15C8.15 15 8.71 14.58 8.91 14C8.97 13.84 9 13.68 9 13.5C9 13.32 8.97 13.16 8.91 13C8.71 12.42 8.15 12 7.5 12C6.85 12 6.29 12.42 6.09 13C6.03 13.16 6 13.32 6 13.5C6 13.68 6.03 13.84 6.09 14Z'],
      loading: ['M13.5 8.5C13.224 8.5 13 8.276 13 8C13 5.243 10.757 3 8 3C5.243 3 3 5.243 3 8C3 8.276 2.776 8.5 2.5 8.5C2.224 8.5 2 8.276 2 8C2 4.691 4.691 2 8 2C11.309 2 14 4.691 14 8C14 8.276 13.776 8.5 13.5 8.5Z'],
    }

    function Glyph(props) {
      const filled = FILLED_ICONS[props.name]
      if (filled !== undefined) {
        return h(
          'svg',
          {
            width: props.size ?? 16,
            height: props.size ?? 16,
            viewBox: '0 0 16 16',
            fill: 'currentColor',
            stroke: 'none',
            'aria-hidden': true,
            focusable: false,
          },
          filled.map((d, index) => h('path', { key: index, d })),
        )
      }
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
      const normalize = (value) => String(value ?? '').replace(/[\\/]+$/u, '').replaceAll('\\', '/')
      const left = normalize(a)
      const right = normalize(b)
      if (left === '' || right === '') return false
      if (left === right) return true
      // Windows spellings (drive letter or a Windows-style path) compare
      // case-insensitively; POSIX paths stay exact.
      const windowsStyle = /^[A-Za-z]:\//u.test(left) || /^[A-Za-z]:\//u.test(right)
      return windowsStyle && left.toLowerCase() === right.toLowerCase()
    }

    function baseName(path) {
      const parts = String(path).split(/[\\/]/u)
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

    /**
     * Split `git show --patch` into per-file sections. `readCommitDetail` takes
     * `files` from `git show --name-status` in the same diff order, so section i
     * belongs to file i — used by the hover-on-file diff preview.
     */
    function splitCommitPatch(patch) {
      const text = String(patch ?? '')
      if (text === '') return []
      const starts = []
      const pattern = /^diff --git /gmu
      let match
      while ((match = pattern.exec(text)) !== null) starts.push(match.index)
      return starts.map((start, index) => text.slice(start, index + 1 < starts.length ? starts[index + 1] : undefined))
    }

    function unquoteGitPath(text) {
      const value = String(text).trim()
      if (value.startsWith('"') && value.endsWith('"')) {
        try { return JSON.parse(value) } catch { return value.slice(1, -1) }
      }
      return value
    }

    /**
     * Rebuild the changed-file rows from the patch text itself. `readCommitDetail`
     * sends `files` from name-status, but a page reload can pick up this client
     * before the host process is restarted (then `data.files` is absent); the
     * patch sections are already in the same order, so expansion still works.
     */
    function filesFromPatch(patch) {
      return splitCommitPatch(patch).map((section) => {
        const lines = section.split('\n')
        let path = ''
        let oldPath
        let status = 'M'
        for (const line of lines) {
          if (line.startsWith('new file mode ')) status = 'A'
          else if (line.startsWith('deleted file mode ')) status = 'D'
          else if (line.startsWith('rename from ')) { oldPath = unquoteGitPath(line.slice('rename from '.length)); status = 'R' }
          else if (line.startsWith('rename to ')) { path = unquoteGitPath(line.slice('rename to '.length)); status = 'R' }
          else if (line.startsWith('copy from ')) { oldPath = unquoteGitPath(line.slice('copy from '.length)); status = 'C' }
          else if (line.startsWith('copy to ')) { path = unquoteGitPath(line.slice('copy to '.length)); status = 'C' }
          else if (line.startsWith('--- ')) {
            const raw = line.slice(4).split('\t')[0]
            if (raw !== '/dev/null' && raw.startsWith('a/')) oldPath = unquoteGitPath(raw.slice(2))
          } else if (line.startsWith('+++ ')) {
            const raw = line.slice(4).split('\t')[0]
            if (raw !== '/dev/null' && raw.startsWith('b/')) path = unquoteGitPath(raw.slice(2))
          }
        }
        if (path === '') path = oldPath ?? ''
        if (path !== '' && oldPath === path) oldPath = undefined
        return oldPath === undefined ? { status, path } : { status, path, oldPath }
      }).filter((file) => file.path !== '')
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

    /** Local calendar-day key used to group COMMITS rows ('' for invalid times). */
    function commitDayKey(time) {
      if (!Number.isFinite(time) || time <= 0) return ''
      const date = new Date(time)
      return date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate()
    }

    /** `HH:mm` for commits after the first one of the same day. */
    function commitClockTime(time) {
      if (!Number.isFinite(time) || time <= 0) return ''
      const date = new Date(time)
      return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
    }

    /** `MM-DD HH:mm` for the first commit of a day (VS Code's COMMITS column). */
    function commitDateTime(time) {
      if (!Number.isFinite(time) || time <= 0) return ''
      const date = new Date(time)
      return String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0') + ' ' + commitClockTime(time)
    }

    /** VS Code Source Control Graph lane palette (scmGraph.foreground1..5), in lane order. */
    const COMMIT_GRAPH_COLORS = ['#FFB000', '#DC267F', '#994F00', '#40B0A6', '#B66DFF']
    const COMMIT_GRAPH_LANE_GAP = 12
    const COMMIT_GRAPH_ROW_HEIGHT = 26

    /**
     * Lay out one page of commits as swim lanes (newest first), from the `parents`
     * git log reports. Each row says where its node sits, which lanes pass through
     * and which lanes its parents continue on — enough to draw connected dots.
     *
     * `before`/`after` hold the lane colour (or null) above/below the row, so a
     * lane keeps its colour while it lives; a new fork gets the next of the five
     * VS Code graph colours.
     *
     * @param {object[]} commits readCommits rows, newest first
     * @returns {{ rows: Array<{ node: number, nodeColor: string, before: Array<string|null>, after: Array<string|null>, targets: number[] }>, lanes: number }}
     */
    function buildCommitGraph(commits) {
      const lanes = []
      const rows = []
      let colorIndex = -1
      let laneCount = 1
      for (const commit of commits) {
        const parents = Array.isArray(commit.parents) ? commit.parents : []
        const before = lanes.map((lane) => (lane === null ? null : lane.color))
        let node = lanes.findIndex((lane) => lane !== null && lane.hash === commit.hash)
        if (node === -1) {
          node = lanes.findIndex((lane) => lane === null)
          if (node === -1) {
            node = lanes.length
            lanes.push(null)
          }
          colorIndex += 1
          lanes[node] = { hash: commit.hash, color: COMMIT_GRAPH_COLORS[colorIndex % COMMIT_GRAPH_COLORS.length] }
        }
        const nodeColor = lanes[node].color
        const targets = []
        if (parents.length === 0) {
          lanes[node] = null
        } else {
          const first = parents[0]
          let target = lanes.findIndex((lane) => lane !== null && lane.hash === first)
          if (target === -1) {
            lanes[node] = { hash: first, color: nodeColor }
            target = node
          } else if (target !== node) {
            lanes[node] = null
          }
          targets.push(target)
          for (let index = 1; index < parents.length; index += 1) {
            const parent = parents[index]
            let lane = lanes.findIndex((item) => item !== null && item.hash === parent)
            if (lane === -1) {
              lane = lanes.findIndex((item) => item === null)
              if (lane === -1) {
                lane = lanes.length
                lanes.push(null)
              }
              colorIndex += 1
              lanes[lane] = { hash: parent, color: COMMIT_GRAPH_COLORS[colorIndex % COMMIT_GRAPH_COLORS.length] }
            }
            if (!targets.includes(lane)) targets.push(lane)
          }
        }
        rows.push({ node, nodeColor, before, after: lanes.map((lane) => (lane === null ? null : lane.color)), targets })
        laneCount = Math.max(laneCount, before.length, lanes.length)
      }
      return { rows, lanes: laneCount }
    }

    /** One COMMITS row's graph cell: pass-through lanes, the node circle and edges to its parents. */
    function CommitGraph(props) {
      const row = props.row
      const H = COMMIT_GRAPH_ROW_HEIGHT
      const W = Math.max(14, props.lanes * COMMIT_GRAPH_LANE_GAP + 2)
      const x = (lane) => 5 + lane * COMMIT_GRAPH_LANE_GAP
      const cy = H / 2
      const children = []
      const laneTotal = Math.max(row.before.length, row.after.length)
      for (let lane = 0; lane < laneTotal; lane += 1) {
        const color = row.before[lane] ?? row.after[lane]
        if (!color) continue
        if (lane === row.node) {
          if (row.before[lane]) {
            children.push(h('line', { key: 'up', x1: x(lane), y1: 0, x2: x(lane), y2: cy, stroke: color, strokeWidth: 1.4 }))
          }
          continue
        }
        if (row.before[lane]) {
          children.push(h('line', { key: 'pass:' + lane, x1: x(lane), y1: 0, x2: x(lane), y2: H, stroke: color, strokeWidth: 1.4 }))
        }
      }
      row.targets.forEach((target, index) => {
        const color = row.after[target] ?? row.nodeColor
        if (target === row.node) {
          children.push(h('line', { key: 'down', x1: x(target), y1: cy, x2: x(target), y2: H, stroke: color, strokeWidth: 1.4 }))
        } else {
          children.push(h('path', {
            key: 'edge:' + index,
            d: 'M ' + x(row.node) + ' ' + cy
              + ' C ' + x(row.node) + ' ' + (cy + 8) + ', ' + x(target) + ' ' + (H - 8) + ', ' + x(target) + ' ' + H,
            fill: 'none',
            stroke: color,
            strokeWidth: 1.4,
          }))
        }
      })
      children.push(h('circle', { key: 'node', cx: x(row.node), cy, r: 3.2, fill: row.nodeColor }))
      return h('svg', {
        className: 'dsc-commitGraph',
        width: W,
        height: H,
        viewBox: '0 0 ' + W + ' ' + H,
        'aria-hidden': true,
        focusable: false,
      }, children)
    }

    /** VS Code's history-item icons: HEAD target, branch, remote cloud, tag. */
    const REF_ICON = {
      head: 'target',
      detached: 'target',
      branch: 'gitBranch',
      remote: 'cloud',
      tag: 'tag',
      other: 'gitBranch',
    }

    /**
     * One COMMITS ref badge: its label and the kind that picks icon/colour.
     * The host sends `{ name, kind }`; the raw `%D` string form stays accepted
     * so a client reloaded against an older host still renders.
     *
     * @param {{name: string, kind: string}|string} ref
     * @returns {{ label: string, kind: string }}
     */
    function decorateRef(ref) {
      if (ref !== null && typeof ref === 'object') {
        const kind = typeof ref.kind === 'string' ? ref.kind : 'other'
        return { label: String(ref.name ?? ''), kind: REF_ICON[kind] === undefined ? 'other' : kind }
      }
      const text = String(ref ?? '').trim()
      if (text === 'HEAD') return { label: 'HEAD', kind: 'detached' }
      if (text.startsWith('HEAD -> ')) {
        return { label: text.slice('HEAD -> '.length).replace(/^refs\/heads\//u, ''), kind: 'head' }
      }
      if (text.startsWith('tag: ')) {
        return { label: text.slice('tag: '.length).replace(/^refs\/tags\//u, ''), kind: 'tag' }
      }
      if (text.startsWith('refs/heads/')) return { label: text.slice('refs/heads/'.length), kind: 'branch' }
      if (text.startsWith('refs/remotes/')) return { label: text.slice('refs/remotes/'.length), kind: 'remote' }
      return { label: text, kind: 'other' }
    }

    // ── components ──────────────────────────────────────────────────────────
    /** Guide-page glyph: the branch mark without a sidebar row wrapper. */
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
          h(
            'button',
            {
              type: 'button',
              className: 'dsc-sectionToggle',
              'aria-expanded': props.collapsed !== true,
              onClick: () => props.onToggle?.(),
            },
            h('span', { className: 'dsc-chevron' }, h(Glyph, { name: 'chevron', size: 12 })),
            h('span', { className: 'dsc-sectionTitle' }, title),
            h('span', { className: 'dsc-count' }, String(files.length)),
          ),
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
        props.collapsed === true
          ? null
          : files.map((file) => h(FileRow, {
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

    /** One row of the COMMITS list: dot, subject, ref badges, time (`MM-DD HH:mm` only on a day's first row). */
    function CommitRow(props) {
      const t = props.t
      const commit = props.commit
      // Every decoration gets its own badge: a pushed tip is both `main` (HEAD)
      // and `origin/main`, and a tag must not disappear behind the branch.
      const refs = Array.isArray(commit.refs) ? commit.refs.map(decorateRef) : []
      const when = Number(commit.time)
      const stamp = props.firstOfDay === true ? commitDateTime(when) : commitClockTime(when)
      const expanded = props.expanded === true
      return h(
        'div',
        {
          className: 'dsc-commitRow' + (expanded ? ' dsc-commitRowOpen' : ''),
          role: 'button',
          tabIndex: 0,
          'aria-expanded': expanded,
          title: t('commits.open') + '\n' + commit.subject + '\n' + commit.shortHash + ' · ' + commit.author,
          onClick: () => props.onOpen(commit),
          onMouseEnter: (event) => props.onHover?.(event),
          onMouseLeave: () => props.onLeave?.(),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              props.onOpen(commit)
            }
          },
        },
        h(CommitGraph, { row: props.graph, lanes: props.lanes }),
        h('span', { className: 'dsc-commitSubject' }, commit.subject),
        refs.length === 0
          ? null
          : h(
            'span',
            { className: 'dsc-refs' },
            refs.map((ref, index) => h('span', {
              key: 'ref:' + index,
              className: 'dsc-ref',
              'data-kind': ref.kind,
              title: ref.label,
            },
            h(Glyph, { name: REF_ICON[ref.kind] ?? 'gitBranch', size: 11 }),
            h('span', { className: 'dsc-refName' }, ref.label))),
          ),
        h('span', { className: 'dsc-commitTime' }, stamp),
      )
    }

    /** Expanded COMMITS body: its changed files; hovering a file previews that file's diff. */
    function CommitFiles(props) {
      const t = props.t
      const entry = props.entry
      if (entry === undefined || entry.loading === true) {
        return h('div', { className: 'dsc-commitFiles' }, h('div', { className: 'dsc-commitFilesNote' }, t('commitDetail.loading')))
      }
      if (entry.error !== '') {
        return h('div', { className: 'dsc-commitFiles' }, h('div', { className: 'dsc-commitFilesNote', 'data-error': 'true' }, entry.error))
      }
      const files = Array.isArray(entry.files) ? entry.files : []
      if (files.length === 0) {
        return h('div', { className: 'dsc-commitFiles' }, h('div', { className: 'dsc-commitFilesNote' }, t('commitDetail.noFiles')))
      }
      return h(
        'div',
        { className: 'dsc-commitFiles' },
        files.map((file, index) => h('div', {
          key: 'file:' + index + ':' + file.path,
          className: 'dsc-commitFile',
          'data-status': file.status,
          title: file.oldPath === undefined ? file.path : file.oldPath + ' → ' + file.path,
          onMouseEnter: (event) => props.onHoverFile?.(file, event),
          onMouseLeave: () => props.onLeaveFile?.(),
        },
        h('span', { className: 'dsc-status', 'data-code': file.status }, file.status),
        h('span', { className: 'dsc-commitFilePath' }, file.path),
        typeof file.oldPath === 'string' && file.oldPath !== '' && file.oldPath !== file.path
          ? h('span', { className: 'dsc-commitFileOld', title: file.oldPath }, '← ' + file.oldPath)
          : null)),
      )
    }

    /** The COMMITS block: collapsible header, list, and a load-more row. */
    function CommitsSection(props) {
      const t = props.t
      const commits = props.commits
      const open = props.open === true
      const toggle = () => props.onToggle(!open)
      const count = commits.list.length + (commits.hasMore ? '+' : '')
      // 标题栏四个动作同一时刻只跑一个：只有被点的那个图标转圈（其余禁用），
      // 列表保持原样——不置全局 busy、不清空行。
      const action = typeof props.action === 'string' ? props.action : ''
      const busy = props.busy === true
      const toolButton = (name, labelKey, run) => h(
        'button',
        {
          type: 'button',
          className: 'dsc-iconBtn small',
          title: t(labelKey),
          'aria-label': t(labelKey),
          'aria-busy': action === name ? 'true' : undefined,
          disabled: busy || (action !== '' && action !== name),
          onClick: (event) => {
            event.stopPropagation()
            run()
          },
        },
        h('span', { className: 'dsc-toolGlyph' + (action === name ? ' dsc-toolGlyphSpin' : '') },
          h(Glyph, { name: action === name ? 'loading' : name, size: 14 })),
      )
      let content
      if (commits.loading && commits.list.length === 0) {
        content = h('div', { className: 'dsc-commitsEmpty' }, t('loading'))
      } else if (commits.error !== '') {
        content = h('div', { className: 'dsc-commitsEmpty', 'data-error': 'true' }, commits.error)
      } else if (commits.list.length === 0) {
        content = h('div', { className: 'dsc-commitsEmpty' }, t('commits.empty'))
      } else {
        const graph = buildCommitGraph(commits.list)
        const rows = []
        let previousDay = null
        for (let index = 0; index < commits.list.length; index += 1) {
          const commit = commits.list[index]
          const day = commitDayKey(commit.time)
          const firstOfDay = day !== previousDay
          if (firstOfDay && previousDay !== null) {
            rows.push(h('div', { key: 'day-sep:' + index, className: 'dsc-commitDaySep', role: 'separator' }))
          }
          rows.push(h(CommitRow, {
            key: commit.hash,
            t,
            commit,
            firstOfDay,
            graph: graph.rows[index],
            lanes: graph.lanes,
            expanded: props.expandedCommit === commit.hash,
            onOpen: props.onOpen,
            onHover: (event) => props.onHoverCommit?.(commit.hash, event),
            onLeave: () => props.onLeaveCommit?.(commit.hash),
          }))
          if (props.expandedCommit === commit.hash) {
            rows.push(h(CommitFiles, {
              key: 'files:' + commit.hash,
              t,
              entry: props.commitDetails?.[commit.hash],
              onHoverFile: (file, event) => props.onHoverFile?.(commit.hash, file, event),
              onLeaveFile: () => props.onLeaveFile?.(),
            }))
          }
          previousDay = day
        }
        content = rows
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
          toolButton('refresh', 'action.refresh', props.onRefresh),
          toolButton('fetch', 'action.fetch', props.onFetch),
          toolButton('pull', 'action.pull', props.onPull),
          toolButton('push', 'action.push', props.onPush),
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
      /** Worktree being viewed; null = the one the session runs in. */
      const [worktreeView, setWorktreeView] = useState(null)
      /** COMMITS 标题栏正在执行的图标动作（refresh/fetch/pull/push）；只驱动该图标转圈。 */
      const [commitsAction, setCommitsAction] = useState('')
      /** 「REPOSITORIES」区是否展开（默认展开，与 COMMITS 折叠同款）。 */
      const [reposOpen, setReposOpen] = useState(true)
      /** 已展开的 COMMITS 行 hash（'' = 没有）——点击一行展开它的修改文件列表。 */
      const [expandedCommit, setExpandedCommit] = useState('')
      /** hash → { loading, error, detail, files, patch }：展开与悬浮详情共用，按 commit 缓存。 */
      const [commitDetails, setCommitDetails] = useState({})
      /** 悬浮在 COMMITS 行上的详情卡：{ hash, style }。 */
      const [hoverCommit, setHoverCommit] = useState(null)
      /** 悬浮在展开文件上的 diff 卡：{ hash, path, style }。 */
      const [hoverFile, setHoverFile] = useState(null)
      /** 折叠的更改分区（kind → true；默认全部展开）。 */
      const [collapsedSections, setCollapsedSections] = useState({})
      /** 主工作树（大写）下的链接工作树是否展开。 */
      const [worktreesOpen, setWorktreesOpen] = useState(true)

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
      const panelRef = useRef(null)
      const commitDetailsRef = useRef(commitDetails)
      commitDetailsRef.current = commitDetails
      const commitRequestsRef = useRef(new Set())
      const hoverTimerRef = useRef(null)
      const hoverHideTimerRef = useRef(null)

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
        return data.status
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
        setExpandedCommit('')
        setCommitDetails({})
        commitDetailsRef.current = {}
        setHoverCommit(null)
        setHoverFile(null)
        if (hoverTimerRef.current !== null) {
          clearTimeout(hoverTimerRef.current)
          hoverTimerRef.current = null
        }
        if (hoverHideTimerRef.current !== null) {
          clearTimeout(hoverHideTimerRef.current)
          hoverHideTimerRef.current = null
        }
      }, [viewCwd])

      useEffect(() => {
        setWorktreeView(null)
      }, [cwd])

      useEffect(() => () => {
        if (hoverTimerRef.current !== null) clearTimeout(hoverTimerRef.current)
        if (hoverHideTimerRef.current !== null) clearTimeout(hoverHideTimerRef.current)
      }, [])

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

      /**
       * COMMITS 标题栏四个动作（refresh/fetch/pull/push）：只有被点的那枚图标转圈，
       * 不清空/不重挂列表、不置全局 busy、不写底部 notice——整块提交记录保持原样。
       * 成功/失败后都重新读取 status 并显式 `loadCommits`（fetch 不改 HEAD，签名不变，
       * 靠它才能拿到新的远端 ref）；git 输出只在失败时以 error 展示。
       */
      const runCommitsAction = useCallback(async (action) => {
        if (busyRef.current) return
        const target = repoRef.current
        if (target === '') return
        busyRef.current = true
        setCommitsAction(action)
        try {
          if (action !== 'refresh') {
            const data = await postOperation({ op: action, cwd: target })
            if (data.ok === false) {
              setError(typeof data.error === 'string' && data.error !== '' ? data.error : t('error.operationFailed'))
              return
            }
          }
          const next = await refresh()
          if (next?.isRepo === true) {
            // 后面这段显式 loadCommits 会取到最新历史；先写签名，避免 status 更新
            // 触发 signature effect 再重复跑一次 git log（pull 改了 HEAD 时）。
            commitsSignatureRef.current = historySignature(
              typeof next.root === 'string' && next.root !== '' ? next.root : target,
              next,
            )
            await loadCommits(commitsLimit)
          }
        } finally {
          busyRef.current = false
          setCommitsAction('')
        }
      }, [commitsLimit, loadCommits, refresh, t])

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

      /** Anchor a hover card just below its row (or above it when the row sits low in the panel). */
      const anchorStyleOf = useCallback((element) => {
        const root = panelRef.current
        if (root === null || element === null || element === undefined) return {}
        const rootRect = root.getBoundingClientRect()
        const rect = element.getBoundingClientRect()
        if (rect.top - rootRect.top > rootRect.height / 2) return { bottom: Math.max(0, rootRect.bottom - rect.bottom) }
        return { top: Math.max(0, rect.bottom - rootRect.top) }
      }, [])

      /**
       * One shared per-commit fetch: the inline expansion and the commit hover
       * card both read `{ detail, files, patch }` from here (commit ids are
       * immutable, so a hash → entry cache is safe for the panel's lifetime).
       */
      const loadCommitDetails = useCallback(async (hash) => {
        if (typeof hash !== 'string' || hash === '') return
        if (commitDetailsRef.current[hash] !== undefined) return
        if (commitRequestsRef.current.has(hash)) return
        commitRequestsRef.current.add(hash)
        const requestRoot = repoRef.current
        setCommitDetails((previous) => ({
          ...previous,
          [hash]: { loading: true, error: '', detail: null, files: [], patch: '' },
        }))
        try {
          const data = await fetchCommit(requestRoot, hash)
          if (repoRef.current !== requestRoot) return
          if (data.ok === false) {
            const raw = typeof data.error === 'string' && data.error !== '' ? data.error : t('commitDetail.missing')
            setCommitDetails((previous) => ({
              ...previous,
              [hash]: {
                loading: false,
                error: isStaleHostError(raw) ? t('commits.staleHost') : raw,
                detail: null,
                files: [],
                patch: '',
              },
            }))
            return
          }
          const patch = typeof data.patch === 'string' ? data.patch : ''
          const hostFiles = Array.isArray(data.files) ? data.files : null
          const files = hostFiles === null || (hostFiles.length === 0 && patch.trim() !== '')
            ? filesFromPatch(patch)
            : hostFiles
          setCommitDetails((previous) => ({
            ...previous,
            [hash]: {
              loading: false,
              error: '',
              detail: data.commit ?? null,
              files,
              patch,
            },
          }))
        } finally {
          commitRequestsRef.current.delete(hash)
        }
      }, [t])

      const clearHoverTimer = useCallback(() => {
        if (hoverTimerRef.current !== null) {
          clearTimeout(hoverTimerRef.current)
          hoverTimerRef.current = null
        }
      }, [])
      const clearHoverHideTimer = useCallback(() => {
        if (hoverHideTimerRef.current !== null) {
          clearTimeout(hoverHideTimerRef.current)
          hoverHideTimerRef.current = null
        }
      }, [])

      /** Click a COMMITS row: toggle its inline changed-file list (the VS Code graph interaction). */
      const toggleCommit = useCallback((commit) => {
        clearHoverTimer()
        clearHoverHideTimer()
        setExpandedCommit((previous) => (previous === commit.hash ? '' : commit.hash))
        setHoverCommit(null)
        setHoverFile(null)
        void loadCommitDetails(commit.hash)
      }, [clearHoverHideTimer, clearHoverTimer, loadCommitDetails])

      // Hover cards wait for hover-intent (HOVER_DELAY_MS) before showing: a pointer
      // merely passing over the list must not flash a card. Leaving cancels the timer.
      const hoverCommitRow = useCallback((hash, event) => {
        clearHoverTimer()
        clearHoverHideTimer()
        setHoverFile(null)
        const style = anchorStyleOf(event?.currentTarget ?? null)
        hoverTimerRef.current = setTimeout(() => {
          hoverTimerRef.current = null
          setHoverCommit({ hash, style })
          void loadCommitDetails(hash)
        }, HOVER_DELAY_MS)
      }, [anchorStyleOf, clearHoverHideTimer, clearHoverTimer, loadCommitDetails])
      const leaveCommitRow = useCallback((hash) => {
        clearHoverTimer()
        setHoverCommit((previous) => (previous !== null && previous.hash === hash ? null : previous))
      }, [clearHoverTimer])
      // File diff preview lives in the main area: its right edge is docked to
      // the left edge of the right Sidebar (right = innerWidth - sidebar.left),
      // its vertical position follows the pointer's y (clamped to the viewport),
      // and its max height is the fixed CSS cap (min(60vh, 480px)) so it scrolls.
      const fileDiffStyleOf = useCallback((pointerY) => {
        const root = panelRef.current
        if (root === null || typeof window === 'undefined' || typeof window.innerWidth !== 'number') return {}
        const rect = root.getBoundingClientRect()
        const width = Math.min(760, Math.max(320, rect.left - 24))
        const maxHeight = Math.min(480, window.innerHeight * 0.6)
        const pointer = typeof pointerY === 'number' && Number.isFinite(pointerY) ? pointerY : rect.top + 24
        const top = Math.min(Math.max(8, pointer - 24), Math.max(8, window.innerHeight - maxHeight - 12))
        return {
          right: Math.max(0, window.innerWidth - rect.left) + 'px',
          width: width + 'px',
          top: top + 'px',
        }
      }, [])

      const hoverCommitFile = useCallback((hash, file, event) => {
        clearHoverTimer()
        clearHoverHideTimer()
        setHoverCommit(null)
        const pointerY = typeof event?.clientY === 'number' ? event.clientY : undefined
        hoverTimerRef.current = setTimeout(() => {
          hoverTimerRef.current = null
          setHoverFile({ hash, path: file.path, style: fileDiffStyleOf(pointerY) })
          void loadCommitDetails(hash)
        }, FILE_HOVER_DELAY_MS)
      }, [clearHoverHideTimer, clearHoverTimer, fileDiffStyleOf, loadCommitDetails])
      const leaveCommitFile = useCallback(() => {
        clearHoverTimer()
        clearHoverHideTimer()
        // Leave a grace window so the pointer can travel from the file row into
        // the main-area diff card (to scroll it); entering the card cancels it.
        hoverHideTimerRef.current = setTimeout(() => {
          hoverHideTimerRef.current = null
          setHoverFile(null)
        }, HOVER_HIDE_DELAY_MS)
      }, [clearHoverHideTimer, clearHoverTimer])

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

      const panelClass = 'dsc-root' + (busy ? ' busy' : '') + (resizing ? ' resizing' : '')
      const styleTag = h('style', null, CSS)

      // ── header ────────────────────────────────────────────────────────────
      const branchLabel = status?.isRepo === true
        ? (status.branch !== null && status.branch !== undefined
          ? status.branch
          : (status.head !== null && status.head !== undefined ? 'HEAD ' + status.head : t('branch.noHead')))
        : ''

      // Every worktree is a row: the primary one doubles as the workspace header,
      // and any row is clickable — the session's own row clears the selection,
      // another one switches CHANGES/COMMITS/operations to that working tree.
      const worktreeList = status?.isRepo === true && Array.isArray(status.worktrees) ? status.worktrees : []
      // An older Host (or an odd git) may not report worktrees yet: fall back to
      // a single row describing the repository, so the header never disappears.
      const worktreeRowsSource = worktreeList.length > 0 || status?.isRepo !== true
        ? worktreeList
        : [{
          path: repo,
          cwd: repo,
          branch: status.branch ?? null,
          head: status.head ?? '',
          primary: true,
          current: true,
          prunable: false,
        }]
      const visibleWorktrees = worktreeRowsSource

      const openWorktree = (entry) => {
        if (entry.current === true || entry.prunable === true) return
        const target = typeof entry.cwd === 'string' && entry.cwd !== '' ? entry.cwd : entry.path
        if (sameWorktreePath(target, cwdRef.current)) {
          setWorktreeView(null)
          return
        }
        setWorktreeView({ path: entry.path, cwd: entry.cwd, branch: entry.branch })
      }

      const renderWorktreeRow = (entry) => {
        const isRoot = entry.primary === true
        const active = entry.current === true
        const target = typeof entry.cwd === 'string' && entry.cwd !== '' ? entry.cwd : entry.path
        const isSessionRow = sameWorktreePath(target, cwd)
        const folder = baseName(entry.path)
        const branch = entry.branch ?? ('HEAD ' + (entry.head === '' ? '?' : entry.head))
        const hint = active
          ? t('worktrees.viewing')
          : isSessionRow ? t('worktrees.back') : t('worktrees.open')
        // The primary row is the root of the REPOSITORIES tree: its folder name is
        // UPPER CASE and (when linked worktrees exist) its chevron folds the N
        // worktrees below it. Clicking the rest of the row still switches to it.
        const hasChildren = isRoot && visibleWorktrees.length > 1
        return h(
          'div',
          {
            key: entry.path + '\n' + branch,
            role: 'button',
            tabIndex: 0,
            className: 'dsc-wtRow',
            'data-root': isRoot ? 'true' : undefined,
            'data-active': active ? 'true' : undefined,
            'aria-current': active ? 'true' : undefined,
            'data-prunable': entry.prunable === true ? 'true' : undefined,
            'aria-disabled': entry.prunable === true ? 'true' : undefined,
            title: hint + '\n' + folder + '\n' + branch + '\n' + entry.path,
            onClick: () => openWorktree(entry),
            onKeyDown: (event) => {
              // Only the row itself: Enter on the nested fold button must not
              // also switch the viewed worktree.
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                openWorktree(entry)
              }
            },
          },
          isRoot
            ? (hasChildren
              ? h('button', {
                type: 'button',
                className: 'dsc-wtToggle',
                title: t('worktrees.toggle'),
                'aria-label': t('worktrees.toggle'),
                'aria-expanded': worktreesOpen,
                onClick: (event) => {
                  event.stopPropagation()
                  setWorktreesOpen((value) => !value)
                },
              }, h('span', { className: 'dsc-chevron' }, h(Glyph, { name: 'chevron', size: 12 })))
              : h('span', { className: 'dsc-wtToggleSpacer' }))
            : null,
          h(Glyph, { name: isRoot ? 'repo' : 'worktree', size: 13 }),
          h('span', { className: 'dsc-wtName' }, isRoot ? folder.toUpperCase() : folder),
          // A checkout adopted from a subdirectory says where it came from, so
          // the panel never looks like it is showing a different project.
          isRoot && typeof status?.adopted?.relative === 'string' && status.adopted.relative !== ''
            ? h('span', { className: 'dsc-wtAdopted', title: status.adopted.path }, status.adopted.relative)
            : null,
          h('span', { className: 'dsc-wtBranch', title: branch },
            h(Glyph, { name: 'gitBranch', size: 11 }),
            h('span', { className: 'dsc-wtBranchName' }, branch)),
        )
      }

      const worktreeRows = visibleWorktrees.length === 0
        ? null
        : h(
          'div',
          { className: 'dsc-repositories', 'aria-label': t('repos.title') },
          h(
            'button',
            {
              type: 'button',
              className: 'dsc-repoHead',
              title: t('repos.toggle'),
              'aria-label': t('repos.toggle'),
              'aria-expanded': reposOpen,
              onClick: () => setReposOpen((value) => !value),
            },
            h('span', { className: 'dsc-chevron' }, h(Glyph, { name: 'chevron', size: 12 })),
            h('span', { className: 'dsc-sectionTitle' }, t('repos.title')),
            h('span', { className: 'dsc-count' }, String(visibleWorktrees.length)),
          ),
          reposOpen
            ? h(
              'div',
              { className: 'dsc-worktrees', 'aria-label': t('worktrees.label') },
              visibleWorktrees
                .filter((entry) => entry.primary === true || worktreesOpen)
                .map((entry) => renderWorktreeRow(entry)),
            )
            : null,
        )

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
        const searchNote = typeof status.repoSearch?.error === 'string' && status.repoSearch.error !== ''
          ? status.repoSearch.error
          : ''
        body = h(
          'div',
          { className: 'dsc-emptyState' },
          h('span', { className: 'dsc-emptyIcon' }, h(Glyph, { name: 'branch', size: 30 })),
          h('div', { className: 'dsc-emptyTitle' }, t('empty.notRepo.title')),
          h('div', { className: 'dsc-emptyText' }, t('empty.notRepo.body')),
          searchNote === '' ? null : h('div', { className: 'dsc-emptyText' }, searchNote),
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
            collapsed: collapsedSections.conflicts === true,
            onToggle: () => setCollapsedSections((previous) => ({ ...previous, conflicts: !previous.conflicts })),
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
          collapsed: collapsedSections.changes === true,
          onToggle: () => setCollapsedSections((previous) => ({ ...previous, changes: !previous.changes })),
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
          collapsed: collapsedSections.staged === true,
          onToggle: () => setCollapsedSections((previous) => ({ ...previous, staged: !previous.staged })),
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
            action: commitsAction,
            onOpen: toggleCommit,
            expandedCommit,
            commitDetails,
            onHoverCommit: hoverCommitRow,
            onLeaveCommit: leaveCommitRow,
            onHoverFile: hoverCommitFile,
            onLeaveFile: leaveCommitFile,
            onMore: loadMoreCommits,
            onRefresh: () => runCommitsAction('refresh'),
            onFetch: () => runCommitsAction('fetch'),
            onPull: () => runCommitsAction('pull'),
            onPush: () => runCommitsAction('push'),
          }),
        )
      }

      // ── hover cards (commits detail / per-file diff), width = the sidebar ─────
      const hoverCommitEntry = hoverCommit === null ? undefined : commitDetails[hoverCommit.hash]
      let hoverCommitCard = null
      if (hoverCommit !== null) {
        let content
        if (hoverCommitEntry === undefined || hoverCommitEntry.loading === true) {
          content = h('div', { className: 'dsc-hoverNote' }, t('commitDetail.loading'))
        } else if (hoverCommitEntry.error !== '') {
          content = h('div', { className: 'dsc-hoverNote', 'data-error': 'true' }, hoverCommitEntry.error)
        } else if (hoverCommitEntry.detail === null || hoverCommitEntry.detail === undefined) {
          content = h('div', { className: 'dsc-hoverNote' }, t('commitDetail.missing'))
        } else {
          const detail = hoverCommitEntry.detail
          const when = detail.commitTime ?? detail.time
          const files = Array.isArray(hoverCommitEntry.files) ? hoverCommitEntry.files : []
          content = h(
            'div',
            { className: 'dsc-hoverCommit' },
            h('div', { className: 'dsc-hoverSubject' }, detail.subject),
            h('div', { className: 'dsc-hoverMetaLine' }, detail.author + (detail.email === undefined || detail.email === '' ? '' : ' <' + detail.email + '>')),
            h('div', { className: 'dsc-hoverMetaLine' }, absoluteTime(when) + (relativeTime(when) === '' ? '' : ' · ' + relativeTime(when))),
            h('div', { className: 'dsc-hoverMetaLine dsc-hoverHash' }, detail.shortHash),
            typeof detail.stat === 'string' && detail.stat !== '' ? h('div', { className: 'dsc-hoverMetaLine' }, detail.stat) : null,
            typeof detail.body === 'string' && detail.body !== '' ? h('pre', { className: 'dsc-hoverBody' }, detail.body) : null,
            h('div', { className: 'dsc-hoverFilesTitle' }, t('commitDetail.files') + ' · ' + String(files.length)),
            files.length === 0
              ? h('div', { className: 'dsc-hoverNote' }, t('commitDetail.noFiles'))
              : files.map((file, index) => h('div', { key: 'hover-file:' + index, className: 'dsc-hoverFile' },
                h('span', { className: 'dsc-status', 'data-code': file.status }, file.status),
                h('span', { className: 'dsc-hoverFilePath', title: file.path }, file.path))),
          )
        }
        hoverCommitCard = h('div', { className: 'dsc-hoverCard', 'data-dsc-hover': 'commit', style: hoverCommit.style }, content)
      }

      let hoverFileCard = null
      if (hoverFile !== null) {
        const entry = commitDetails[hoverFile.hash]
        let content
        if (entry === undefined || entry.loading === true) {
          content = h('div', { className: 'dsc-hoverNote' }, t('commitDetail.loading'))
        } else if (entry.error !== '') {
          content = h('div', { className: 'dsc-hoverNote', 'data-error': 'true' }, entry.error)
        } else {
          const index = (Array.isArray(entry.files) ? entry.files : []).findIndex((file) => file.path === hoverFile.path)
          const sections = splitCommitPatch(entry.patch)
          const patch = index >= 0 ? (sections[index] ?? '') : ''
          content = h(
            'div',
            { className: 'dsc-hoverDiff' },
            h('div', { className: 'dsc-hoverDiffPath', title: hoverFile.path }, hoverFile.path),
            patch === ''
              ? h('div', { className: 'dsc-hoverNote' }, t('diff.empty'))
              : h(DiffPane, { t, state: { loading: false, error: '', diff: { patch, empty: false } } }),
          )
        }
        hoverFileCard = h('div', {
          className: 'dsc-hoverCard dsc-fileHoverCard',
          'data-dsc-hover': 'file',
          style: hoverFile.style,
          onMouseEnter: () => clearHoverHideTimer(),
          onMouseLeave: () => {
            clearHoverHideTimer()
            setHoverFile(null)
          },
        }, content)
      }

      const footer = (error !== '' || notice !== '')
        ? h('div', { className: 'dsc-statusBar', 'data-tone': error !== '' ? 'error' : 'info' }, error !== '' ? error : notice)
        : null

      const fileHoverPortal = hoverFileCard !== null
        && ReactDOM !== null
        && typeof ReactDOM.createPortal === 'function'
        && typeof document !== 'undefined'
        ? ReactDOM.createPortal(hoverFileCard, document.body)
        : hoverFileCard

      return h(
        'div',
        { className: panelClass, 'data-dsc-panel': PANEL_ID, ref: panelRef },
        styleTag,
        worktreeRows === null
          ? null
          : h('div', { className: 'dsc-header' }, worktreeRows),
        h('div', { className: 'dsc-main' }, body),
        footer,
        hoverCommitCard,
        fileHoverPortal,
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
.dsc-iconBtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer}
.dsc-iconBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-iconBtn:disabled{opacity:.45;cursor:default}
.dsc-iconBtn.small{width:22px;height:22px}
.dsc-toolGlyph{display:inline-flex;align-items:center;justify-content:center}
.dsc-toolGlyphSpin{animation:dsc-tool-spin 1s linear infinite}
@keyframes dsc-tool-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.dsc-toolGlyphSpin{animation:none}}
.dsc-worktrees{display:flex;flex-direction:column;gap:1px;max-height:120px;overflow-y:auto}
.dsc-repoHead{display:flex;align-items:center;gap:6px;width:100%;padding:2px 4px;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;font:inherit;text-align:left;color:var(--dsw-alias-label-primary,#1f2328);cursor:pointer}
.dsc-repoHead:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04))}
.dsc-repoHead:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dsc-repoHead[aria-expanded="false"] .dsc-chevron{transform:rotate(-90deg)}
.dsc-wtRow{position:relative;display:flex;align-items:center;gap:6px;width:100%;min-height:22px;padding:2px 4px 2px 12px;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;font:inherit;font-size:12px;text-align:left;color:var(--dsw-alias-label-primary,#1f2328);cursor:pointer}
.dsc-wtRow::before{content:'';position:absolute;left:0;top:0;bottom:0;width:1px;background:var(--dsw-alias-border-l2,rgba(0,0,0,.12))}
.dsc-wtRow:last-child::before{bottom:50%}
.dsc-wtRow::after{content:'';position:absolute;left:0;top:50%;width:9px;height:1px;background:var(--dsw-alias-border-l2,rgba(0,0,0,.12))}
.dsc-wtRow:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dsc-wtRow svg{flex:none;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dsc-wtRow[data-prunable="true"]{opacity:.5;cursor:default}
.dsc-wtRow[data-active="true"]{background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));font-weight:600;cursor:default}
.dsc-wtRow:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dsc-wtRow:not([data-root="true"]){margin-left:16px;width:auto}
.dsc-wtToggle{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px;padding:0;border:none;background:transparent;color:var(--dsw-alias-label-tertiary,#8c959f);cursor:pointer}
.dsc-wtToggle:hover{color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-wtToggle[aria-expanded="false"] .dsc-chevron{transform:rotate(-90deg)}
.dsc-wtToggleSpacer{flex:none;display:inline-block;width:16px}
.dsc-wtRow[data-root="true"]{padding-left:4px;color:var(--dsw-alias-label-primary,#1f2328);font-size:12px;font-weight:500}
.dsc-wtRow[data-root="true"]::before,.dsc-wtRow[data-root="true"]::after{display:none}
.dsc-wtBadge{flex:none;margin-left:auto;padding:0 6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#57606a);font-size:10px;line-height:16px}
.dsc-wtName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-wtAdopted{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px}
.dsc-wtBranch{flex:none;display:inline-flex;align-items:center;gap:3px;max-width:46%;min-width:0;overflow:hidden;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px}
.dsc-wtBranch svg{flex:none}
.dsc-wtBranchName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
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
.dsc-commitRow{display:flex;align-items:center;gap:6px;padding:0 4px 0 2px;border-radius:var(--dsw-radius-sm,4px);cursor:pointer;min-height:26px}
.dsc-commitRow:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dsc-commitRow:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dsc-commitGraph{flex:none;display:block;overflow:visible}
.dsc-commitSubject{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-commitTime{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f);white-space:nowrap}
".dsc-commitDaySep{height:0;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));margin:4px 2px}
.dsc-commitRowOpen{background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.04))}
.dsc-commitFiles{display:flex;flex-direction:column;padding:0 0 4px 22px}
.dsc-commitFile{display:flex;align-items:center;gap:6px;min-height:22px;padding:1px 6px;border-radius:var(--dsw-radius-sm,4px);font-size:12px;cursor:pointer}
.dsc-commitFile:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dsc-commitFilePath{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-commitFileOld{flex:none;max-width:30%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px}
.dsc-commitFilesNote{padding:1px 6px;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:12px}
.dsc-commitFilesNote[data-error="true"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-hoverCard{position:absolute;left:0;right:0;z-index:30;box-sizing:border-box;max-height:62%;overflow:hidden;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.18));border-radius:var(--dsw-radius-md,6px);background:var(--dsw-alias-bg-base,#fff);box-shadow:0 6px 20px rgba(0,0,0,.18);pointer-events:none;font-size:12px;line-height:1.5}
.dsc-hoverSubject{font-weight:600;margin-bottom:2px}
.dsc-hoverMetaLine{color:var(--dsw-alias-label-secondary,#57606a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-hoverHash{font-family:var(--dsh-code-font-family,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:11px}
.dsc-hoverBody{margin:4px 0;padding:4px 6px;border-radius:4px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.04));font:inherit;white-space:pre-wrap}
.dsc-hoverFilesTitle{margin-top:6px;padding-top:4px;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-hoverFile{display:flex;align-items:center;gap:6px;font-size:12px}
.dsc-hoverFilePath{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-hoverNote{padding:2px 0;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:12px}
.dsc-hoverNote[data-error="true"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dsc-hoverDiffPath{font-weight:600;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-fileHoverCard{position:fixed;left:auto;right:auto;z-index:60;overflow-y:auto;overscroll-behavior:contain;pointer-events:auto;max-height:min(60vh,480px)}
.dsc-refs{display:inline-flex;align-items:center;gap:4px;flex:0 1 auto;min-width:0;max-width:55%;overflow:hidden}
.dsc-ref{display:inline-flex;align-items:center;gap:3px;flex:0 1 auto;min-width:0;overflow:hidden;white-space:nowrap;padding:0 5px;border:none;border-radius:999px;font-size:10px;line-height:14px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.06));color:var(--dsw-alias-label-secondary,#57606a)}
.dsc-ref svg{flex:none}
.dsc-refName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsc-ref[data-kind="head"],.dsc-ref[data-kind="detached"]{background:#1a5cff;color:var(--dsw-alias-label-on-color,#fff)}
.dsc-ref[data-kind="remote"]{background:#652d90;color:var(--dsw-alias-label-on-color,#fff)}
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
.dsc-sectionToggle{display:inline-flex;align-items:center;gap:6px;min-width:0;padding:0;border:none;background:transparent;font:inherit;color:inherit;cursor:pointer;text-align:left}
.dsc-sectionToggle:hover .dsc-sectionTitle{color:var(--dsw-alias-label-primary,#1f2328)}
.dsc-sectionToggle[aria-expanded="false"] .dsc-chevron{transform:rotate(-90deg)}
.dsc-sectionToggle:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:1px}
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

        // The right Sidebar owns the panel entry: the tab type plus the input-row
        // branch button that opens it. There is no left-sidebar row anymore.

        // The right Sidebar is composition-optional: without it the panel has no
        // entry (the old left-sidebar row and root main panel are gone).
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
