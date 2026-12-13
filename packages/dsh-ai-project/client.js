/**
 * Browser half of dsh-ai-project: the Task Operations panel.
 *
 * The panel is a task inbox + one-Task cockpit in the right Sidebar. It never
 * reads project files directly: the Host serves normalized list/detail through
 * the loopback route, and every action executes an existing Host slash command
 * through `ctx.remote.commands.execute`.
 *
 * @module dsh-ai-project/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-ai-project',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useState } = React

    const API = '/api/dsh-ai-project'
    const TAB_ID = 'dsh-ai-project-task'
    const TAB_KIND = 'ai-project-task'
    const PANEL_ID = 'ai-project-task'
    const STAGES = ['draft', 'spec-review', 'ready', 'executing', 'evidence', 'br-review', 'merged', 'closed']
    const STAGE_LABEL = {
      draft: '草稿', 'spec-review': '契约评审', ready: '待启动', executing: '执行中',
      evidence: '证据校验', 'br-review': 'BR 评审', merged: '待合并', closed: '已关闭',
    }
    const HUMAN_STAGES = new Set(['draft', 'spec-review', 'br-review', 'merged'])
    const EXECUTING_STAGES = new Set(['executing', 'evidence'])

    const CSS = `
.aip-inputBtn{display:inline-flex;align-items:center;height:26px;padding:0 8px;border:.5px solid transparent;border-radius:var(--dsw-radius-md,6px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12px;line-height:1;white-space:nowrap;cursor:pointer}
.aip-inputBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.aip-panel{height:100%;display:flex;flex-direction:column;min-height:0;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:13px}
.aip-head{flex:none;display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.aip-title{font-weight:600;font-size:13px}
.aip-count{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.aip-filters{display:flex;gap:4px;padding:8px 12px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.aip-filter{height:24px;padding:0 8px;border:0;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12px;cursor:pointer}
.aip-filter[data-active="true"]{background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary)}
.aip-list{flex:1;min-height:0;overflow:auto;padding:6px 8px 12px}
.aip-group{margin-top:6px}
.aip-groupTitle{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary,#57606a);padding:4px}
.aip-row{display:flex;align-items:center;gap:7px;width:100%;padding:6px 6px;border:0;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.aip-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.aip-num{flex:none;min-width:26px;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px}
.aip-rowTitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aip-stage{flex:none;font-size:10px;padding:1px 6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#57606a)}
.aip-empty{padding:24px 16px;color:var(--dsw-alias-label-tertiary,#8c959f);text-align:center;line-height:1.6}
.aip-error{padding:8px 12px;color:var(--dsw-alias-state-error-primary,#cf222e);font-size:12px;white-space:pre-wrap}
.aip-detail{flex:1;min-height:0;overflow:auto;padding:10px 12px 16px}
.aip-back{border:0;background:transparent;color:var(--dsw-alias-state-business-primary,#0969da);font:inherit;font-size:12px;cursor:pointer;padding:0 0 8px}
.aip-detailTitle{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:600}
.aip-detailMeta{color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px;margin-top:3px}
.aip-rail{display:flex;gap:2px;margin:12px 0;flex-wrap:wrap}
.aip-step{font-size:10px;padding:2px 6px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.04));color:var(--dsw-alias-label-tertiary,#8c959f)}
.aip-step[data-current="true"]{background:var(--dsw-alias-state-business-primary,#0969da);color:#fff}
.aip-step[data-past="true"]{color:var(--dsw-alias-label-secondary,#57606a)}
.aip-section{margin-top:14px}
.aip-sectionTitle{font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary,#57606a);margin-bottom:5px}
.aip-kv{display:grid;grid-template-columns:72px 1fr;gap:3px 8px;font-size:12px}
.aip-kv dt{color:var(--dsw-alias-label-tertiary,#8c959f)}
.aip-kv dd{margin:0;min-width:0;overflow-wrap:anywhere}
.aip-pre{margin:0;padding:8px;border:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));border-radius:6px;background:var(--dsw-alias-markdown-code-block,rgba(0,0,0,.03));font:var(--dsw-font-markdown-code-block-small,12px/1.5 ui-monospace,monospace);white-space:pre-wrap;max-height:220px;overflow:auto}
.aip-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:16px;padding-top:10px;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.aip-btn{height:26px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.18));border-radius:6px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.03));color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;cursor:pointer}
.aip-btn.primary{border-color:transparent;background:var(--dsw-alias-state-business-primary,#0969da);color:#fff}
.aip-btn:disabled{opacity:.45;cursor:default}
.aip-notice{padding:6px 12px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);white-space:pre-wrap}
.aip-notice[data-error="true"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
`

    async function readJson(url) {
      const response = await fetch(url, { credentials: 'same-origin' })
        const data = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }))
      if (!response.ok || data.ok === false) throw new Error(data.error ?? `HTTP ${response.status}`)
      return data
    }

    function selectCwd(state, sessionId) {
      if (sessionId === undefined || sessionId === null) return ''
      const row = state?.byId?.[sessionId]
      return typeof row?.cwd === 'string' ? row.cwd : ''
    }

    function TaskPanel(props) {
      const ctx = props.ctx
      const useSessions = props.useSessions
      const fallbackSessions = ctx.get('sessions')
      const fallbackCurrent = fallbackSessions?.list?.getSnapshot?.().current
      const sessionId = props.sessionId ?? fallbackCurrent
      const cwd = typeof useSessions === 'function'
        ? useSessions(state => selectCwd(state, sessionId))
        : selectCwd(fallbackSessions?.list?.getSnapshot?.(), sessionId)
      const [list, setList] = useState({ loading: true, tasks: [], counts: null, error: '' })
      const [selected, setSelected] = useState(null)
      const [detail, setDetail] = useState(null)
      const [filter, setFilter] = useState('all')
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)

      const loadList = useCallback(async () => {
        if (typeof cwd !== 'string' || cwd === '') {
          setList({ loading: false, tasks: [], counts: null, error: '当前会话没有工作区' })
          return
        }
        try {
          const data = await readJson(`${API}/tasks?cwd=${encodeURIComponent(cwd)}`)
          setList({ loading: false, tasks: data.tasks ?? [], counts: data.counts ?? null, error: '' })
        } catch (error) {
          setList({ loading: false, tasks: [], counts: null, error: String(error.message ?? error) })
        }
      }, [cwd])

      const loadDetail = useCallback(async (id) => {
        if (typeof cwd !== 'string' || cwd === '') return
        try {
          const data = await readJson(`${API}/task?cwd=${encodeURIComponent(cwd)}&id=${encodeURIComponent(id)}`)
          setDetail(data.task)
        } catch (error) {
          setNotice(String(error.message ?? error))
          setDetail(null)
        }
      }, [cwd])

      useEffect(() => { void loadList() }, [loadList])

      const open = async (id) => {
        setSelected(id)
        setNotice('')
        await loadDetail(id)
      }

      const refresh = async () => {
        await loadList()
        if (selected !== null) await loadDetail(selected)
      }

      const run = async (line, label) => {
        const remote = ctx.get('remote')
        if (remote?.commands === undefined || typeof remote.commands.execute !== 'function') {
          setNotice('Host 命令服务不可用')
          return
        }
        if (sessionId === undefined || sessionId === null) {
          setNotice('没有当前会话')
          return
        }
        setBusy(true)
        setNotice('')
        try {
          const response = await remote.commands.execute(sessionId, line)
          if (!response.ok) throw new Error(response.error?.message ?? '命令执行失败')
          const result = response.value?.result
          if (result?.kind === 'error') setNotice(result.text ?? `${label}失败`)
          else setNotice(result?.text ?? `${label}完成`)
          await refresh()
        } catch (error) {
          setNotice(String(error.message ?? error))
        } finally {
          setBusy(false)
        }
      }

      const visible = useMemo(() => {
        const tasks = list.tasks ?? []
        if (filter === 'human') return tasks.filter(task => HUMAN_STAGES.has(task.stage))
        if (filter === 'executing') return tasks.filter(task => EXECUTING_STAGES.has(task.stage))
        return tasks
      }, [list.tasks, filter])
      const grouped = useMemo(() => {
        const groups = new Map()
        for (const task of visible) {
          const key = task.stage
          if (!groups.has(key)) groups.set(key, [])
          groups.get(key).push(task)
        }
        return [...groups.entries()].sort((left, right) => STAGES.indexOf(left[0]) - STAGES.indexOf(right[0]))
      }, [visible])
      const humanCount = (list.tasks ?? []).filter(task => HUMAN_STAGES.has(task.stage)).length

      if (selected !== null) {
        const task = detail
        if (task === null) {
          return h('div', { className: 'aip-panel' },
            h('div', { className: 'aip-head' }, h('button', { className: 'aip-back', onClick: () => { setSelected(null); setDetail(null) } }, '← 任务')),
            h('div', { className: 'aip-empty' }, '读取中…'),
          )
        }
        const currentIndex = STAGES.indexOf(task.stage)
        const canReturn = task.stage === 'spec-review' || task.stage === 'br-review'
        const primary = task.stage === 'draft' ? h('button', { className: 'aip-btn primary', disabled: busy, onClick: () => run(`/task submit ${task.id}`, '送审') }, '送审')
          : task.stage === 'spec-review' ? h('button', { className: 'aip-btn primary', disabled: busy, onClick: () => run(`/task approve ${task.id}`, '批准契约') }, '批准契约')
            : task.stage === 'ready' ? h('button', { className: 'aip-btn primary', disabled: busy, onClick: () => run(`/task start ${task.id}`, '启动') }, '启动 Worker')
              : task.stage === 'br-review' ? h('button', { className: 'aip-btn primary', disabled: busy, onClick: () => run(`/task approve ${task.id}`, '通过') }, '通过 BR')
                : task.stage === 'merged' ? h('button', { className: 'aip-btn primary', disabled: busy, onClick: () => run(`/task close ${task.id}`, '关闭') }, '关闭 Task')
                  : null
        const returnButton = canReturn
          ? h('button', {
            className: 'aip-btn',
            disabled: busy,
            onClick: () => {
              const reason = window.prompt('打回原因（必填）')
              if (reason !== null && reason.trim() !== '') void run(`/task return ${task.id} ${reason.trim()}`, '打回')
            },
          }, '打回')
          : null
        return h('div', { className: 'aip-panel' },
          h('div', { className: 'aip-head' },
            h('button', { className: 'aip-back', onClick: () => { setSelected(null); setDetail(null) } }, '← 任务'),
            h('span', { className: 'aip-title' }, `#${task.number} ${task.type}`),
            h('span', { className: 'aip-stage' }, STAGE_LABEL[task.stage] ?? task.stage),
          ),
          notice === '' ? null : h('div', { className: 'aip-notice' }, notice),
          h('div', { className: 'aip-detail' },
            h('div', { className: 'aip-detailTitle' }, task.title),
            h('div', { className: 'aip-detailMeta' }, `${task.id} · 创建 ${task.createdAt || '—'} · 验收 ${task.acceptance} · 记录 ${task.records}`),
            h('div', { className: 'aip-rail' }, STAGES.map((stage, index) => h('span', {
              key: stage,
              className: 'aip-step',
              'data-current': stage === task.stage || undefined,
              'data-past': index < currentIndex || undefined,
            }, STAGE_LABEL[stage]))),
            h('div', { className: 'aip-section' },
              h('div', { className: 'aip-sectionTitle' }, '契约'),
              h('dl', { className: 'aip-kv' },
                h('dt', null, 'SOP'), h('dd', null, task.sop || '未绑定'),
                h('dt', null, '文件'), h('dd', null, task.file),
                h('dt', null, 'Specs'), h('dd', null, (task.specs ?? []).join(', ') || '—'),
                h('dt', null, 'Verify'), h('dd', null, (task.verifyCommands ?? []).join('\n') || '—'),
              ),
              h('div', { className: 'aip-sectionTitle', style: { marginTop: '8px' } }, '验收'),
              h('div', { className: 'aip-pre' }, (task.acceptanceItems ?? []).map((item, index) => `${index + 1}. ${item}`).join('\n') || '（空）'),
            ),
            task.errors?.length ? h('div', { className: 'aip-error' }, task.errors.join('\n')) : null,
            h('div', { className: 'aip-actions' }, primary, returnButton,
              h('button', { className: 'aip-btn', disabled: busy, onClick: () => run(`/task check ${task.id}`, '检查') }, '检查'),
              h('button', { className: 'aip-btn', disabled: busy, onClick: () => run(`/task review ${task.id}`, '评审') }, 'Review'),
              h('button', { className: 'aip-btn', disabled: busy, onClick: () => { setSelected(null); setDetail(null) } }, '返回列表'),
            ),
            h('details', { className: 'aip-section' },
              h('summary', { className: 'aip-sectionTitle' }, 'Task 文件'),
              h('pre', { className: 'aip-pre' }, task.raw),
            ),
          ),
        )
      }

      return h('div', { className: 'aip-panel' },
        h('div', { className: 'aip-head' },
          h('span', { className: 'aip-title' }, '任务'),
          h('span', { className: 'aip-count' }, `${humanCount} 待处理 / ${list.tasks?.length ?? 0}`),
        ),
        h('div', { className: 'aip-filters' },
          [['all', '全部'], ['human', '待我'], ['executing', '执行中']].map(([key, label]) => h('button', {
            key, className: 'aip-filter', 'data-active': filter === key || undefined, onClick: () => setFilter(key),
          }, label)),
        ),
        notice === '' ? null : h('div', { className: 'aip-notice' }, notice),
        list.error !== '' ? h('div', { className: 'aip-error' }, list.error) : null,
        h('div', { className: 'aip-list' },
          list.loading ? h('div', { className: 'aip-empty' }, '读取中…')
            : grouped.length === 0 ? h('div', { className: 'aip-empty' }, '没有任务')
              : grouped.map(([stage, tasks]) => h('div', { className: 'aip-group', key: stage },
                h('div', { className: 'aip-groupTitle' }, STAGE_LABEL[stage] ?? stage),
                tasks.map(task => h('button', { key: task.id, className: 'aip-row', onClick: () => { void open(task.id) } },
                  h('span', { className: 'aip-num' }, `#${task.number}`),
                  h('span', { className: 'aip-rowTitle' }, task.title),
                  h('span', { className: 'aip-stage' }, STAGE_LABEL[task.stage] ?? task.stage),
                )),
              )),
        ),
      )
    }

    function TaskButton(props) {
      return h('button', { className: 'aip-inputBtn', title: '任务操作', onClick: () => props.openTask?.() }, '任务')
    }

    return {
      inject: ['slots', 'sessions'],
      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'dsh-ai-project: Task Operations styles')

        ctx.inject(['sidebarRight', 'sidebarRightTabs'], scope => {
          scope.effect(() => scope.sidebarRightTabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            priority: 'extension',
            keepMounted: true,
            title: () => '任务',
            guide: [{ id: TAB_ID, order: 30, title: () => '任务', description: () => 'Task 列表与单任务操作' }],
          }), 'dsh-ai-project: rightbar tab type')

          scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register(
            { name: 'sidebar.right.pane.tab', key: TAB_ID },
            function AiProjectTaskPanel(props) {
              return h(TaskPanel, { ...props, ctx: scope })
            },
          ))

          scope.slots.inject('conversation.input.left', () => scope.slots.register(
            {
              name: 'conversation.input.left',
              id: PANEL_ID,
              order: -90,
              inject: () => ({ openTask: () => scope.sidebarRight.openTab(TAB_KIND) }),
            },
            TaskButton,
          ))
        })
      },
    }
  },
})
