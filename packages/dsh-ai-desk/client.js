/**
 * Browser half of dsh-ai-desk.
 *
 * Registers three things:
 *  - `sidebar.panellist` — a top-of-list row labelled 工作台 (id `ai-desk`);
 *  - `main` keyed `ai-desk` — the workbench page shell;
 *  - a DOM-injected **项目区** block above the official 工作区 section. The
 *    section renders `项目 → 任务 → 会话`: a project is a long-lived container,
 *    tasks belong to a project, and tasks link sessions (threads). A session's
 *    workspace stays DSH's native property (its cwd), shown here as a chip.
 *
 * The official 工作区 browser is intentionally untouched. Projects and task
 * links persist in `$DSH_HOME/ai-desk/state.json` through the host routes;
 * only expand/collapse state lives in localStorage.
 *
 * @module dsh-ai-desk/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-ai-desk',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const {
      IconArchiveOutlineRegular,
      IconCloseFillRegular,
      IconCloseOutlineRegular,
      IconEditOutlineRegular,
      IconEllipsisOutlineRegular,
      IconFolderOpenRegular,
      IconGlobeOutlineRegular,
      IconLayersOutlineRegular,
      IconLinkOutlineRegular,
      IconNewChatOutlineRegular,
      IconAppsAddOutlineRegular,
      IconListPenOutlineRegular,
      IconSearchOutlineRegular,
      IconTrashOutlineRegular,
      IconTriangleRightFillRegular,
      IconUnarchiveOutlineRegular,
      StateDot,
      useRowDragPreview,
    } = require('@deepseek-ai/dsh-client-ui-primitives')
    const { useEffect, useLayoutEffect, useReducer, useRef, useState } = React

    const NS = 'aiDesk'
    const PANEL_ID = 'ai-desk'
    const API = '/api/dsh-ai-desk'
    const PROJECT_SECTION_ATTR = 'data-dsh-ai-desk-projects'
    const COLLAPSED_TASKS_KEY = 'dsh.aiDesk.collapsedSubtasks'
    const COLLAPSED_UNASSIGNED_KEY = 'dsh.aiDesk.collapsedUnassigned'
    const VIEWED_PROJECT_KEY = 'dsh.aiDesk.viewedProjectId'
    const EXPANDED_TODO_KEY = 'dsh.aiDesk.expandedTodoProjects'
    const EXPANDED_DONE_KEY = 'dsh.aiDesk.expandedDoneProjects'
    const SESSION_MENU_SLOT = 'sidebar.workspaces.session.menu.item'
    const STATE_EVENT = 'dsh-ai-desk:state-changed'
    const WORKBENCH_TARGET_EVENT = 'dsh-ai-desk:open-workbench-target'

    const DRAG_PREVIEW_PROPERTIES = [
      '--dsh-sidebar-row-padding',
      '--dsh-sidebar-label-gap',
      '--dsh-sidebar-paint-inset',
    ]
    const TASK_STATUS_ORDER = ['todo', 'doing', 'done']
    const TASK_STATUS_META = {
      todo: { label: '待办', icon: TaskStatusIcon, color: 'var(--dsw-alias-label-tertiary,#8c959f)' },
      doing: { label: '进行中', icon: TaskStatusIcon, color: 'var(--dsw-alias-state-business-primary,#0969da)' },
      done: { label: '已完成', icon: TaskStatusIcon, color: 'var(--dsw-alias-state-success-primary,#1a7f37)' },
    }

    /**
     * Compose the unsent new-session draft from the user-owned context fields.
     * Empty fields are omitted; with no context this stays the task title only.
     */
    function buildTaskDraftPrompt(task, project) {
      const text = (value) => typeof value === 'string' ? value.trim() : ''
      const blocks = []
      const title = text(task.title)
      if (title !== '') blocks.push('任务：' + title)
      const projectName = text(project?.name)
      if (projectName !== '') blocks.push('项目：' + projectName)
      const projectContext = text(project?.context)
      if (projectContext !== '') blocks.push('【项目背景】\n' + projectContext)
      const goal = text(task.goal)
      if (goal !== '') blocks.push('【任务目标】\n' + goal)
      const taskContext = text(task.context)
      if (taskContext !== '') blocks.push('【任务上下文】\n' + taskContext)
      const acceptance = text(task.acceptance)
      if (acceptance !== '') blocks.push('【验收标准】\n' + acceptance)
      return blocks.join('\n\n')
    }

    /**
     * Draft for a project-level main conversation: project context only, no
     * task goal/acceptance because this session is not attached to a task.
     */
    function buildProjectDraftPrompt(project) {
      const text = (value) => typeof value === 'string' ? value.trim() : ''
      const blocks = []
      const name = text(project?.name)
      if (name !== '') blocks.push('项目：' + name)
      const context = text(project?.context)
      if (context !== '') blocks.push('【项目背景】\n' + context)
      return blocks.join('\n\n')
    }

    /**
     * The official icon set has no square checkbox. Draw the three states in
     * the same 16px line style: grey empty box, blue empty box (subtle blue
     * fill), green filled box with a white check.
     */
    function TaskStatusIcon({ status = 'todo', size = 16 } = {}) {
      const boxProps = {
        x: 2.5, y: 2.5, width: 11, height: 11, rx: 2.5,
        stroke: 'currentColor', strokeWidth: 1.2,
        fill: status === 'todo' ? 'none' : 'currentColor',
      }
      if (status === 'doing') boxProps.fillOpacity = 0.1
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, focusable: false },
        h('rect', boxProps),
        status === 'done'
          ? h('path', {
            d: 'M5 8.1l2 2 4-4.2',
            fill: 'none',
            stroke: 'var(--dsw-alias-label-on-color,#fff)',
            strokeWidth: 1.5,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          })
          : null,
      )
    }
    function taskStatusOf(task) {
      return TASK_STATUS_ORDER.includes(task.status) ? task.status : 'todo'
    }
    const taskPicker = { sessionId: null, listeners: new Set() }

    function subscribeTaskPicker(listener) {
      taskPicker.listeners.add(listener)
      return () => { taskPicker.listeners.delete(listener) }
    }

    function notifyTaskPicker() {
      for (const listener of Array.from(taskPicker.listeners)) listener(taskPicker.sessionId)
    }

    function openTaskPicker(sessionId) {
      taskPicker.sessionId = sessionId
      notifyTaskPicker()
    }

    function closeTaskPicker() {
      taskPicker.sessionId = null
      notifyTaskPicker()
    }

    const zh = {
      'panel.title': '工作台',
      'page.heading': '工作台',
      'page.lead': '这里会汇聚你现在要处理的事。',
      'page.statusTitle': '入口已接通',
      'page.statusBody': '个人任务、运行态汇集与项目/工作区管理会在后续接入。',
    }

    const en = {
      'panel.title': 'Workbench',
      'page.heading': 'Workbench',
      'page.lead': 'The things you need to handle now will live here.',
      'page.statusTitle': 'Entry is wired',
      'page.statusBody': 'Personal tasks, runtime aggregation, and projects/workspaces will arrive here next.',
    }

    const CSS = `
.dad-root{box-sizing:border-box;height:100%;overflow:auto;padding:40px 32px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328)}
.dad-shell{max-width:720px;margin:0 auto}
.dad-heading{margin:0;font-size:26px;font-weight:600;line-height:1.3}
.dad-lead{margin:8px 0 0;font-size:14px;line-height:1.6;color:var(--dsw-alias-label-secondary,#57606a)}
.dad-status{margin-top:28px;padding:16px 18px;border:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.02))}
.dad-statusTitle{font-size:13px;font-weight:600}
.dad-statusBody{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#57606a)}
`

    const WORKBENCH_CSS = `
.dadw-root{box-sizing:border-box;height:100%;overflow:hidden;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:14px;line-height:1.5}
.dadw-shell{box-sizing:border-box;display:flex;flex-direction:column;max-width:1240px;height:100%;margin:0 auto;padding:24px 28px 0}
.dadw-header{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:6px}
.dadw-heading{margin:0;font-size:26px;font-weight:600;line-height:1.3}
.dadw-lead{margin:8px 0 0;color:var(--dsw-alias-label-secondary,#57606a)}
.dadw-stats{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}
.dadw-stat{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:999px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.02))}
.dadw-filterRow{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:8px 0 16px}
.dadw-filter{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:13px;cursor:pointer}
.dadw-filter:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dadw-filter[aria-pressed='true']{background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));border-color:var(--dsw-alias-border-l1,rgba(0,0,0,.1));color:var(--dsw-alias-label-primary,#1f2328);font-weight:600}
.dadw-filterCount{font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.dadw-card{display:flex;flex-direction:column;min-width:0;padding:16px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-base,#fff)}
.dadw-cardHead{display:flex;align-items:center;gap:10px}
.dadw-cardTitle{flex:1;min-width:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-size:17px;font-weight:600;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.dadw-cardTitle:hover{color:var(--dsw-alias-state-business-primary,#0969da)}
.dadw-progressText{flex:none;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f);font-variant-numeric:tabular-nums}
.dadw-progressBar{height:4px;margin:10px 0;border-radius:2px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.06));overflow:hidden}
.dadw-progressBar>span{display:block;height:100%;border-radius:2px;background:var(--dsw-alias-state-success-primary,#1a7f37)}
.dadw-cardContext{margin:0 0 10px;min-height:40px;font-size:12px;line-height:20px;color:var(--dsw-alias-label-secondary,#57606a);white-space:pre-wrap;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.dadw-cardContext.dadw-muted{color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-miniTasks{display:flex;flex-direction:column;gap:1px;margin:2px 0 10px}
.dadw-miniTask{display:flex;align-items:center;gap:6px;width:100%;padding:4px 5px;border:0;border-radius:5px;background:transparent;color:inherit;font:inherit;font-size:13px;text-align:left;cursor:pointer}
.dadw-miniTask:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dadw-miniSubtask{margin-left:14px}
.dadw-miniTaskTitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dadw-miniTaskIcon{flex:none;display:inline-flex}
.dadw-cardEmpty{padding:6px 0 10px;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-cardFoot{display:flex;justify-content:flex-end;margin-top:auto}
.dadw-link{display:inline-flex;align-items:center;gap:4px;padding:0;border:0;background:transparent;color:var(--dsw-alias-state-business-primary,#0969da);font:inherit;font-size:13px;cursor:pointer}
.dadw-link:hover{text-decoration:underline}
.dadw-breadcrumb{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:10px;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-breadcrumb .dadw-link{font-size:12px}
.dadw-detailHead{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:12px}
.dadw-kind{display:inline-block;margin-left:8px;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;font-weight:500;vertical-align:middle}
.dadw-panels{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;align-items:start}
@media (max-width:860px){.dadw-panels{grid-template-columns:1fr}}
.dadw-panel{min-width:0;padding:16px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-base,#fff)}
.dadw-panelTitle{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 8px;font-size:15px;font-weight:600}
.dadw-hint{margin:0 0 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#57606a)}
.dadw-textarea{box-sizing:border-box;width:100%;min-height:82px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.15));border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-size:13px;line-height:1.55;outline:none;resize:vertical}
.dadw-textarea:focus,.dadw-input:focus,.dadw-select:focus{border-color:var(--dsw-alias-state-business-primary,#0969da);outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dadw-textareaSmall{min-height:52px}
.dadw-field{display:flex;flex-direction:column;gap:5px;margin:12px 0}
.dadw-fieldLabel{font-size:13px;font-weight:600}
.dadw-formRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dadw-input{box-sizing:border-box;flex:1;min-width:160px;height:30px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.15));border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-size:13px;outline:none}
.dadw-select{height:30px;max-width:260px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.15));border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-size:13px;outline:none}
.dadw-button{flex:none;display:inline-flex;align-items:center;justify-content:center;height:30px;padding:0 11px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.15));border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer}
.dadw-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dadw-button:disabled{opacity:.45;cursor:default}
.dadw-primary{background:var(--dsw-alias-state-business-primary,#0969da);border-color:transparent;color:#fff}
.dadw-primary:hover:not(:disabled){background:var(--dsw-alias-state-business-primary,#0969da);opacity:.9}
.dadw-danger{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dadw-dangerSolid{background:var(--dsw-alias-state-error-primary,#cf222e);border-color:transparent;color:#fff}
.dadw-dangerZone{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin:18px 0 0}
.dadw-taskList{display:flex;flex-direction:column;gap:2px}
.dadw-taskRow{display:flex;align-items:center;gap:8px;width:100%;padding:6px 7px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;font-size:14px;line-height:20px;text-align:left;cursor:pointer}
.dadw-taskRow:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dadw-taskRowSub{padding-left:20px;font-size:13px}
.dadw-taskTitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dadw-statusIcon{flex:none;display:inline-flex}
.dadw-taskStatusText{flex:none;font-size:11px}
.dadw-taskArrow{flex:none;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-newTask{display:flex;gap:8px;margin:8px 0 12px}
.dadw-notice{display:inline-block;margin-left:4px;font-size:12px;color:var(--dsw-alias-state-success-primary,#1a7f37)}
.dadw-error{padding:8px 12px;margin-bottom:10px;border-radius:6px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.04));font-size:13px;color:var(--dsw-alias-state-error-primary,#cf222e)}
.dadw-empty{padding:24px 0;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-muted{color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-sessionRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px}
.dadw-sessionTitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dadw-modalBackdrop{position:fixed;inset:0;z-index:12000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.32)}
.dadw-modal{box-sizing:border-box;width:min(440px,100%);padding:18px;border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 16px 50px rgba(0,0,0,.25);font-size:14px;line-height:1.5}
.dadw-modalTitle{margin:0 0 8px;font-size:15px;font-weight:600}
.dadw-modalText{margin:0;color:var(--dsw-alias-label-secondary,#57606a)}
.dadw-modalActions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.dadw-topbar{display:flex;flex:none;justify-content:space-between;align-items:flex-start;gap:18px;padding-bottom:14px}
.dadw-topTitle{min-width:0}
.dadw-topbar .dadw-lead{margin:5px 0 0}
.dadw-topbar .dadw-stats{flex:none;justify-content:flex-end;margin:4px 0 0;max-width:55%}
.dadw-work{display:flex;flex:1;flex-direction:column;gap:0;min-height:0;padding-bottom:10px}
.dadw-topPane{display:flex;flex:0 0 36%;min-width:0;min-height:120px;overflow:hidden}
.dadw-topPane>.dadw-nav{flex:1;min-width:0;min-height:0}
.dadw-splitter{display:flex;flex:none;align-items:center;justify-content:center;height:14px;margin:0 -4px;border-radius:4px;outline:none;cursor:row-resize;touch-action:none;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-splitter::before{content:'';width:46px;height:3px;border-radius:999px;background:var(--dsw-alias-border-l2,rgba(0,0,0,.12));transition:width 120ms var(--ds-ease-in-out),background-color 120ms var(--ds-ease-in-out)}
.dadw-splitter:hover::before,.dadw-splitter:focus-visible::before,.dadw-resizing .dadw-splitter::before{width:72px;background:var(--dsw-alias-state-business-primary,#0969da)}
@media (hover:hover){.dadw-splitter:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04))}}
.dadw-resizing{cursor:row-resize}
.dadw-nav{display:flex;flex-direction:column;min-height:0;overflow:hidden;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.015))}
.dadw-navSearch{display:flex;align-items:center;gap:6px;height:30px;margin:10px 8px 4px;padding:0 7px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-tertiary,#8c959f);flex:none}
.dadw-navSearch:focus-within{border-color:var(--dsw-alias-state-business-primary,#0969da);outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dadw-navSearchInput{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;line-height:20px}
.dadw-navSearchInput::placeholder{color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-navClear{flex:none;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-tertiary,#8c959f);font:inherit;font-size:15px;line-height:1;cursor:pointer}
.dadw-navClear:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.dadw-navFilters{display:flex;flex-wrap:wrap;gap:1px;padding:2px 6px 7px;flex:none}
.dadw-navFilters .dadw-filter{height:25px;padding:0 7px;font-size:12px}
.dadw-navList{flex:1;min-height:0;overflow:auto;padding:4px 6px 10px}
.dadw-navProject{margin-top:2px}
.dadw-navProjectHead{display:flex;align-items:center;gap:2px}
.dadw-navProjectMain{flex:1;min-width:0;display:flex;align-items:center;gap:6px;min-height:30px;padding:0 6px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;font-weight:600;line-height:20px;text-align:left;cursor:pointer}
.dadw-navProjectMain:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dadw-navProjectSelected{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dadw-navProjectName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dadw-navProjectProgress{flex:none;font-size:11px;font-weight:400;color:var(--dsw-alias-label-tertiary,#8c959f);font-variant-numeric:tabular-nums}
.dadw-navAddBtn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer}
.dadw-navAddBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.dadw-navAddBtn:disabled{opacity:.45;cursor:default}
.dadw-navTasks{display:flex;flex-direction:column;gap:1px;margin:0 0 6px}
.dadw-navTask{display:flex;align-items:center;gap:6px;width:100%;padding:5px 6px 5px 22px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}
.dadw-navTask:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dadw-navTaskSub{padding-left:38px;font-size:12px}
.dadw-navTaskSelected{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05));font-weight:600}
.dadw-navTaskTitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dadw-navEmpty{padding:6px 22px 8px;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-navTaskAdder{display:flex;gap:6px;padding:4px 4px 6px 18px}
.dadw-navFoot{display:flex;gap:6px;flex:none;padding:8px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1))}
.dadw-navInput{height:28px;min-width:0;font-size:12px}
.dadw-editor{flex:1;min-width:0;min-height:180px;overflow:auto;padding:2px 3px 8px 0}
.dadw-eyebrow{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin-bottom:3px;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-eyebrow .dadw-link{font-size:12px}
.dadw-editorEmpty{display:flex;align-items:center;justify-content:center;min-height:240px;padding:24px;color:var(--dsw-alias-label-tertiary,#8c959f);text-align:center}
.dadw-shellLoading{justify-content:center;align-items:center;gap:8px;min-height:100%;padding-bottom:24px}
.dadw-loading{font-size:13px;color:var(--dsw-alias-label-tertiary,#8c959f)}
@media (max-width:1180px){.dadw-panels{grid-template-columns:1fr}}
@media (max-width:860px){.dadw-shell{padding:16px 16px 0}.dadw-topbar{flex-wrap:wrap}.dadw-topbar .dadw-stats{max-width:none;justify-content:flex-start}}

.dadw-projectHead{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;flex-wrap:wrap;margin-bottom:16px}
.dadw-projectTitleBlock{min-width:0}
.dadw-projectKind{display:inline-flex;align-items:center;height:18px;padding:0 7px;border:1px solid var(--dsw-alias-state-business-primary,#0969da);border-radius:999px;color:var(--dsw-alias-state-business-primary,#0969da);font-size:11px;line-height:16px;font-weight:500}
.dadw-projectProgressBlock{flex:0 1 320px;min-width:220px;padding:10px 14px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:10px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.02))}
.dadw-projectProgressTop{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.dadw-projectProgressLabel{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#57606a)}
.dadw-projectProgressPercent{font-size:18px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums}
.dadw-projectProgressBar{height:6px;margin:7px 0 5px}
.dadw-projectProgressDetail{font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-projectLayout{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:16px;align-items:start}
.dadw-projectSide{display:flex;flex-direction:column;gap:16px;min-width:0}
.dadw-projectPanelHead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.dadw-projectPanelMeta{flex:none;padding-top:2px;font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-projectContextInput{min-height:190px}
.dadw-projectContextFoot{justify-content:space-between;align-items:center;margin-top:10px}
.dadw-projectCharCount{font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f);font-variant-numeric:tabular-nums}
.dadw-projectValidation{font-size:12px;color:var(--dsw-alias-state-error-primary,#cf222e)}
.dadw-projectCounts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:10px}
.dadw-projectCount{display:flex;min-width:0;flex-direction:column;gap:2px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.02))}
.dadw-projectCountNumber{font-size:22px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums}
.dadw-projectCountLabel{font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadw-projectSummaryHint{margin:10px 0 0}
.dadw-projectDanger{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:20px;padding-top:14px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1))}
.dadw-projectDangerTitle{margin:0;font-size:13px;font-weight:600}
.dadw-projectDangerHint{margin:4px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#57606a)}
@media (max-width:1180px){.dadw-projectLayout{grid-template-columns:1fr}.dadw-projectProgressBlock{flex-basis:100%;max-width:none}}
`

    const PROJECTS_CSS = `
[data-dsh-ai-desk-projects]{display:block;margin:2px 0 4px;font-size:14px;line-height:20px;color:var(--dsw-alias-label-primary,#1f2328)}
[data-sidebar-collapsed] [data-dsh-ai-desk-projects]{display:none}
[data-dsh-ai-desk-projects] .dadp-head{display:flex;align-items:center;justify-content:flex-end;gap:4px;height:36px;min-height:36px;padding:0 4px 0 var(--dsh-sidebar-row-padding,12px);box-sizing:border-box;overflow:hidden;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:14px}
[data-dsh-ai-desk-projects] .dadp-headExpanded{gap:0;padding-right:4px}
[data-dsh-ai-desk-projects] .dadp-headTitle{position:relative;left:-1px;flex:none;max-width:45%;min-width:0;overflow:hidden;white-space:nowrap;line-height:20px;opacity:1;visibility:visible;transition:max-width 180ms var(--ds-ease-in-out),margin-right 180ms var(--ds-ease-in-out),opacity 120ms var(--ds-ease-in-out),transform 180ms var(--ds-ease-in-out),visibility 0s linear}
[data-dsh-ai-desk-projects] .dadp-headTitleHidden{max-width:0;margin-right:-4px;opacity:0;transform:translateX(-4px);visibility:hidden;transition-delay:0s,0s,0s,0s,180ms}
[data-dsh-ai-desk-projects] .dadp-searchSlot{flex:1;max-width:28px;min-width:0;display:flex;align-items:center;margin-left:auto;padding-left:0;box-sizing:border-box;transition:max-width 180ms var(--ds-ease-in-out),padding-left 180ms var(--ds-ease-in-out)}
[data-dsh-ai-desk-projects] .dadp-searchSlotExpanded{max-width:100%}
[data-dsh-ai-desk-projects] .dadp-headerActions{flex:none;display:flex;align-items:center;gap:4px;max-width:60px;opacity:1;overflow:hidden;visibility:visible;transition:max-width 180ms var(--ds-ease-in-out),opacity 120ms var(--ds-ease-in-out),transform 180ms var(--ds-ease-in-out),visibility 0s linear}
[data-dsh-ai-desk-projects] .dadp-headerActionsHidden{max-width:0;opacity:0;transform:translateX(4px);visibility:hidden;pointer-events:none;transition-delay:0s,0s,0s,180ms}
[data-dsh-ai-desk-projects] .dadp-search{flex:none;display:flex;align-items:center;gap:0;width:100%;height:28px;margin:0;padding:0;box-sizing:border-box;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;cursor:text;color:var(--dsw-alias-label-secondary,#57606a);overflow:hidden;transition:width 180ms var(--ds-ease-in-out),padding 180ms var(--ds-ease-in-out),border-color 180ms var(--ds-ease-in-out),background-color 180ms var(--ds-ease-in-out)}
[data-dsh-ai-desk-projects] .dadp-searchExpanded{width:100%;height:32px;margin-inline:0;padding:0 4px 0 0;border:.5px solid var(--dsw-alias-border-l4,rgba(0,0,0,.18));border-radius:var(--dsw-radius-md,8px);background:transparent;color:var(--dsw-alias-label-tertiary,#8c959f)}
[data-dsh-ai-desk-projects] .dadp-searchButton{flex:none;display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:none;border-radius:var(--dsw-radius-sm,4px);padding:0;background:transparent;cursor:pointer;color:inherit}
[data-dsh-ai-desk-projects] .dadp-searchExpanded .dadp-searchButton{height:32px}
[data-dsh-ai-desk-projects] .dadp-searchButton:focus-visible,[data-dsh-ai-desk-projects] .dadp-clearButton:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-2px}
@media (hover:hover){
[data-dsh-ai-desk-projects] .dadp-searchButton:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
[data-dsh-ai-desk-projects] .dadp-searchExpanded .dadp-searchButton:hover{background:transparent}
[data-dsh-ai-desk-projects] .dadp-clearButton:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
}
[data-dsh-ai-desk-projects] .dadp-searchInput{flex:1;width:0;min-width:0;margin:0;padding:0;border:none;outline:none;background:transparent;opacity:0;pointer-events:none;font-family:inherit;font-size:13px;line-height:18px;color:var(--dsw-alias-label-primary,#1f2328);transition:opacity 120ms var(--ds-ease-in-out)}
[data-dsh-ai-desk-projects] .dadp-searchExpanded .dadp-searchInput{margin-left:-2px;opacity:1;pointer-events:auto}
[data-dsh-ai-desk-projects] .dadp-searchInput::placeholder{color:var(--dsw-alias-label-tertiary,#8c959f);opacity:1}
[data-dsh-ai-desk-projects] .dadp-clearButton{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border:none;border-radius:var(--dsw-radius-sm,4px);padding:0;background:transparent;cursor:pointer;color:var(--dsw-alias-label-secondary,#57606a)}
[data-dsh-ai-desk-projects] .dadp-iconBtn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:16px;line-height:1;cursor:pointer}
[data-dsh-ai-desk-projects] .dadp-iconBtn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
[data-dsh-ai-desk-projects] .dadp-iconBtn:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
[data-dsh-ai-desk-projects] .dadp-row{display:flex;align-items:center;gap:var(--dsh-sidebar-label-gap,6px);min-height:32px;padding:0 6px 0 0;border-radius:var(--dsw-radius-md,6px);cursor:pointer;outline:none;-webkit-user-select:none;user-select:none}
[data-dsh-ai-desk-projects] .dadp-row.dadp-dragging{opacity:.45}
[data-dsh-ai-desk-projects] .dadp-taskRow.dadp-dropBefore,[data-dsh-ai-desk-projects] .dadp-taskRow.dadp-dropAfter,[data-dsh-ai-desk-projects] .dadp-subtaskRow.dadp-dropBefore,[data-dsh-ai-desk-projects] .dadp-subtaskRow.dadp-dropAfter{position:relative}
/* Same leading chevron + 2px rule as the official session row drop marker. */
[data-dsh-ai-desk-projects] .dadp-dropBefore::before,[data-dsh-ai-desk-projects] .dadp-dropAfter::after{content:'';position:absolute;z-index:1;left:calc(var(--dsh-sidebar-row-padding,12px) + 4px);right:4px;height:12px;pointer-events:none;background:linear-gradient(55deg,transparent calc(50% - 1px),var(--dsw-alias-state-business-primary,#0969da) calc(50% - 1px) calc(50% + 1px),transparent calc(50% + 1px)) 0 0 / 5px 7px no-repeat,linear-gradient(125deg,transparent calc(50% - 1px),var(--dsw-alias-state-business-primary,#0969da) calc(50% - 1px) calc(50% + 1px),transparent calc(50% + 1px)) 0 5px / 5px 7px no-repeat,linear-gradient(var(--dsw-alias-state-business-primary,#0969da) 0 0) 4px 5px / calc(100% - 4px) 2px no-repeat}
[data-dsh-ai-desk-projects] .dadp-dropBefore::before{top:-7px}
[data-dsh-ai-desk-projects] .dadp-dropAfter::after{bottom:-7px}
.dadp-dragPreview{margin:0;border-radius:var(--dsw-radius-md,6px);overflow:hidden;background:var(--dsw-specific-sidebar-fill,#fff)}
[data-dsh-ai-desk-projects] .dadp-row:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
[data-dsh-ai-desk-projects] .dadp-row.dadp-selected{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
[data-dsh-ai-desk-projects] .dadp-srOnly{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
[data-dsh-ai-desk-projects] .dadp-archivedTag{flex:none;padding:1px 5px;border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.04));color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px;line-height:16px}
[data-dsh-ai-desk-projects] .dadp-row.dadp-archivedRow{opacity:.55}
[data-dsh-ai-desk-projects] .dadp-archivedToggle{display:inline-flex;align-items:center;gap:5px;margin:8px 0 4px;padding:2px 6px 2px var(--dsh-sidebar-row-padding,12px);border:0;background:transparent;color:var(--dsw-alias-label-tertiary,#8c959f);font:inherit;font-size:12px;line-height:20px;cursor:pointer}
[data-dsh-ai-desk-projects] .dadp-archivedToggle:hover{color:var(--dsw-alias-label-primary,#1f2328)}
[data-dsh-ai-desk-projects] .dadp-archivedToggle:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
[data-dsh-ai-desk-projects] .dadp-unassigned{margin-top:6px}
[data-dsh-ai-desk-projects] .dadp-unassignedCount{font-variant-numeric:tabular-nums}
[data-dsh-ai-desk-projects] .dadp-unassignedRow{padding-left:calc(var(--dsh-sidebar-row-padding,12px) - 4px)}
[data-dsh-ai-desk-projects] .dadp-unassignedGlyph{flex:none;width:16px;height:20px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary,#8c959f)}
[data-dsh-ai-desk-projects] .dadp-unassignedGlyph svg{display:block}
[data-dsh-ai-desk-projects] .dadp-sessionWorkspace{font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary,#8c959f);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px}
[data-dsh-ai-desk-projects] .dadp-row:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
[data-dsh-ai-desk-projects] .dadp-projectRow{padding-left:calc(var(--dsh-sidebar-row-padding,12px) - 4px)}
[data-dsh-ai-desk-projects] .dadp-taskRow{padding-left:calc(var(--dsh-sidebar-row-padding,12px) + 12px)}
[data-dsh-ai-desk-projects] .dadp-projectMainRow{padding-left:calc(var(--dsh-sidebar-row-padding,12px) + 12px)}
[data-dsh-ai-desk-projects] .dadp-projectMainRow .dadp-lead{color:var(--dsw-alias-label-secondary,#57606a)}
[data-dsh-ai-desk-projects] .dadp-subtaskRow{padding-left:calc(var(--dsh-sidebar-row-padding,12px) + 30px)}
[data-dsh-ai-desk-projects] .dadp-lead{flex:none;width:16px;height:20px;display:inline-flex;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary,#8c959f)}
[data-dsh-ai-desk-projects] .dadp-leadBase{display:inline-flex;align-items:center;justify-content:center}
[data-dsh-ai-desk-projects] .dadp-leadArrow{display:none;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary,#8c959f)}
[data-dsh-ai-desk-projects] .dadp-leadButton{padding:0;border:0;background:transparent;cursor:pointer;font:inherit}
[data-dsh-ai-desk-projects] .dadp-arrowOpen{transform:rotate(90deg);transition:transform 150ms var(--ds-ease-in-out)}
@media (hover:hover){
  [data-dsh-ai-desk-projects] .dadp-projectRow:hover .dadp-leadBase,
  [data-dsh-ai-desk-projects] .dadp-taskRow.dadp-hasSubtasks:hover .dadp-leadBase{display:none}
  [data-dsh-ai-desk-projects] .dadp-projectRow:hover .dadp-leadArrow,
  [data-dsh-ai-desk-projects] .dadp-taskRow.dadp-hasSubtasks:hover .dadp-leadArrow{display:inline-flex}
  [data-dsh-ai-desk-projects] .dadp-row:hover .dadp-actions{display:inline-flex}
  [data-dsh-ai-desk-projects] .dadp-row:hover .dadp-resting{display:none}
}
html[data-input-modality='keyboard'] [data-dsh-ai-desk-projects] .dadp-row:focus-within .dadp-actions{display:inline-flex}
html[data-input-modality='keyboard'] [data-dsh-ai-desk-projects] .dadp-row:focus-within .dadp-resting{display:none}
@media (hover:none){
  [data-dsh-ai-desk-projects] .dadp-actions{display:inline-flex}
  [data-dsh-ai-desk-projects] .dadp-resting{display:none}
}
[data-dsh-ai-desk-projects] .dadp-name{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
[data-dsh-ai-desk-projects] .dadp-actions{display:none;flex:none;align-items:center;gap:2px}
[data-dsh-ai-desk-projects] .dadp-resting{flex:none;display:inline-flex;align-items:center}
[data-dsh-ai-desk-projects] .dadp-empty{padding:2px 12px 4px calc(var(--dsh-sidebar-row-padding,12px) + 26px);color:var(--dsw-alias-label-tertiary,#8c959f);font-size:12px}
[data-dsh-ai-desk-projects] .dadp-progress{flex:none;font-size:12px;line-height:16px;color:var(--dsw-alias-label-tertiary,#8c959f);font-variant-numeric:tabular-nums;white-space:nowrap}
[data-dsh-ai-desk-projects] .dadp-inputRow{padding:0 8px 4px calc(var(--dsh-sidebar-row-padding,12px) + 18px)}
[data-dsh-ai-desk-projects] .dadp-inputRowSubtask{padding-left:calc(var(--dsh-sidebar-row-padding,12px) + 30px)}
[data-dsh-ai-desk-projects] .dadp-input{box-sizing:border-box;width:100%;height:26px;padding:0 6px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.15));border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-size:13px;outline:none}
[data-dsh-ai-desk-projects] .dadp-input:focus{border-color:var(--dsw-alias-state-business-primary,#0969da)}
[data-dsh-ai-desk-projects] .dadp-picker{display:flex;align-items:center;gap:4px;padding:2px 8px 4px calc(var(--dsh-sidebar-row-padding,12px) + 30px)}
[data-dsh-ai-desk-projects] .dadp-select{flex:1;min-width:0;height:26px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.15));border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-size:13px}
[data-dsh-ai-desk-projects] .dadp-error{padding:2px var(--dsh-sidebar-row-padding,12px) 4px;color:var(--dsw-alias-state-error-primary,#cf222e);font-size:12px}
[data-dsh-ai-desk-projects] .dadp-loading{padding:2px var(--dsh-sidebar-row-padding,12px) 4px;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:12px}

[data-dsh-ai-desk-projects] .dadp-focusedProject{display:flex;align-items:center;gap:3px;min-width:0;min-height:32px;margin:2px 4px 4px;padding:0 4px 0 6px;border-radius:6px}
[data-dsh-ai-desk-projects] .dadp-focusedProjectIcon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:16px;height:20px;color:var(--dsw-alias-label-tertiary,#8c959f)}
[data-dsh-ai-desk-projects] .dadp-projectSelect{box-sizing:border-box;flex:1 1 auto;min-width:0;height:28px;margin:0;padding:0 0 0 2px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:14px;font-weight:600;line-height:20px;text-overflow:ellipsis;cursor:pointer}
[data-dsh-ai-desk-projects] .dadp-projectSelect:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
[data-dsh-ai-desk-projects] .dadp-mainConversationBtn{flex:none}
@media (hover:hover){
  [data-dsh-ai-desk-projects] .dadp-focusedProject:hover .dadp-actions{display:inline-flex}
  [data-dsh-ai-desk-projects] .dadp-focusedProject:hover .dadp-resting{display:none}
}
html[data-input-modality='keyboard'] [data-dsh-ai-desk-projects] .dadp-focusedProject:focus-within .dadp-actions{display:inline-flex}
html[data-input-modality='keyboard'] [data-dsh-ai-desk-projects] .dadp-focusedProject:focus-within .dadp-resting{display:none}
[data-dsh-ai-desk-projects] .dadp-currentTask{margin:2px 4px 5px;padding:4px 4px 4px var(--dsh-sidebar-row-padding,12px);border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.1));border-radius:8px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.02))}
[data-dsh-ai-desk-projects] .dadp-currentTaskLabel{padding-left:22px;font-size:10px;font-weight:600;line-height:14px;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary,#8c959f)}
[data-dsh-ai-desk-projects] .dadp-currentTaskButton{display:flex;align-items:center;gap:6px;width:100%;min-width:0;padding:2px 4px;border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer}
[data-dsh-ai-desk-projects] .dadp-currentTaskButton:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
[data-dsh-ai-desk-projects] .dadp-currentTag{flex:none;font-size:10px;font-weight:500;line-height:16px;color:var(--dsw-alias-state-business-primary,#0969da)}
[data-dsh-ai-desk-projects] .dadp-group{margin:1px 0}
[data-dsh-ai-desk-projects] .dadp-groupHead,[data-dsh-ai-desk-projects] .dadp-groupToggle{display:flex;align-items:center;gap:4px;width:100%;height:24px;margin:0;padding:0 6px 0 calc(var(--dsh-sidebar-row-padding,12px) + 8px);border:0;border-radius:5px;background:transparent;color:var(--dsw-alias-label-tertiary,#8c959f);font:inherit;font-size:11px;font-weight:600;line-height:16px;text-align:left}
[data-dsh-ai-desk-projects] .dadp-groupToggle{cursor:pointer}
[data-dsh-ai-desk-projects] .dadp-groupToggle:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#57606a)}
[data-dsh-ai-desk-projects] .dadp-groupArrow{flex:none;display:inline-flex;align-items:center;justify-content:center;width:12px;height:16px;transition:transform 150ms var(--ds-ease-in-out)}
[data-dsh-ai-desk-projects] .dadp-groupArrow.dadp-arrowOpen{transform:rotate(90deg)}
[data-dsh-ai-desk-projects] .dadp-groupDot{flex:none;width:6px;height:6px;margin:0 3px;border-radius:50%;background:var(--dsw-alias-state-business-primary,#0969da)}
[data-dsh-ai-desk-projects] .dadp-groupLabel{flex:1;min-width:0}
[data-dsh-ai-desk-projects] .dadp-groupCount{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 5px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));font-size:10px;font-weight:500;color:var(--dsw-alias-label-tertiary,#8c959f);font-variant-numeric:tabular-nums}
[data-dsh-ai-desk-projects] .dadp-groupRows{display:block}
[data-dsh-ai-desk-projects] .dadp-searchProjectTitle{padding:4px 6px 2px calc(var(--dsh-sidebar-row-padding,12px) + 2px);font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#57606a)}
`

    const TASK_MODAL_CSS = `
.dadp-modalBackdrop{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.32)}
.dadp-modal{display:flex;flex-direction:column;box-sizing:border-box;width:min(460px,100%);max-height:min(76vh,560px);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 16px 50px rgba(0,0,0,.25);font-size:14px;line-height:20px;overflow:hidden}
.dadp-modalHead{display:flex;align-items:center;gap:8px;padding:14px 14px 4px 18px}
.dadp-modalTitle{flex:1;font-size:15px;font-weight:600}
.dadp-modalClose{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:16px;line-height:1;cursor:pointer}
.dadp-modalClose:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.dadp-modalHint{padding:0 18px 8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary,#57606a)}
.dadp-modalEmpty{padding:18px;font-size:13px;color:var(--dsw-alias-label-secondary,#57606a)}
.dadp-modalBody{flex:1;min-height:0;overflow:auto;padding:0 8px 8px}
.dadp-modalGroup{padding-bottom:6px}
.dadp-modalProject{padding:8px 10px 4px;font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadp-modalTask{display:flex;align-items:center;gap:8px;width:100%;min-height:32px;padding:5px 10px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;text-align:left;font:inherit;font-size:14px;cursor:pointer}
.dadp-modalTask:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.dadp-modalTask:disabled{opacity:.55;cursor:default}
.dadp-modalTaskSub{padding-left:28px}
.dadp-modalTaskTitle{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dadp-modalTaskBadge{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dadp-modalFooter{display:flex;justify-content:flex-end;padding:8px 14px 14px}
.dadp-modalCancel{height:30px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer}
.dadp-modalCancel:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.dadp-menuLayer{position:fixed;inset:0;z-index:10002}
.dadp-rowMenu{position:absolute;display:flex;flex-direction:column;min-width:168px;padding:5px;box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.12));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 8px 28px rgba(0,0,0,.16);font-size:13px;line-height:20px;overflow-y:auto;overscroll-behavior:contain}
.dadp-menuItem{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border:0;border-radius:var(--dsw-radius-sm,5px);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.dadp-menuItem:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.dadp-menuItem:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.dadp-menuItem svg{flex:none}
.dadp-menuItem.dadp-menuItemDanger{color:var(--dsw-alias-state-error-primary,#cf222e)}
.dadp-menuSeparator{height:1px;margin:4px 2px;background:var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.dadp-modalForm{padding:4px 18px 12px}
.dadp-modalInput{box-sizing:border-box;width:100%;height:32px;padding:0 8px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.18));border-radius:var(--dsw-radius-sm,6px);background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-size:14px;outline:none}
.dadp-modalInput:focus{border-color:var(--dsw-alias-state-business-primary,#0969da)}
.dadp-modalText{padding:2px 18px 12px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary,#57606a);white-space:pre-wrap}
.dadp-modalButton{height:30px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.15));border-radius:var(--dsw-radius-sm,6px);background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer}
.dadp-modalButton:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.dadp-modalButton:disabled{opacity:.5;cursor:default}
.dadp-modalButtonPrimary{background:var(--dsw-alias-state-business-primary,#0969da);border-color:transparent;color:#fff}
.dadp-modalButtonPrimary:hover:not(:disabled){background:var(--dsw-alias-state-business-primary,#0969da);opacity:.9}
.dadp-modalButtonDanger{background:var(--dsw-alias-state-error-primary,#cf222e);border-color:transparent;color:#fff}
.dadp-modalButtonDanger:hover:not(:disabled){background:var(--dsw-alias-state-error-primary,#cf222e);opacity:.9}
.dadp-modalFooter{gap:8px}
[data-dsh-ai-desk-projects] .dadp-row.dadp-menuOpen .dadp-actions{display:inline-flex}
`


    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function normalizePath(value) {
      return String(value ?? '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    }

    async function requestJson(path, init) {
      const response = await fetch(API + path, init)
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (!response.ok || payload === null || payload.ok !== true) {
        throw new Error(payload !== null && typeof payload.error === 'string'
          ? payload.error
          : `请求失败（${response.status}）`)
      }
      return payload
    }

    function readIdSet(key) {
      try {
        const raw = window.localStorage.getItem(key)
        const parsed = raw === null ? [] : JSON.parse(raw)
        return new Set(Array.isArray(parsed) ? parsed : [])
      } catch {
        return new Set()
      }
    }

    function persistIdSet(key, set) {
      try {
        window.localStorage.setItem(key, JSON.stringify(Array.from(set)))
      } catch {
        // localStorage can be unavailable in hardened webviews; collapse state is optional.
      }
    }

    function readCollapsed(key) {
      try {
        return window.localStorage.getItem(key) !== '0'
      } catch {
        return true
      }
    }

    function persistCollapsed(key, collapsed) {
      try {
        window.localStorage.setItem(key, collapsed ? '1' : '0')
      } catch {
        // localStorage can be unavailable in hardened webviews; collapse state is optional.
      }
    }

    function readViewedProject() {
      try {
        const raw = window.localStorage.getItem(VIEWED_PROJECT_KEY)
        return typeof raw === 'string' && raw !== '' ? raw : null
      } catch {
        return null
      }
    }

    function persistViewedProject(projectId) {
      try {
        if (typeof projectId === 'string' && projectId !== '') window.localStorage.setItem(VIEWED_PROJECT_KEY, projectId)
        else window.localStorage.removeItem(VIEWED_PROJECT_KEY)
      } catch {
        // localStorage can be unavailable in hardened webviews; view preference is optional.
      }
    }

    /**
     * Sidebar workspace/session browser seat: the flex column inside the
     * sidebar that sits right before the official 工作区 section.
     */
    function sidebarSeat(doc) {
      const candidates = Array.from(doc.querySelectorAll('[data-pane="sidebar"], [class*="sidebarCol"]'))
      let fallback = null
      for (const column of candidates) {
        if (!column.isConnected) continue
        const logoRow = column.querySelector('[class*="logoRow"]')
        if (logoRow === null || !logoRow.isConnected) continue
        const root = logoRow.parentElement
        if (root === null || !root.contains(logoRow)) continue
        const region = column.querySelector('[class*="regionArea"]')
        if (region === null || !region.isConnected || !root.contains(region)) continue
        const seat = { root, region }
        const rect = column.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) return seat
        fallback ??= seat
      }
      return fallback
    }

    /** The official workspace browser root is the region child owning its header. */
    function workspaceBrowserRoot(region, ownContainer) {
      for (const child of Array.from(region.children)) {
        if (child === ownContainer) continue
        if (child.matches('[data-sidebar-workspace-header]') || child.querySelector('[data-sidebar-workspace-header]') !== null) {
          return child
        }
      }
      return null
    }

    /**
     * Session context-menu entry. Uses the official menu item component shape
     * and opens the task picker modal rendered by ProjectsSection.
     */
    function SessionMenuLinkItem(props) {
      const { MenuItemButton } = require('@deepseek-ai/dsh-client-ui-primitives')
      const [, setMenuOpen] = props.useMenuOpenState()
      return h(MenuItemButton, {
        icon: h(
          'svg',
          {
            width: 16,
            height: 16,
            viewBox: '0 0 16 16',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.2,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
            focusable: false,
          },
          h('path', { d: 'M2.6 3.4h10.8v6.6H8.3L5.7 12.2v-2.2H2.6z' }),
        ),
        onSelect: () => {
          setMenuOpen(false)
          openTaskPicker(String(props.sessionId))
        },
        children: '关联到任务…',
      })
    }

    function installSessionMenuLink(ctx) {
      ctx.slots.inject(SESSION_MENU_SLOT, () => ctx.slots.register(
        { name: SESSION_MENU_SLOT, id: 'dsh-ai-desk/task-link', order: 600 },
        SessionMenuLinkItem,
      ))
    }

    /** Row-level Enter/Space handling; action buttons keep their own keys. */
    function activateRowKey(event, action) {
      if (event.target !== event.currentTarget) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        action()
      }
    }

    /**
     * 项目区 — the DOM-injected sidebar section. Reads/writes the host state via
     * /api/dsh-ai-desk and reads session/workspace labels from the official
     * client snapshots. It never writes workspace state.
     */
    function ProjectsSection({ ctx }) {
      const [state, setState] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [editing, setEditing] = useState(null)
      const [draft, setDraft] = useState('')
      const [pickingTask, setPickingTask] = useState(null)
      const [collapsedTasks, setCollapsedTasks] = useState(() => readIdSet(COLLAPSED_TASKS_KEY))
      const [viewedProjectId, setViewedProjectId] = useState(() => readViewedProject())
      const [expandedTodoProjects, setExpandedTodoProjects] = useState(() => readIdSet(EXPANDED_TODO_KEY))
      const [expandedDoneProjects, setExpandedDoneProjects] = useState(() => readIdSet(EXPANDED_DONE_KEY))
      const [unassignedCollapsed, setUnassignedCollapsed] = useState(() => readCollapsed(COLLAPSED_UNASSIGNED_KEY))
      const [taskPickerSession, setTaskPickerSession] = useState(() => taskPicker.sessionId)
      const [rowMenu, setRowMenu] = useState(null)
      const [renameTarget, setRenameTarget] = useState(null)
      const [renameDraft, setRenameDraft] = useState('')
      const [deleteTarget, setDeleteTarget] = useState(null)
      const [moveTaskId, setMoveTaskId] = useState(null)
      const [showArchived, setShowArchived] = useState(false)
      const [selectedTaskId, setSelectedTaskId] = useState(null)
      const [creatingSession, setCreatingSession] = useState(false)
      const [projectSearch, setProjectSearch] = useState('')
      const [searchExpanded, setSearchExpanded] = useState(false)
      const searchRootRef = useRef(null)
      const searchInputRef = useRef(null)
      const rowMenuRef = useRef(null)
      const dragSourceIdRef = useRef(null)
      const dropTargetRef = useRef(null)
      const dragPreview = useRowDragPreview('dadp-dragPreview', DRAG_PREVIEW_PROPERTIES)
      const [draggingTaskId, setDraggingTaskId] = useState(null)
      const [dropTarget, setDropTarget] = useState(null)
      const [, rerender] = useReducer((count) => count + 1, 0)

      useEffect(() => {
        let alive = true
        requestJson('/state').then((payload) => {
          if (!alive) return
          setState(payload.state)
          setLoading(false)
        }, (reason) => {
          if (!alive) return
          setError(messageOf(reason))
          setLoading(false)
        })
        return () => { alive = false }
      }, [])

      useEffect(() => {
        const offSessions = ctx.sessions.list.subscribe(rerender)
        const offWorkspaces = ctx.workspaces.list.subscribe(rerender)
        const statuses = ctx.get('uiSession')?.sessionStatus
        const offStatuses = typeof statuses?.subscribe === 'function' ? statuses.subscribe(rerender) : () => {}
        return () => {
          offSessions()
          offWorkspaces()
          offStatuses()
        }
      }, [ctx])

      useEffect(() => subscribeTaskPicker(setTaskPickerSession), [])

      useEffect(() => {
        const onStateChanged = (event) => {
          const next = event.detail
          if (next !== null && typeof next === 'object'
            && Array.isArray(next.projects) && Array.isArray(next.tasks)) setState(next)
        }
        window.addEventListener(STATE_EVENT, onStateChanged)
        return () => window.removeEventListener(STATE_EVENT, onStateChanged)
      }, [])

      useLayoutEffect(() => {
        if (rowMenu === null || rowMenu.measured === true || rowMenu.anchor === undefined) return
        const menu = rowMenuRef.current
        if (menu === null) return
        const rect = menu.getBoundingClientRect()
        const width = rect.width
        const height = rect.height
        const margin = 8
        const gap = 4
        const viewportWidth = window.innerWidth
        const viewportHeight = window.innerHeight
        const anchorPoint = rowMenu.anchor
        const x = Math.max(margin, Math.min(anchorPoint.type === 'rect' ? anchorPoint.left : anchorPoint.x,
          viewportWidth - width - margin))
        const place = (anchorTop, anchorBottom) => {
          const below = anchorBottom + gap
          const above = anchorTop - height - gap
          if (below + height <= viewportHeight - margin) return { y: below, maxHeight: null }
          if (above >= margin) return { y: above, maxHeight: null }
          const spaceBelow = Math.max(0, viewportHeight - margin - below)
          const spaceAbove = Math.max(0, anchorTop - gap - margin)
          if (spaceBelow >= spaceAbove) return { y: below, maxHeight: spaceBelow }
          return { y: margin, maxHeight: spaceAbove }
        }
        const placed = anchorPoint.type === 'rect'
          ? place(anchorPoint.top, anchorPoint.bottom)
          : place(anchorPoint.y, anchorPoint.y)
        setRowMenu({ ...rowMenu, x, y: Math.max(margin, placed.y), maxHeight: placed.maxHeight, measured: true })
      }, [rowMenu])

      useEffect(() => {
        if (rowMenu === null && renameTarget === null && deleteTarget === null && moveTaskId === null) return undefined
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          setRowMenu(null)
          setRenameTarget(null)
          setDeleteTarget(null)
          setMoveTaskId(null)
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [rowMenu, renameTarget, deleteTarget, moveTaskId])

      useEffect(() => {
        if (searchExpanded) searchInputRef.current?.focus({ preventScroll: true })
      }, [searchExpanded])

      useEffect(() => {
        if (!searchExpanded) return undefined
        const onClick = (event) => {
          if (searchRootRef.current?.contains(event.target)) return
          searchInputRef.current?.blur()
          if (projectSearch.trim() !== '') return
          setSearchExpanded(false)
        }
        document.addEventListener('click', onClick)
        return () => document.removeEventListener('click', onClick)
      }, [searchExpanded, projectSearch])

      const projects = state === null ? [] : state.projects
      const tasks = state === null ? [] : state.tasks
      const sessionSnapshot = ctx.sessions.list.getSnapshot()
      const workspaceSnapshot = ctx.workspaces.list.getSnapshot()
      const sessions = sessionSnapshot.byId
      const workspaceTitles = new Map()
      for (const item of workspaceSnapshot.items) workspaceTitles.set(normalizePath(item.path), item.title)
      const workspaceItems = workspaceSnapshot.items.map((item) => ({
        workspaceId: typeof item.workspaceId === 'string' ? item.workspaceId : (typeof item.id === 'string' ? item.id : ''),
        title: item.title,
        path: item.path,
      })).filter((item) => item.workspaceId !== '')
      const archived = new Set(Array.isArray(workspaceSnapshot.archivedSessionIds) ? workspaceSnapshot.archivedSessionIds : [])
      const linkedSessionIds = new Set()
      for (const task of tasks) {
        if (typeof task.sessionId === 'string' && task.sessionId !== '') linkedSessionIds.add(task.sessionId)
      }
      for (const project of projects) {
        if (typeof project.mainSessionId === 'string' && project.mainSessionId !== '') linkedSessionIds.add(project.mainSessionId)
      }
      const subtasksByParent = new Map()
      for (const task of tasks) {
        if (task.parentTaskId === null) continue
        const list = subtasksByParent.get(task.parentTaskId) ?? []
        list.push(task)
        subtasksByParent.set(task.parentTaskId, list)
      }

      const titleOf = (sessionId) => sessions[sessionId]?.displayTitle ?? sessionId

      // Official sidebar rows highlight the session retained by the main view.
      // Mirror that lookup (and climb subagent/side lineages) so a task is
      // selected whenever its conversation is the one currently in view.
      let currentSession = Object.values(sessions).find((row) => (row?.retainedBy?.mainView ?? 0) > 0)
      const seenCurrent = new Set()
      while (currentSession !== undefined
        && (currentSession.origin === 'subagent' || currentSession.origin === 'side')
        && typeof currentSession.parentId === 'string'
        && !seenCurrent.has(currentSession.id)) {
        seenCurrent.add(currentSession.id)
        const parent = sessions[currentSession.parentId]
        if (parent === undefined) break
        currentSession = parent
      }
      const currentSessionId = currentSession?.id
      // A freshly created (still unbound) task has no session to highlight.
      // Keep it selected locally until the main-view session changes; once it
      // changes, the official session-driven selection takes over again.
      const highlightedTaskId = selectedTaskId !== null && tasks.some((task) => task.id === selectedTaskId)
        ? selectedTaskId
        : null
      const selectedSessionId = highlightedTaskId === null ? currentSessionId : undefined
      useEffect(() => { setSelectedTaskId(null) }, [currentSessionId])
      const currentSessionTask = currentSessionId === undefined
        ? undefined
        : tasks.find((task) => task.sessionId === currentSessionId)
      const focusedTask = highlightedTaskId !== null
        ? tasks.find((task) => task.id === highlightedTaskId)
        : currentSessionTask
      const focusedTaskId = focusedTask?.id ?? null
      const searchText = projectSearch.trim().toLowerCase()
      const searchActive = searchText !== ''
      const matchesSearch = (text) => text.toLowerCase().includes(searchText)
      const workspaceOf = (sessionId) => {
        const cwd = sessions[sessionId]?.cwd
        if (typeof cwd !== 'string' || cwd === '') return ''
        const title = workspaceTitles.get(normalizePath(cwd))
        if (typeof title === 'string' && title !== '') return title
        const parts = cwd.replace(/[\\/]+$/, '').split(/[\\/]/)
        return parts[parts.length - 1] ?? ''
      }

      const availableSessionIds = sessionSnapshot.ids
        .filter((id) => !linkedSessionIds.has(id) && !archived.has(id) && sessions[id]?.blank !== true)
        .sort((left, right) => (sessions[right]?.updatedAt ?? 0) - (sessions[left]?.updatedAt ?? 0))
        .slice(0, 50)
      // Runtime state stays separate from the user-owned task status: these
      // facts come from the official session-status service (or the list's
      // running fallback) and use the official StateDot in each row's leading slot.
      const sessionStatusService = ctx.get('uiSession')?.sessionStatus
      const sessionStatusMap = typeof sessionStatusService?.getSnapshot === 'function'
        ? sessionStatusService.getSnapshot()
        : null
      const pendingLabelOf = (kind) => kind === 'approval'
        ? '等待审批'
        : kind === 'question'
          ? '等待回答'
          : kind === 'plan-review'
            ? '等待确认'
            : '等待确认'
      const runtimeOf = (sessionId) => {
        if (sessionId === null) return null
        const status = sessionStatusMap?.get(sessionId)
        if (status?.pendingInteraction !== undefined && status?.pendingInteraction !== null) {
          return { kind: 'pending', state: 'warning', label: pendingLabelOf(status.pendingInteraction.kind) }
        }
        if (status?.running === true || sessions[sessionId]?.running === true) return { kind: 'running', state: 'ongoing', label: '运行中' }
        if (status?.completionFailed === true) return { kind: 'failed', state: 'error', label: '上次执行失败' }
        if (status?.completionUnread === true) return { kind: 'unread', state: 'done', label: '有新回复' }
        return null
      }

      const archivedTaskIds = new Set(tasks.filter((task) => task.archivedAt != null).map((task) => task.id))
      for (const task of tasks) {
        if (task.parentTaskId !== null && archivedTaskIds.has(task.parentTaskId)) archivedTaskIds.add(task.id)
      }
      const archivedProjectIds = new Set(projects.filter((project) => project.archivedAt != null).map((project) => project.id))
      const isTaskArchived = (task) => archivedTaskIds.has(task.id) || archivedProjectIds.has(task.projectId)
      const visibleUnassignedIds = availableSessionIds.filter((id) => !searchActive || matchesSearch(titleOf(id)))
      const archivedCount = projects.filter((project) => project.archivedAt != null).length
        + tasks.filter((task) => task.archivedAt != null).length

      const viewableProjects = projects.filter((project) => showArchived || project.archivedAt == null)
      const viewedProject = viewableProjects.find((project) => project.id === viewedProjectId)
        ?? viewableProjects[0]
        ?? null
      const childrenOfTask = (task) => (subtasksByParent.get(task.id) ?? [])
        .filter((child) => showArchived || !isTaskArchived(child))
      const taskNodeIsActive = (task) => {
        if (taskStatusOf(task) === 'doing') return true
        const runtime = task.sessionId === null ? null : runtimeOf(task.sessionId)
        return runtime?.kind === 'running' || runtime?.kind === 'pending'
      }
      // A root belongs to 进行中 when it, or any visible subtask, is a doing
      // task or has a live runtime. This is what keeps a still-todo task whose
      // session is running out of the collapsed 待办 bucket.
      const rootIsActive = (root) => taskNodeIsActive(root) || childrenOfTask(root).some(taskNodeIsActive)
      const groupOfRoot = (root) => rootIsActive(root) ? 'active' : taskStatusOf(root) === 'done' ? 'done' : 'todo'
      const focusedRoot = focusedTask === undefined
        ? undefined
        : focusedTask.parentTaskId === null
          ? focusedTask
          : (tasks.find((task) => task.id === focusedTask.parentTaskId) ?? focusedTask)
      const focusedRootProjectId = focusedRoot?.projectId ?? null
      const focusedGroup = focusedRoot === undefined ? null : groupOfRoot(focusedRoot)

      // Follow the current main-view task's project when the focused task
      // changes. A manual project switch leaves focusedTaskId unchanged, so
      // this effect intentionally does not re-run until another task is picked.
      useEffect(() => {
        if (focusedTask === undefined) return
        if (focusedTask.projectId === viewedProjectId) return
        setViewedProjectId(focusedTask.projectId)
        persistViewedProject(focusedTask.projectId)
      }, [focusedTaskId, focusedTask?.projectId])

      // Selecting/creating a task in 待办 or 已完成 must reveal its native group.
      useEffect(() => {
        if (focusedRootProjectId === null || focusedGroup === null) return
        if (focusedGroup === 'todo') {
          setExpandedTodoProjects((previous) => {
            if (previous.has(focusedRootProjectId)) return previous
            const next = new Set(previous)
            next.add(focusedRootProjectId)
            persistIdSet(EXPANDED_TODO_KEY, next)
            return next
          })
        } else if (focusedGroup === 'done') {
          setExpandedDoneProjects((previous) => {
            if (previous.has(focusedRootProjectId)) return previous
            const next = new Set(previous)
            next.add(focusedRootProjectId)
            persistIdSet(EXPANDED_DONE_KEY, next)
            return next
          })
        }
      }, [focusedTaskId, focusedGroup, focusedRootProjectId])

      // Repair a missing/hidden viewed project without overriding a valid
      // manual choice. Prefer the focused task's project, then the persisted
      // last choice, then the first visible project.
      useEffect(() => {
        if (viewableProjects.length === 0) {
          if (viewedProjectId !== null) {
            setViewedProjectId(null)
            persistViewedProject(null)
          }
          return
        }
        if (viewedProjectId !== null && viewableProjects.some((project) => project.id === viewedProjectId)) return
        const focusedProject = focusedTask !== undefined && viewableProjects.some((project) => project.id === focusedTask.projectId)
          ? focusedTask.projectId
          : null
        const stored = readViewedProject()
        const next = focusedProject
          ?? (stored !== null && viewableProjects.some((project) => project.id === stored)
            ? stored
            : viewableProjects[0].id)
        setViewedProjectId(next)
        persistViewedProject(next)
      }, [focusedTaskId, viewedProjectId, projects, showArchived])

      const selectViewedProject = (projectId) => {
        setViewedProjectId(projectId)
        persistViewedProject(projectId)
      }
      const toggleExpandedTodo = (projectId) => {
        setExpandedTodoProjects((previous) => {
          const next = new Set(previous)
          if (next.has(projectId)) next.delete(projectId)
          else next.add(projectId)
          persistIdSet(EXPANDED_TODO_KEY, next)
          return next
        })
      }
      const toggleExpandedDone = (projectId) => {
        setExpandedDoneProjects((previous) => {
          const next = new Set(previous)
          if (next.has(projectId)) next.delete(projectId)
          else next.add(projectId)
          persistIdSet(EXPANDED_DONE_KEY, next)
          return next
        })
      }

      const runAction = async (payload) => {
        if (busy) return false
        setBusy(true)
        setError('')
        try {
          const payloadResult = await requestJson('/action', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const knownTaskIds = new Set(tasks.map((task) => task.id))
          setState(payloadResult.state)
          window.dispatchEvent(new CustomEvent(STATE_EVENT, { detail: payloadResult.state }))
          if (payload.action === 'createTask' || payload.action === 'createSubtask') {
            const created = payloadResult.state.tasks.find((task) => !knownTaskIds.has(task.id))
            if (created !== undefined) {
              setSelectedTaskId(created.id)
              // Enter/按钮新建后直接进入该任务的新会话输入界面。createNewSession
              // creates a blank session; the menu treats blank as unbound until
              // the first message. This is a draft carrier, not a binding.
              void createNewSession(created)
            }
          }
          return true
        } catch (reason) {
          setError(messageOf(reason))
          return false
        } finally {
          setBusy(false)
        }
      }

      const toggleSubtasks = (taskId) => {
        setCollapsedTasks((previous) => {
          const next = new Set(previous)
          if (next.has(taskId)) next.delete(taskId)
          else next.add(taskId)
          persistIdSet(COLLAPSED_TASKS_KEY, next)
          return next
        })
      }

      const toggleUnassigned = () => {
        setUnassignedCollapsed((previous) => {
          const next = !previous
          persistCollapsed(COLLAPSED_UNASSIGNED_KEY, next)
          return next
        })
      }

      const cancelEdit = () => {
        setEditing(null)
        setDraft('')
      }

      const beginNewProject = () => {
        setProjectSearch('')
        setSearchExpanded(false)
        setEditing({ kind: 'project' })
        setDraft('')
      }

      const beginNewTask = (projectId) => {
        setProjectSearch('')
        setSearchExpanded(false)
        setEditing({ kind: 'task', projectId })
        setDraft('')
      }

      const beginNewSubtask = (task) => {
        setProjectSearch('')
        setSearchExpanded(false)
        setCollapsedTasks((previous) => {
          if (!previous.has(task.id)) return previous
          const next = new Set(previous)
          next.delete(task.id)
          persistIdSet(COLLAPSED_TASKS_KEY, next)
          return next
        })
        setEditing({ kind: 'subtask', parentTaskId: task.id, projectId: task.projectId })
        setDraft('')
      }

      const commitEdit = () => {
        if (editing === null) return
        const name = draft.trim()
        const current = editing
        cancelEdit()
        if (name === '') return
        if (current.kind === 'project') void runAction({ action: 'createProject', name })
        else if (current.kind === 'task') void runAction({ action: 'createTask', projectId: current.projectId, title: name })
        else void runAction({ action: 'createSubtask', parentTaskId: current.parentTaskId, title: name })
      }

      const openPicker = (taskId) => {
        setPickingTask((current) => current === taskId ? null : taskId)
      }

      const createNewSession = async (task) => {
        if (creatingSession) return
        const currentCwd = currentSessionId === undefined ? '' : sessions[currentSessionId]?.cwd
        const workspace = workspaceItems.find((item) => normalizePath(item.path) === normalizePath(currentCwd))
          ?? workspaceItems[0]
        if (workspace === undefined) {
          setError('没有可用工作区')
          return
        }
        setCreatingSession(true)
        setError('')
        try {
          const sessionId = await ctx.sessions.create({ workspaceId: workspace.workspaceId })
          ctx.uiWorkspace.openSession(sessionId)
          let draftError = ''
          try {
            // The official new-session composer draft API: fill the input and
            // stop there. Sending stays with the user pressing Enter.
            const binding = ctx.sessions.binding(sessionId)
            const conversation = ctx.get('conversation')
            const input = conversation?.input
            const project = projects.find((candidate) => candidate.id === task.projectId)
            const result = binding === undefined || input === undefined
              ? 'blocked'
              : input.requestDraftInitialization(binding, {
                prompt: buildTaskDraftPrompt(task, project),
                whenDraftExists: 'replace',
              })
            if (result === 'blocked') draftError = '新会话已打开，但任务描述未能填入输入框'
          } catch (reason) {
            draftError = '新会话已打开，但任务描述未能填入输入框：' + messageOf(reason)
          }
          const linked = await runAction({ action: 'linkSession', taskId: task.id, sessionId })
          if (!linked) setError('新会话已打开，但任务绑定失败')
          else if (draftError !== '') setError(draftError)
        } catch (reason) {
          setError(messageOf(reason))
        } finally {
          setCreatingSession(false)
        }
      }

      const createMainSession = async (project) => {
        if (creatingSession) return
        const currentCwd = currentSessionId === undefined ? '' : sessions[currentSessionId]?.cwd
        const workspace = workspaceItems.find((item) => normalizePath(item.path) === normalizePath(currentCwd))
          ?? workspaceItems[0]
        if (workspace === undefined) {
          setError('没有可用工作区')
          return
        }
        setCreatingSession(true)
        setError('')
        try {
          const sessionId = await ctx.sessions.create({ workspaceId: workspace.workspaceId })
          ctx.uiWorkspace.openSession(sessionId)
          let draftError = ''
          try {
            // A project main conversation gets only the project context; it is
            // not a task and must not inherit a task goal/acceptance.
            const binding = ctx.sessions.binding(sessionId)
            const conversation = ctx.get('conversation')
            const input = conversation?.input
            const result = binding === undefined || input === undefined
              ? 'blocked'
              : input.requestDraftInitialization(binding, {
                prompt: buildProjectDraftPrompt(project),
                whenDraftExists: 'replace',
              })
            if (result === 'blocked') draftError = '新会话已打开，但项目背景未能填入输入框'
          } catch (reason) {
            draftError = '新会话已打开，但项目背景未能填入输入框：' + messageOf(reason)
          }
          const linked = await runAction({ action: 'linkMainSession', projectId: project.id, sessionId })
          if (!linked) setError('新会话已打开，但项目会话绑定失败')
          else if (draftError !== '') setError(draftError)
        } catch (reason) {
          setError(messageOf(reason))
        } finally {
          setCreatingSession(false)
        }
      }

      const openMainSession = (project) => {
        setSelectedTaskId(null)
        const sessionId = typeof project.mainSessionId === 'string' && project.mainSessionId !== ''
          ? project.mainSessionId
          : null
        if (sessionId !== null) ctx.uiWorkspace.openSession(sessionId)
        else void createMainSession(project)
      }

      const openTaskSession = (task) => {
        // Row-click selection always yields the local post-create highlight;
        // session-follow selection takes over again (including re-clicking the
        // current session, where currentSessionId itself does not change).
        setSelectedTaskId(null)
        if (typeof task.sessionId === 'string' && task.sessionId !== '') {
          ctx.uiWorkspace.openSession(task.sessionId)
        } else {
          void createNewSession(task)
        }
      }


      useEffect(() => {
        const onOpenTask = (event) => {
          const taskId = event?.detail?.taskId
          if (typeof taskId !== 'string') return
          const task = tasks.find((candidate) => candidate.id === taskId)
          if (task !== undefined) openTaskSession(task)
        }
        window.addEventListener('dsh-ai-desk:open-task', onOpenTask)
        return () => window.removeEventListener('dsh-ai-desk:open-task', onOpenTask)
      }, [tasks])

      const openWorkbench = (target) => {
        setRowMenu(null)
        const layout = ctx.get('layout')
        if (layout === undefined || typeof layout.selectPanel !== 'function') {
          setError('工作台暂不可用')
          return
        }
        if (target !== undefined) pendingWorkbenchTarget = { kind: target.kind, id: target.id }
        try {
          layout.selectPanel(PANEL_ID)
        } catch (reason) {
          setError(messageOf(reason))
          return
        }
        if (target !== undefined) window.dispatchEvent(new CustomEvent(WORKBENCH_TARGET_EVENT, { detail: target }))
      }

      const updateDropTarget = (next) => {
        dropTargetRef.current = next
        setDropTarget(next)
      }

      const resetTaskDrag = () => {
        dragPreview.clear()
        dragSourceIdRef.current = null
        dropTargetRef.current = null
        setDraggingTaskId(null)
        setDropTarget(null)
      }

      const canReorderTasks = (source, target) => source !== undefined
        && source.id !== target.id
        && source.projectId === target.projectId
        && source.parentTaskId === target.parentTaskId

      const startTaskDrag = (event, task) => {
        const origin = event.target
        if (origin !== null && typeof origin.closest === 'function'
          && origin.closest('button, input, select, textarea, a') !== null) {
          event.preventDefault()
          return
        }
        dragSourceIdRef.current = task.id
        dropTargetRef.current = null
        setDraggingTaskId(task.id)
        setDropTarget(null)
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', task.id)
        dragPreview.start(event)
        // The official preview wrapper is outside our data-scoped stylesheet;
        // opt it in so the cloned row looks exactly like its sidebar source.
        const preview = document.querySelector('.dadp-dragPreview')
        if (preview !== null) preview.setAttribute('data-dsh-ai-desk-projects', '')
      }

      const dragPositionOver = (event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      }

      const dragOverTask = (event, task) => {
        const sourceId = dragSourceIdRef.current
        if (sourceId === null) return
        const source = tasks.find((candidate) => candidate.id === sourceId)
        if (!canReorderTasks(source, task)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        const position = dragPositionOver(event)
        const current = dropTargetRef.current
        if (current === null || current.taskId !== task.id || current.position !== position) {
          updateDropTarget({ taskId: task.id, position })
        }
      }

      const dropOnTask = (event, task) => {
        const sourceId = dragSourceIdRef.current
        if (sourceId === null) return
        const source = tasks.find((candidate) => candidate.id === sourceId)
        if (!canReorderTasks(source, task)) {
          resetTaskDrag()
          return
        }
        event.preventDefault()
        const position = dragPositionOver(event)
        resetTaskDrag()
        void runAction({ action: 'reorderTask', taskId: sourceId, targetTaskId: task.id, position })
      }

      // Matches the official session-row drag: releasing over the same valid
      // target commits; releasing outside without an intervening valid target
      // cancels. The document-level listeners keep the cursor a "move" cursor.
      const endTaskDrag = () => {
        const sourceId = dragSourceIdRef.current
        const target = dropTargetRef.current
        if (sourceId !== null && target !== null) {
          const source = tasks.find((candidate) => candidate.id === sourceId)
          const targetTask = tasks.find((candidate) => candidate.id === target.taskId)
          if (canReorderTasks(source, targetTask)) {
            void runAction({ action: 'reorderTask', taskId: sourceId, targetTaskId: targetTask.id, position: target.position })
          }
        }
        resetTaskDrag()
      }

      useEffect(() => {
        if (draggingTaskId === null) return undefined
        const acceptDrag = (event) => {
          event.preventDefault()
          if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'move'
        }
        const acceptDrop = (event) => { event.preventDefault() }
        document.addEventListener('dragover', acceptDrag)
        document.addEventListener('drop', acceptDrop)
        return () => {
          document.removeEventListener('dragover', acceptDrag)
          document.removeEventListener('drop', acceptDrop)
        }
      }, [draggingTaskId])

      const openRowMenu = (event, kind, id, title, point = null) => {
        event.stopPropagation()
        const margin = 8
        let anchor
        let x
        let y
        if (point === null) {
          const rect = event.currentTarget.getBoundingClientRect()
          anchor = { type: 'rect', top: rect.top, bottom: rect.bottom, left: rect.left }
          x = Math.max(margin, Math.min(rect.right - 180, window.innerWidth - 188))
          y = Math.max(margin, rect.bottom + 4)
        } else {
          anchor = { type: 'point', x: point.x, y: point.y }
          x = Math.max(margin, Math.min(point.x, window.innerWidth - 188))
          y = Math.max(margin, point.y + 4)
        }
        setRowMenu({ kind, id, title, x, y, anchor })
      }

      const openRowContextMenu = (event, kind, id, title) => {
        event.preventDefault()
        event.stopPropagation()
        const rect = event.currentTarget.getBoundingClientRect()
        const keyboard = event.clientX === 0 && event.clientY === 0
        const point = keyboard
          ? { x: rect.left + 24, y: rect.bottom }
          : { x: event.clientX, y: event.clientY }
        openRowMenu(event, kind, id, title, point)
      }

      const beginRename = (kind, id, title) => {
        setRowMenu(null)
        setRenameTarget({ kind, id, title })
        setRenameDraft(title)
      }

      const beginDelete = (kind, id, title) => {
        setRowMenu(null)
        setDeleteTarget({ kind, id, title })
      }

      const beginMoveTask = (task) => {
        setRowMenu(null)
        setMoveTaskId(task.id)
      }

      const submitRename = async () => {
        if (renameTarget === null || busy) return
        const title = renameDraft.trim()
        if (title === '' || title === renameTarget.title) return
        const target = renameTarget
        const ok = target.kind === 'project'
          ? await runAction({ action: 'renameProject', projectId: target.id, name: title })
          : await runAction({ action: 'renameTask', taskId: target.id, title })
        if (ok) setRenameTarget(null)
      }

      const submitDelete = async () => {
        if (deleteTarget === null || busy) return
        const target = deleteTarget
        const ok = target.kind === 'project'
          ? await runAction({ action: 'deleteProject', projectId: target.id })
          : await runAction({ action: 'deleteTask', taskId: target.id })
        if (ok) setDeleteTarget(null)
      }

      const submitMoveTask = async (projectId) => {
        if (moveTaskId === null || busy) return
        const taskId = moveTaskId
        const ok = await runAction({ action: 'moveTask', taskId, projectId })
        if (!ok) return
        setMoveTaskId(null)
      }

      const renderEditInput = (placeholder, extraClass = '') => h(
        'div',
        { className: 'dadp-inputRow' + (extraClass === '' ? '' : ' ' + extraClass) },
        h('input', {
          className: 'dadp-input',
          value: draft,
          autoFocus: true,
          disabled: busy,
          placeholder,
          'aria-label': placeholder,
          onChange: (event) => setDraft(event.target.value),
          onKeyDown: (event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              commitEdit()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              cancelEdit()
            }
          },
        }),
      )

      const renderPicker = (task) => {
        if (availableSessionIds.length === 0) {
          return h(
            'div',
            { className: 'dadp-picker' },
            h('span', { className: 'dadp-loading' }, '没有可关联的会话'),
            h('button', { type: 'button', className: 'dadp-iconBtn', title: '关闭', onClick: () => setPickingTask(null) }, '×'),
          )
        }
        return h(
          'div',
          { className: 'dadp-picker' },
          h(
            'select',
            {
              className: 'dadp-select',
              value: '',
              autoFocus: true,
              disabled: busy,
              'aria-label': '选择要关联的会话',
              onChange: (event) => {
                const sessionId = event.target.value
                if (sessionId === '') return
                setPickingTask(null)
                void runAction({ action: 'linkSession', taskId: task.id, sessionId })
              },
            },
            h('option', { value: '' }, '选择要关联的会话…'),
            availableSessionIds.map((id) => h('option', { key: id, value: id }, titleOf(id) + ' · ' + workspaceOf(id))),
          ),
          h('button', { type: 'button', className: 'dadp-iconBtn', title: '关闭', onClick: () => setPickingTask(null) }, '×'),
        )
      }

      const pickTaskForSession = (taskId) => {
        if (taskPickerSession === null) return
        const sessionId = taskPickerSession
        closeTaskPicker()
        const owner = tasks.find((task) => task.sessionId === sessionId)
        if (owner !== undefined && owner.id === taskId) return
        // moveSession also replaces a target task's old session and clears the source.
        void runAction({ action: 'moveSession', taskId, sessionId })
      }

      const renderTaskPickerModal = () => {
        if (taskPickerSession === null) return null
        const owner = tasks.find((task) => task.sessionId === taskPickerSession) ?? null
        const groups = []
        for (const project of projects) {
          const projectTasks = tasks.filter((task) => task.projectId === project.id)
          if (projectTasks.length > 0) groups.push({ project, tasks: projectTasks })
        }
        const content = h(
          'div',
          {
            className: 'dadp-modalBackdrop',
            'data-dsh-ai-desk-task-modal': '',
            onMouseDown: (event) => { if (event.target === event.currentTarget) closeTaskPicker() },
          },
          h('style', null, TASK_MODAL_CSS),
          h(
            'div',
            { className: 'dadp-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '关联到任务' },
            h(
              'div',
              { className: 'dadp-modalHead' },
              h('span', { className: 'dadp-modalTitle' }, '关联到任务'),
              h('button', {
                type: 'button',
                className: 'dadp-modalClose',
                title: '关闭',
                'aria-label': '关闭',
                onClick: closeTaskPicker,
              }, '×'),
            ),
            h('div', { className: 'dadp-modalHint' }, '会话：' + titleOf(taskPickerSession)),
            owner === null
              ? null
              : h('div', { className: 'dadp-modalHint' }, '当前已关联到「' + owner.title + '」；选择其他任务或子任务会改为关联到它。'),
            h('div', { className: 'dadp-modalHint' }, '一个任务/子任务只绑一个会话；目标已有会话时会被替换，原会话本身仍保留。'),
            groups.length === 0
              ? h('div', { className: 'dadp-modalEmpty' }, '还没有任务；请先在项目区新建项目和任务。')
              : h(
                'div',
                { className: 'dadp-modalBody' },
                groups.map(({ project, tasks: projectTasks }) => h(
                  'div',
                  { key: project.id, className: 'dadp-modalGroup' },
                  h('div', { className: 'dadp-modalProject' }, project.name),
                  projectTasks.flatMap((task) => {
                    if (task.parentTaskId !== null) return []
                    const children = (subtasksByParent.get(task.id) ?? []).map((subtask) => ({ task: subtask, isSubtask: true }))
                    return [{ task, isSubtask: false }, ...children]
                  }).map(({ task, isSubtask }) => h(
                    'button',
                    {
                      key: task.id,
                      type: 'button',
                      className: 'dadp-modalTask' + (isSubtask ? ' dadp-modalTaskSub' : ''),
                      disabled: busy,
                      onClick: () => pickTaskForSession(task.id),
                    },
                    h('span', { className: 'dadp-modalTaskTitle' }, task.title),
                    owner !== null && owner.id === task.id
                      ? h('span', { className: 'dadp-modalTaskBadge' }, '当前')
                      : null,
                  )),
                )),
              ),
            h(
              'div',
              { className: 'dadp-modalFooter' },
              h('button', { type: 'button', className: 'dadp-modalCancel', onClick: closeTaskPicker }, '取消'),
            ),
          ),
        )
        return toBody(content)
      }

      const toBody = (content) => {
        try {
          const ReactDOM = require('react-dom')
          if (ReactDOM !== null && typeof ReactDOM.createPortal === 'function') {
            return ReactDOM.createPortal(content, document.body)
          }
        } catch {
          // Portal is an enhancement; inline fallback still renders.
        }
        return content
      }

      const renderRowMenu = () => {
        if (rowMenu === null) return null
        const task = rowMenu.kind === 'task' ? tasks.find((candidate) => candidate.id === rowMenu.id) : null
        const project = rowMenu.kind === 'project' ? projects.find((candidate) => candidate.id === rowMenu.id) : null
        if (rowMenu.kind === 'task' && task === undefined) return null
        if (rowMenu.kind === 'project' && project === undefined) return null
        const items = []
        const separator = (key) => items.push(h('div', { key, className: 'dadp-menuSeparator', role: 'separator' }))

        if (rowMenu.kind === 'project') {
          items.push(h('button', {
            key: 'new-task', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => { setRowMenu(null); beginNewTask(project.id) },
          }, h(IconListPenOutlineRegular, { size: 14, 'aria-hidden': true }), '新建任务'))
          items.push(h('button', {
            key: 'main-conversation', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => { setRowMenu(null); openMainSession(project) },
          }, h(IconNewChatOutlineRegular, { size: 14, 'aria-hidden': true }),
          project.mainSessionId == null ? '开始项目会话' : '打开项目会话'))
          items.push(h('button', {
            key: 'rename', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => beginRename('project', project.id, project.name),
          }, h(IconEditOutlineRegular, { size: 14, 'aria-hidden': true }), '重命名项目…'))
          items.push(h('button', {
            key: 'edit-project', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => openWorkbench({ kind: 'project', id: project.id }),
          }, h(IconEditOutlineRegular, { size: 14, 'aria-hidden': true }), '编辑项目信息…'))
          separator('sep-project-manage')
          const archived = project.archivedAt != null
          items.push(h('button', {
            key: 'archive-project', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => {
              setRowMenu(null)
              void runAction({ action: archived ? 'restoreProject' : 'archiveProject', projectId: project.id })
            },
          }, h(archived ? IconUnarchiveOutlineRegular : IconArchiveOutlineRegular, { size: 14, 'aria-hidden': true }), archived ? '恢复项目' : '归档项目'))
          items.push(h('button', {
            key: 'delete', type: 'button', role: 'menuitem',
            className: 'dadp-menuItem dadp-menuItemDanger',
            onClick: () => beginDelete('project', project.id, project.name),
          }, h(IconTrashOutlineRegular, { size: 14, 'aria-hidden': true }), '删除项目…'))
        } else {
          const isSubtask = task.parentTaskId !== null
          const word = isSubtask ? '子任务' : '任务'
          // A blank session is only the carrier of the official new-session composer.
          // It is not a bound conversation until the first message makes it non-blank.
          const hasSession = typeof task.sessionId === 'string' && task.sessionId !== ''
            && sessions[task.sessionId]?.blank !== true
          const status = taskStatusOf(task)
          const nextStatus = status === 'todo' ? 'doing' : status === 'doing' ? 'done' : 'todo'
          const nextStatusMeta = TASK_STATUS_META[nextStatus]
          const statusActionLabel = status === 'done' ? '重新打开（待办）' : `标记为${nextStatusMeta.label}`

          items.push(h('button', {
            key: 'status-next', type: 'button', role: 'menuitem',
            className: 'dadp-menuItem', style: { color: nextStatusMeta.color },
            onClick: () => { setRowMenu(null); void runAction({ action: 'setTaskStatus', taskId: task.id, status: nextStatus }) },
          }, h(nextStatusMeta.icon, { status: nextStatus, size: 14, 'aria-hidden': true }), statusActionLabel))
          if (!isSubtask) {
            items.push(h('button', {
              key: 'new-subtask', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
              onClick: () => { setRowMenu(null); beginNewSubtask(task) },
            }, h(IconListPenOutlineRegular, { size: 14, 'aria-hidden': true }), '新建子任务'))
          }
          items.push(h('button', {
            key: 'rename', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => beginRename('task', task.id, task.title),
          }, h(IconEditOutlineRegular, { size: 14, 'aria-hidden': true }), `重命名${word}…`))
          items.push(h('button', {
            key: 'edit-task', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => openWorkbench({ kind: 'task', id: task.id }),
          }, h(IconEditOutlineRegular, { size: 14, 'aria-hidden': true }), '编辑任务信息…'))
          const pinned = task.pinnedAt != null
          items.push(h('button', {
            key: 'pin-task', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => {
              setRowMenu(null)
              void runAction({ action: pinned ? 'unpinTask' : 'pinTask', taskId: task.id })
            },
          }, h(IconGlobeOutlineRegular, { size: 14, 'aria-hidden': true }), pinned ? '从置顶区移除' : '添加到置顶区'))
          separator('sep-session')
          if (hasSession) {
            // Bound: only offer unlink here. After it becomes unbound, the same
            // menu shows the two ways to bind; replacing is deliberately a
            // two-step (unlink → new/choose existing) flow to keep this menu short.
            items.push(h('button', {
              key: 'unlink', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
              onClick: () => { setRowMenu(null); void runAction({ action: 'unlinkSession', taskId: task.id, sessionId: task.sessionId }) },
            }, h(IconCloseOutlineRegular, { size: 14, 'aria-hidden': true }), '解除会话关联'))
          } else {
            // Clicking the task row already opens a new-session composer for an
            // unbound task and binds it on first send; no duplicate menu action.
            items.push(h('button', {
              key: 'choose-session', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
              onClick: () => { setRowMenu(null); openPicker(task.id) },
            }, h(IconLinkOutlineRegular, { size: 14, 'aria-hidden': true }), '绑定已有会话'))
          }
          if (!isSubtask) {
            items.push(h('button', {
              key: 'move', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
              onClick: () => beginMoveTask(task),
            }, h(IconFolderOpenRegular, { size: 14, 'aria-hidden': true }), '移动到项目…'))
          }
          separator('sep-task-manage')
          const archived = task.archivedAt != null
          items.push(h('button', {
            key: 'archive-task', type: 'button', role: 'menuitem', className: 'dadp-menuItem',
            onClick: () => {
              setRowMenu(null)
              void runAction({ action: archived ? 'restoreTask' : 'archiveTask', taskId: task.id })
            },
          }, h(archived ? IconUnarchiveOutlineRegular : IconArchiveOutlineRegular, { size: 14, 'aria-hidden': true }), archived ? `恢复${word}` : `归档${word}`))
          items.push(h('button', {
            key: 'delete', type: 'button', role: 'menuitem',
            className: 'dadp-menuItem dadp-menuItemDanger',
            onClick: () => beginDelete('task', task.id, task.title),
          }, h(IconTrashOutlineRegular, { size: 14, 'aria-hidden': true }), `删除${word}…`))
        }
        return toBody(h(
          'div',
          {
            className: 'dadp-menuLayer',
            'data-dsh-ai-desk-row-menu': '',
            onMouseDown: (event) => { if (event.target === event.currentTarget) setRowMenu(null) },
          },
          h('style', null, TASK_MODAL_CSS),
          h('div', {
            ref: rowMenuRef,
            className: 'dadp-rowMenu',
            role: 'menu',
            'aria-label': rowMenu.kind === 'project' ? '项目菜单' : (task.parentTaskId === null ? '任务菜单' : '子任务菜单'),
            style: {
              left: rowMenu.x + 'px',
              top: rowMenu.y + 'px',
              maxHeight: typeof rowMenu.maxHeight === 'number' ? Math.max(0, rowMenu.maxHeight) + 'px' : undefined,
            },
          }, items),
        ))
      }

      const renderRenameModal = () => {
        if (renameTarget === null) return null
        const isProject = renameTarget.kind === 'project'
        const renameTask = isProject ? null : tasks.find((task) => task.id === renameTarget.id)
        const word = isProject ? '项目' : (renameTask !== undefined && renameTask.parentTaskId !== null ? '子任务' : '任务')
        const blocked = busy || renameDraft.trim() === '' || renameDraft.trim() === renameTarget.title
        const close = () => { if (!busy) setRenameTarget(null) }
        return toBody(h(
          'div',
          {
            className: 'dadp-modalBackdrop',
            onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
          },
          h('style', null, TASK_MODAL_CSS),
          h(
            'div',
            { className: 'dadp-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '重命名' + word },
            h(
              'div',
              { className: 'dadp-modalHead' },
              h('span', { className: 'dadp-modalTitle' }, '重命名' + word),
              h('button', { type: 'button', className: 'dadp-modalClose', title: '关闭', 'aria-label': '关闭', disabled: busy, onClick: close }, '×'),
            ),
            h(
              'div',
              { className: 'dadp-modalForm' },
              h('input', {
                className: 'dadp-modalInput',
                value: renameDraft,
                autoFocus: true,
                disabled: busy,
                'aria-label': word + '名称',
                onFocus: (event) => { event.target.select() },
                onChange: (event) => setRenameDraft(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    void submitRename()
                  } else if (event.key === 'Escape') {
                    event.stopPropagation()
                    close()
                  }
                },
              }),
            ),
            h(
              'div',
              { className: 'dadp-modalFooter' },
              h('button', { type: 'button', className: 'dadp-modalCancel', disabled: busy, onClick: close }, '取消'),
              h('button', {
                type: 'button',
                className: 'dadp-modalButton dadp-modalButtonPrimary',
                disabled: blocked,
                onClick: () => { void submitRename() },
              }, '重命名'),
            ),
          ),
        ))
      }

      const renderDeleteModal = () => {
        if (deleteTarget === null) return null
        const isProject = deleteTarget.kind === 'project'
        const deleteTaskNode = isProject ? null : tasks.find((task) => task.id === deleteTarget.id)
        const isSubtask = deleteTaskNode !== undefined && deleteTaskNode.parentTaskId !== null
        const word = isProject ? '项目' : (isSubtask ? '子任务' : '任务')
        const childCount = isProject || isSubtask
          ? 0
          : tasks.filter((task) => task.parentTaskId === deleteTarget.id).length
        const message = isProject
          ? `删除项目「${deleteTarget.title}」？\n项目下的所有任务和子任务会一起删除；会话和工作区不会被删除。`
          : isSubtask
            ? `删除子任务「${deleteTarget.title}」？\n这个子任务与它的会话关联会解除；会话本身不会被删除。`
            : childCount > 0
              ? `删除任务「${deleteTarget.title}」？\n它的 ${childCount} 个子任务会一起删除；相关会话本身不会被删除。`
              : `删除任务「${deleteTarget.title}」？\n任务与它的会话关联会解除；会话本身不会被删除。`
        const close = () => { if (!busy) setDeleteTarget(null) }
        return toBody(h(
          'div',
          {
            className: 'dadp-modalBackdrop',
            onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
          },
          h('style', null, TASK_MODAL_CSS),
          h(
            'div',
            { className: 'dadp-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '删除' + word },
            h(
              'div',
              { className: 'dadp-modalHead' },
              h('span', { className: 'dadp-modalTitle' }, '删除' + word),
              h('button', { type: 'button', className: 'dadp-modalClose', title: '关闭', 'aria-label': '关闭', disabled: busy, onClick: close }, '×'),
            ),
            h('div', { className: 'dadp-modalText' }, message),
            h(
              'div',
              { className: 'dadp-modalFooter' },
              h('button', { type: 'button', className: 'dadp-modalCancel', disabled: busy, onClick: close }, '取消'),
              h('button', {
                type: 'button',
                className: 'dadp-modalButton dadp-modalButtonDanger',
                disabled: busy,
                onClick: () => { void submitDelete() },
              }, '删除'),
            ),
          ),
        ))
      }

      const renderMoveTaskModal = () => {
        if (moveTaskId === null) return null
        const task = tasks.find((candidate) => candidate.id === moveTaskId)
        if (task === undefined) return null
        const others = projects.filter((project) => project.id !== task.projectId)
        const close = () => { if (!busy) setMoveTaskId(null) }
        return toBody(h(
          'div',
          {
            className: 'dadp-modalBackdrop',
            onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
          },
          h('style', null, TASK_MODAL_CSS),
          h(
            'div',
            { className: 'dadp-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '移动到项目' },
            h(
              'div',
              { className: 'dadp-modalHead' },
              h('span', { className: 'dadp-modalTitle' }, '移动到项目'),
              h('button', { type: 'button', className: 'dadp-modalClose', title: '关闭', 'aria-label': '关闭', disabled: busy, onClick: close }, '×'),
            ),
            h('div', { className: 'dadp-modalHint' }, '任务：' + task.title),
            others.length === 0
              ? h('div', { className: 'dadp-modalEmpty' }, '没有其他项目，请先新建项目。')
              : h(
                'div',
                { className: 'dadp-modalBody' },
                others.map((project) => h(
                  'button',
                  {
                    key: project.id,
                    type: 'button',
                    className: 'dadp-modalTask',
                    disabled: busy,
                    onClick: () => { void submitMoveTask(project.id) },
                  },
                  h('span', { className: 'dadp-modalTaskTitle' }, project.name),
                )),
              ),
            h(
              'div',
              { className: 'dadp-modalFooter' },
              h('button', { type: 'button', className: 'dadp-modalCancel', disabled: busy, onClick: close }, '取消'),
            ),
          ),
        ))
      }

      // The official workspace session list lets a live status take over the
      // leading slot; project rows reuse the same StateDot states. The task
      // status square / conversation glyph returns only when no runtime state exists.
      const renderTaskLeadGlyph = (status, statusMeta, runtime) => {
        if (runtime !== null) return h(StateDot, { state: runtime.state })
        return h(statusMeta.icon, { status, 'aria-hidden': true })
      }

      const renderMainConversation = (project) => {
        const mainSessionId = typeof project.mainSessionId === 'string' && project.mainSessionId !== ''
          ? project.mainSessionId
          : null
        const runtime = mainSessionId === null ? null : runtimeOf(mainSessionId)
        const label = mainSessionId === null
          ? `开始项目「${project.name}」的项目会话`
          : `打开项目「${project.name}」的项目会话${runtime === null ? '' : '（' + runtime.label + '）'}`
        return h(
          'button',
          {
            type: 'button',
            className: 'dadp-iconBtn dadp-mainConversationBtn' + (runtime === null ? '' : ' dadp-mainConversationActive'),
            title: label,
            'aria-label': label,
            disabled: busy,
            onClick: () => openMainSession(project),
          },
          // This is the only 项目会话 entry in the focus view (there is no row
          // text), so keep the chat icon visible while idle; runtime still takes
          // the slot with the official StateDot.
          runtime === null ? h(IconNewChatOutlineRegular, { size: 16 }) : h(StateDot, { state: runtime.state }),
        )
      }

      const renderSubtask = (task) => {
        const sessionId = typeof task.sessionId === 'string' && task.sessionId !== '' ? task.sessionId : null
        const sessionTitle = sessionId === null ? '' : titleOf(sessionId)
        const open = () => openTaskSession(task)
        const menuOpen = rowMenu !== null && rowMenu.kind === 'task' && rowMenu.id === task.id
        const status = taskStatusOf(task)
        const statusMeta = TASK_STATUS_META[status]
        const runtime = sessionId === null ? null : runtimeOf(sessionId)
        const selected = highlightedTaskId !== null
          ? task.id === highlightedTaskId
          : sessionId !== null && sessionId === selectedSessionId
        const dropClass = dropTarget !== null && dropTarget.taskId === task.id
          ? (dropTarget.position === 'before' ? ' dadp-dropBefore' : ' dadp-dropAfter')
          : ''
        return h(
          'div',
          { key: task.id, className: 'dadp-subtask' },
          h(
            'div',
            {
              className: 'dadp-row dadp-subtaskRow' + (selected ? ' dadp-selected' : '') + (menuOpen ? ' dadp-menuOpen' : '')
                + (draggingTaskId === task.id ? ' dadp-dragging' : '') + dropClass + (isTaskArchived(task) ? ' dadp-archivedRow' : ''),
              role: 'treeitem',
              tabIndex: 0,
              'aria-selected': selected,
              'data-task-status': status,
              draggable: true,
              onClick: open,
              onContextMenu: (event) => openRowContextMenu(event, 'task', task.id, task.title),
              onKeyDown: (event) => activateRowKey(event, open),
              onDragStart: (event) => startTaskDrag(event, task),
              onDragOver: (event) => dragOverTask(event, task),
              onDrop: (event) => dropOnTask(event, task),
              onDragEnd: endTaskDrag,
            },
            h(
              'span',
              {
                className: 'dadp-lead',
                style: runtime === null ? { color: statusMeta.color } : undefined,
                title: runtime === null ? undefined : `会话${runtime.label} · 任务状态：${statusMeta.label}`,
              },
              h('span', { className: 'dadp-leadBase' }, renderTaskLeadGlyph(status, statusMeta, runtime)),
            ),
            h('span', { className: 'dadp-name', title: sessionId === null ? task.title : `${task.title} · 会话：${sessionTitle}` }, task.title),
            runtime === null ? null : h('span', { className: 'dadp-srOnly' }, `会话${runtime.label}（任务状态：${statusMeta.label}）`),
            isTaskArchived(task) ? h('span', { className: 'dadp-archivedTag' }, '已归档') : null,
            h(
              'span',
              { className: 'dadp-actions', onClick: (event) => event.stopPropagation() },
              h('button', {
                type: 'button',
                className: 'dadp-iconBtn',
                title: '子任务菜单',
                'aria-label': `子任务「${task.title}」菜单`,
                'aria-haspopup': 'menu',
                'aria-expanded': menuOpen,
                disabled: busy,
                onClick: (event) => openRowMenu(event, 'task', task.id, task.title),
              }, h(IconEllipsisOutlineRegular, { size: 14 })),
            ),
          ),
          pickingTask === task.id ? renderPicker(task) : null,
        )
      }

      const renderTask = (task, forceOpen = false, allowedSubtaskIds = null) => {
        const subtasks = (subtasksByParent.get(task.id) ?? [])
          .filter((subtask) => (allowedSubtaskIds === null || allowedSubtaskIds.has(subtask.id))
            && (showArchived || !isTaskArchived(subtask)))
        const hasSubtasks = subtasks.length > 0
        const isOpen = forceOpen || !collapsedTasks.has(task.id)
        const sessionId = typeof task.sessionId === 'string' && task.sessionId !== '' ? task.sessionId : null
        const sessionTitle = sessionId === null ? '' : titleOf(sessionId)
        const open = () => openTaskSession(task)
        const menuOpen = rowMenu !== null && rowMenu.kind === 'task' && rowMenu.id === task.id
        const addingSubtask = editing !== null && editing.kind === 'subtask' && editing.parentTaskId === task.id
        const status = taskStatusOf(task)
        const statusMeta = TASK_STATUS_META[status]
        const runtime = sessionId === null ? null : runtimeOf(sessionId)
        const selected = highlightedTaskId !== null
          ? task.id === highlightedTaskId
          : sessionId !== null && sessionId === selectedSessionId
        const dropClass = dropTarget !== null && dropTarget.taskId === task.id
          ? (dropTarget.position === 'before' ? ' dadp-dropBefore' : ' dadp-dropAfter')
          : ''
        return h(
          'div',
          { key: task.id, className: 'dadp-task' },
          h(
            'div',
            {
              className: 'dadp-row dadp-taskRow' + (hasSubtasks ? ' dadp-hasSubtasks' : '') + (selected ? ' dadp-selected' : '') + (menuOpen ? ' dadp-menuOpen' : '')
                + (draggingTaskId === task.id ? ' dadp-dragging' : '') + dropClass + (isTaskArchived(task) ? ' dadp-archivedRow' : ''),
              role: 'treeitem',
              tabIndex: 0,
              'aria-selected': selected,
              'aria-expanded': hasSubtasks ? isOpen : undefined,
              'data-task-status': status,
              draggable: true,
              onClick: open,
              onContextMenu: (event) => openRowContextMenu(event, 'task', task.id, task.title),
              onKeyDown: (event) => activateRowKey(event, open),
              onDragStart: (event) => startTaskDrag(event, task),
              onDragOver: (event) => dragOverTask(event, task),
              onDrop: (event) => dropOnTask(event, task),
              onDragEnd: endTaskDrag,
            },
            hasSubtasks
              ? h(
                'button',
                {
                  type: 'button',
                  className: 'dadp-lead dadp-leadButton',
                  style: runtime === null ? { color: statusMeta.color } : undefined,
                  title: runtime === null ? undefined : `会话${runtime.label} · 任务状态：${statusMeta.label}`,
                  'aria-label': (isOpen ? '收起' : '展开') + `「${task.title}」的子任务`,
                  'aria-expanded': isOpen,
                  onClick: (event) => { event.stopPropagation(); toggleSubtasks(task.id) },
                },
                h('span', { className: 'dadp-leadBase' }, renderTaskLeadGlyph(status, statusMeta, runtime)),
                h('span', { className: 'dadp-leadArrow' }, h(IconTriangleRightFillRegular, {
                  className: isOpen ? 'dadp-arrowOpen' : undefined,
                  'aria-hidden': true,
                })),
              )
              : h(
                'span',
                {
                  className: 'dadp-lead',
                  style: runtime === null ? { color: statusMeta.color } : undefined,
                  title: runtime === null ? undefined : `会话${runtime.label} · 任务状态：${statusMeta.label}`,
                },
                h('span', { className: 'dadp-leadBase' }, renderTaskLeadGlyph(status, statusMeta, runtime)),
              ),
            h('span', { className: 'dadp-name', title: sessionId === null ? task.title : `${task.title} · 会话：${sessionTitle}` }, task.title),
            runtime === null ? null : h('span', { className: 'dadp-srOnly' }, `会话${runtime.label}（任务状态：${statusMeta.label}）`),
            isTaskArchived(task) ? h('span', { className: 'dadp-archivedTag' }, '已归档') : null,
            h(
              'span',
              { className: 'dadp-actions', onClick: (event) => event.stopPropagation() },
              h('button', {
                type: 'button',
                className: 'dadp-iconBtn',
                title: '任务菜单',
                'aria-label': `任务「${task.title}」菜单`,
                'aria-haspopup': 'menu',
                'aria-expanded': menuOpen,
                disabled: busy,
                onClick: (event) => openRowMenu(event, 'task', task.id, task.title),
              }, h(IconEllipsisOutlineRegular, { size: 14 })),
              h('button', {
                type: 'button',
                className: 'dadp-iconBtn',
                title: '新建子任务',
                'aria-label': `为任务「${task.title}」新建子任务`,
                disabled: busy,
                onClick: () => beginNewSubtask(task),
              }, h(IconListPenOutlineRegular, { size: 14 })),
            ),
          ),
          pickingTask === task.id ? renderPicker(task) : null,
          isOpen && (subtasks.length > 0 || addingSubtask)
            ? h(
              'div',
              { className: 'dadp-taskChildren' },
              subtasks.map((subtask) => renderSubtask(subtask)),
              addingSubtask
                ? h('div', { key: 'new-subtask' }, renderEditInput('子任务名称，回车确认', 'dadp-inputRowSubtask'))
                : null,
            )
            : null,
        )
      }

      const renderProjectSwitcher = (project) => {
        const projectTaskNodes = tasks.filter((task) => task.projectId === project.id && !archivedTaskIds.has(task.id))
        const doneTaskCount = projectTaskNodes.filter((task) => taskStatusOf(task) === 'done').length
        const totalTaskCount = projectTaskNodes.length
        return h(
          'div',
          {
            className: 'dadp-focusedProject',
            onContextMenu: (event) => openRowContextMenu(event, 'project', project.id, project.name),
          },
          h('span', { className: 'dadp-focusedProjectIcon', 'aria-hidden': true }, h(IconLayersOutlineRegular, { size: 16 })),
          h(
            'select',
            {
              className: 'dadp-projectSelect',
              value: project.id,
              title: '切换项目区显示的项目（不切换当前会话）',
              'aria-label': '切换项目区显示的项目（不切换当前会话）',
              onChange: (event) => selectViewedProject(event.target.value),
            },
            viewableProjects.map((candidate) => h('option', { key: candidate.id, value: candidate.id }, candidate.archivedAt == null ? candidate.name : candidate.name + '（已归档）')),
          ),
          h(
            'span',
            { className: 'dadp-resting' },
            h('span', {
              className: 'dadp-progress',
              title: `已完成 ${doneTaskCount} 个 / 共 ${totalTaskCount} 个任务（含子任务）`,
              'aria-label': `已完成 ${doneTaskCount} 个，共 ${totalTaskCount} 个任务`,
            }, `${doneTaskCount}/${totalTaskCount}`),
          ),
          renderMainConversation(project),
          h(
            'span',
            { className: 'dadp-actions', onClick: (event) => event.stopPropagation() },
            h('button', {
              type: 'button',
              className: 'dadp-iconBtn',
              title: '项目菜单',
              'aria-label': `项目「${project.name}」菜单`,
              'aria-haspopup': 'menu',
              'aria-expanded': rowMenu !== null && rowMenu.kind === 'project' && rowMenu.id === project.id,
              disabled: busy,
              onClick: (event) => openRowMenu(event, 'project', project.id, project.name),
            }, h(IconEllipsisOutlineRegular, { size: 14 })),
            h('button', {
              type: 'button',
              className: 'dadp-iconBtn',
              title: '新建任务',
              'aria-label': `在项目「${project.name}」中新建任务`,
              disabled: busy,
              onClick: () => beginNewTask(project.id),
            }, h(IconListPenOutlineRegular, { size: 14 })),
          ),
        )
      }

      const renderPinnedCurrentTask = (task) => {
        const sessionId = typeof task.sessionId === 'string' && task.sessionId !== '' ? task.sessionId : null
        const status = taskStatusOf(task)
        const statusMeta = TASK_STATUS_META[status]
        const runtime = sessionId === null ? null : runtimeOf(sessionId)
        return h(
          'div',
          { key: 'current-task-pin', className: 'dadp-currentTask' },
          h('div', { className: 'dadp-currentTaskLabel' }, '当前任务'),
          h(
            'button',
            {
              type: 'button',
              className: 'dadp-currentTaskButton',
              title: `当前任务：${task.title}`,
              'aria-label': `当前任务：${task.title}`,
              onClick: () => openTaskSession(task),
              onContextMenu: (event) => openRowContextMenu(event, 'task', task.id, task.title),
            },
            h(
              'span',
              { className: 'dadp-lead', style: runtime === null ? { color: statusMeta.color } : undefined },
              h('span', { className: 'dadp-leadBase' }, renderTaskLeadGlyph(status, statusMeta, runtime)),
            ),
            h('span', { className: 'dadp-name' }, task.title),
            runtime === null ? null : h('span', { className: 'dadp-srOnly' }, runtime.label),
            h('span', { className: 'dadp-currentTag' }, '当前'),
          ),
        )
      }

      const renderProject = (project, search = null) => {
        let roots = tasks.filter((task) => task.projectId === project.id && task.parentTaskId === null
          && (showArchived || !isTaskArchived(task)))
        const mainId = typeof project.mainSessionId === 'string' && project.mainSessionId !== '' ? project.mainSessionId : null
        const projectHit = search !== null && (matchesSearch(project.name)
          || (mainId !== null && matchesSearch(titleOf(mainId))))
        if (search !== null && !projectHit) {
          roots = roots.filter((root) => {
            const rootHit = matchesSearch(root.title)
              || (typeof root.sessionId === 'string' && root.sessionId !== '' && matchesSearch(titleOf(root.sessionId)))
            if (rootHit) return true
            return childrenOfTask(root).some((child) => matchesSearch(child.title)
              || (typeof child.sessionId === 'string' && child.sessionId !== '' && matchesSearch(titleOf(child.sessionId))))
          })
          if (roots.length === 0) return null
        }

        const groups = { active: [], todo: [], done: [] }
        for (const root of roots) groups[groupOfRoot(root)].push(root)

        const openFor = (kind) => {
          if (search !== null) return true
          if (kind === 'active') return true
          return kind === 'todo' ? expandedTodoProjects.has(project.id) : expandedDoneProjects.has(project.id)
        }

        const content = []
        if (search !== null) {
          content.push(h('div', { key: 'search-project-' + project.id, className: 'dadp-searchProjectTitle' }, project.name))
        }
        if (editing !== null && editing.kind === 'task' && editing.projectId === project.id) {
          content.push(h('div', { key: 'new-task' }, renderEditInput('任务名称，回车确认')))
        }
        if (roots.length === 0 && !(editing !== null && editing.kind === 'task' && editing.projectId === project.id)) {
          content.push(h('div', { key: 'empty', className: 'dadp-empty' }, '还没有任务'))
        }

        const addGroup = (kind, label, list) => {
          if (list.length === 0) return
          const open = openFor(kind)
          const toggle = search === null && kind !== 'active'
          const arrow = kind === 'active'
            ? h('span', { className: 'dadp-groupDot', 'aria-hidden': true })
            : h('span', { className: 'dadp-groupArrow' + (open ? ' dadp-arrowOpen' : ''), 'aria-hidden': true },
              h(IconTriangleRightFillRegular, { size: 12 }))
          const headingChildren = [
            arrow,
            h('span', { className: 'dadp-groupLabel' }, label),
            h('span', {
              className: 'dadp-groupCount',
              title: `${list.length} 个上级任务（不含缩进的子任务）`,
            }, String(list.length)),
          ]
          const header = toggle
            ? h('button', {
              type: 'button',
              className: 'dadp-groupToggle',
              'aria-expanded': open,
              onClick: () => { if (kind === 'todo') toggleExpandedTodo(project.id); else if (kind === 'done') toggleExpandedDone(project.id) },
            }, headingChildren)
            : h('div', { className: 'dadp-groupHead' + (kind === 'active' ? ' dadp-groupHeadActive' : '') }, headingChildren)
          content.push(
            h(
              'section',
              { key: 'group-' + kind, className: 'dadp-group', role: 'group', 'aria-label': `${label} ${list.length}` },
              header,
              open
                ? h('div', { className: 'dadp-groupRows' }, list.map((task) => renderTask(task, search !== null, null)))
                : null,
            ),
          )
        }

        addGroup('active', '进行中', groups.active)
        addGroup('todo', '待办', groups.todo)
        addGroup('done', '已完成', groups.done)

        return h('div', { key: 'project-content-' + project.id, className: 'dadp-focusProject' }, content)
      }

      const renderUnassignedSessions = () => {
        if (visibleUnassignedIds.length === 0) return null
        const collapsed = unassignedCollapsed && !searchActive
        return h(
          'div',
          { key: 'unassigned', className: 'dadp-unassigned', role: 'group', 'aria-label': '未归属会话' },
          h(
            'div',
            {
              className: 'dadp-row dadp-projectRow dadp-unassignedHeader',
              role: 'treeitem',
              tabIndex: 0,
              'aria-expanded': !collapsed,
              onClick: toggleUnassigned,
              onKeyDown: (event) => activateRowKey(event, toggleUnassigned),
            },
            h(
              'span',
              { className: 'dadp-lead' },
              h('span', { className: 'dadp-leadBase' }, h(IconLayersOutlineRegular, { 'aria-hidden': true })),
              h(
                'span',
                { className: 'dadp-leadArrow' },
                h(IconTriangleRightFillRegular, {
                  className: collapsed ? undefined : 'dadp-arrowOpen',
                  'aria-hidden': true,
                }),
              ),
            ),
            h('span', { className: 'dadp-name', title: '未归属会话' }, '未归属会话'),
            h('span', {
              className: 'dadp-progress dadp-unassignedCount',
              title: `${visibleUnassignedIds.length} 个未归属会话`,
            }, String(visibleUnassignedIds.length)),
          ),
          collapsed ? null : visibleUnassignedIds.map((sessionId) => {
            const title = titleOf(sessionId)
            const workspace = workspaceOf(sessionId)
            const runtime = runtimeOf(sessionId)
            const open = () => { ctx.uiWorkspace.openSession(sessionId) }
            return h(
              'div',
              {
                key: sessionId,
                className: 'dadp-row dadp-unassignedRow' + (sessionId === selectedSessionId ? ' dadp-selected' : ''),
                role: 'treeitem',
                tabIndex: 0,
                'aria-selected': sessionId === selectedSessionId,
                onClick: open,
                onKeyDown: (event) => activateRowKey(event, open),
              },
              h(
                'span',
                {
                  className: 'dadp-unassignedGlyph',
                  'aria-hidden': true,
                  title: runtime === null ? undefined : runtime.label,
                },
                runtime === null
                  ? h(
                    'svg',
                    {
                      width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
                      strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round', focusable: false,
                    },
                    h('path', { d: 'M2.6 3.4h10.8v6.6H8.3L5.7 12.2v-2.2H2.6z' }),
                  )
                  : h(StateDot, { state: runtime.state }),
              ),
              h('span', { className: 'dadp-name', title }, title),
              runtime === null ? null : h('span', { className: 'dadp-srOnly' }, runtime.label),
              workspace === '' ? null : h(
                'span',
                { className: 'dadp-resting' },
                h('span', { className: 'dadp-sessionWorkspace', title: workspace }, workspace),
              ),
              h(
                'span',
                { className: 'dadp-actions', onClick: (event) => event.stopPropagation() },
                h('button', {
                  type: 'button',
                  className: 'dadp-iconBtn',
                  title: '关联到任务…',
                  'aria-label': `把会话「${title}」关联到任务…`,
                  disabled: busy,
                  onClick: () => openTaskPicker(sessionId),
                }, h(IconLinkOutlineRegular, { size: 14 })),
              ),
            )
          }),
        )
      }

      const body = []
      if (editing !== null && editing.kind === 'project') {
        body.push(h('div', { key: 'new-project' }, renderEditInput('项目名称，回车确认')))
      }
      if (loading) body.push(h('div', { key: 'loading', className: 'dadp-loading' }, '加载中…'))
      if (error !== '') body.push(h('div', { key: 'error', className: 'dadp-error', role: 'alert' }, error))
      if (!loading && error === '' && projects.length === 0) {
        body.push(h('div', { key: 'empty', className: 'dadp-empty' }, '还没有项目'))
      }
      let visibleProjects = 0
      if (!searchActive && viewedProject !== null) {
        body.push(renderProjectSwitcher(viewedProject))
      }
      if (!loading && error === '' && focusedTask !== undefined) {
        body.push(renderPinnedCurrentTask(focusedTask))
      }
      if (searchActive) {
        for (const project of viewableProjects) {
          const node = renderProject(project, searchText)
          if (node !== null) {
            body.push(node)
            visibleProjects += 1
          }
        }
      } else if (viewedProject !== null) {
        const node = renderProject(viewedProject, null)
        if (node !== null) body.push(node)
      }
      const unassignedNode = renderUnassignedSessions()
      if (unassignedNode !== null) body.push(unassignedNode)
      if (!loading && error === '' && searchActive && projects.length > 0 && visibleProjects === 0 && visibleUnassignedIds.length === 0) {
        body.push(h('div', { key: 'no-results', className: 'dadp-empty' }, '没有匹配的项目、任务、子任务或会话'))
      }
      if (!loading && error === '' && archivedCount > 0) {
        body.push(h('button', {
          key: 'archived-toggle',
          type: 'button',
          className: 'dadp-archivedToggle',
          'aria-pressed': showArchived,
          onClick: () => setShowArchived((visible) => !visible),
        }, showArchived ? `隐藏已归档（${archivedCount}）` : `已归档（${archivedCount}）`))
      }

      const section = h(
        'section',
        {
          className: 'dadp-root',
          'data-dsh-ai-desk-projects': '',
          'aria-label': '项目区',
        },
        h('style', null, PROJECTS_CSS),
        h(
          'div',
          { className: 'dadp-head' + (searchExpanded ? ' dadp-headExpanded' : '') },
          h('span', { className: 'dadp-headTitle' + (searchExpanded ? ' dadp-headTitleHidden' : '') }, '项目区'),
          h(
            'div',
            { className: 'dadp-searchSlot' + (searchExpanded ? ' dadp-searchSlotExpanded' : '') },
            h(
              'div',
              {
                ref: searchRootRef,
                className: 'dadp-search' + (searchExpanded ? ' dadp-searchExpanded' : ''),
                onClick: () => {
                  if (!searchExpanded) setSearchExpanded(true)
                  else searchInputRef.current?.focus({ preventScroll: true })
                },
              },
              h('button', {
                type: 'button',
                className: 'dadp-searchButton',
                title: '搜索项目/任务/会话',
                'aria-label': '搜索项目/任务/会话',
                'aria-expanded': searchExpanded,
              }, h(IconSearchOutlineRegular, { size: searchExpanded ? 11 : 14 })),
              h('input', {
                ref: searchInputRef,
                type: 'text',
                className: 'dadp-searchInput',
                value: projectSearch,
                placeholder: '搜索项目/任务/会话',
                'aria-label': '搜索项目/任务/会话',
                tabIndex: searchExpanded ? 0 : -1,
                autoComplete: 'off',
                spellCheck: false,
                onChange: (event) => setProjectSearch(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    setProjectSearch('')
                    setSearchExpanded(false)
                  }
                },
              }),
              searchExpanded
                ? h('button', {
                  type: 'button',
                  className: 'dadp-clearButton',
                  title: '清除搜索',
                  'aria-label': '清除搜索',
                  onClick: (event) => {
                    event.stopPropagation()
                    setProjectSearch('')
                    setSearchExpanded(false)
                  },
                }, h(IconCloseFillRegular, { size: 14 }))
                : null,
            ),
          ),
          h(
            'div',
            { className: 'dadp-headerActions' + (searchExpanded ? ' dadp-headerActionsHidden' : '') },
            h('button', {
              type: 'button',
              className: 'dadp-iconBtn',
              title: '新建项目',
              'aria-label': '新建项目',
              disabled: busy,
              onClick: beginNewProject,
            }, h(IconAppsAddOutlineRegular, { size: 16 })),
          ),
        ),
        body,
      )
      return h(React.Fragment, null, section, renderTaskPickerModal(), renderRowMenu(), renderRenameModal(), renderDeleteModal(), renderMoveTaskModal())
    }

    /**
     * Mount the 项目区 block above the official 工作区 browser. The sidebar has
     * no seat for a second section, so this follows dsh-focus-session's DOM
     * injection: create one React root in a container, seat it before the
     * official browser root, and re-seat after sidebar re-renders. Never touch
     * the official browser itself.
     */
    function startProjectsSection(ctx) {
      if (typeof document === 'undefined') return () => {}
      const { createRoot } = require('react-dom/client')
      const doc = document
      const container = doc.createElement('div')
      container.setAttribute(PROJECT_SECTION_ATTR, '')
      const root = createRoot(container)
      root.render(h(ProjectsSection, { ctx }))

      let disposed = false
      let scheduled = false

      const sync = () => {
        if (disposed) return
        try {
          const seat = sidebarSeat(doc)
          if (seat === null) {
            container.remove()
            return
          }
          const anchor = workspaceBrowserRoot(seat.region, container)
          if (anchor === null) {
            if (container.parentElement !== seat.region) seat.region.appendChild(container)
            return
          }
          if (container.parentElement !== seat.region || container.nextElementSibling !== anchor) {
            seat.region.insertBefore(container, anchor)
          }
        } catch (reason) {
          container.remove()
          console.warn('dsh-ai-desk: ' + messageOf(reason))
        }
      }

      const schedule = () => {
        if (disposed || scheduled) return
        scheduled = true
        queueMicrotask(() => {
          scheduled = false
          if (!disposed) sync()
        })
      }

      const observer = new MutationObserver((records) => {
        for (const record of records) {
          const target = record.target
          if (target instanceof Element && target.closest('[' + PROJECT_SECTION_ATTR + ']') !== null) continue
          schedule()
          return
        }
      })
      observer.observe(doc.body, { childList: true, subtree: true })
      sync()

      return () => {
        disposed = true
        observer.disconnect()
        root.unmount()
        container.remove()
      }
    }

    /**
     * Small house glyph for the sidebar row. Matches the 16px stroke icons the
     * other sidebar entries use; `active` is forwarded for the slot's selected
     * state without restyling it here.
     */
    function DeskIcon(props) {
      const size = props.size ?? 16
      return h(
        'span',
        {
          className: 'dad-panelIcon',
          'data-active': props.active === true ? 'true' : undefined,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: size,
            height: size,
          },
        },
        h(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 16 16',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
            focusable: false,
          },
          h('path', { d: 'M2.2 7.4 8 2.1l5.8 5.3' }),
          h('path', { d: 'M3.8 6.8v7h8.4v-7' }),
          h('path', { d: 'M6.7 13.8v-4h2.6v4' }),
        ),
      )
    }

    let workbenchContext = null
    let pendingWorkbenchTarget = null

    const WORKBENCH_SELECTION_KEY = 'dsh.aiDesk.workbenchSelection'
    const WORKBENCH_SPLIT_KEY = 'dsh.aiDesk.workbenchSplit'
    const WORKBENCH_SPLIT_MIN = 0.18
    const WORKBENCH_SPLIT_MAX = 0.72
    const WORKBENCH_SPLIT_DEFAULT = 0.36

    /** Read the last selected project/task for the workbench (best effort only). */
    function readWorkbenchSelection() {
      try {
        const raw = window.localStorage.getItem(WORKBENCH_SELECTION_KEY)
        if (raw === null) return null
        const value = JSON.parse(raw)
        if (value !== null && typeof value === 'object'
          && (value.kind === 'task' || value.kind === 'project')
          && typeof value.id === 'string' && value.id !== '') {
          return { kind: value.kind, id: value.id }
        }
      } catch {
        // A bad/stale preference must never break the workbench.
      }
      return null
    }

    /** Drag-resize preference for the top list / bottom editor stack. */
    function readWorkbenchSplit() {
      try {
        const raw = window.localStorage.getItem(WORKBENCH_SPLIT_KEY)
        const value = raw === null ? NaN : Number(raw)
        if (Number.isFinite(value)) return Math.min(WORKBENCH_SPLIT_MAX, Math.max(WORKBENCH_SPLIT_MIN, value))
      } catch {
        // Fall back to the default split when preference storage is unavailable.
      }
      return WORKBENCH_SPLIT_DEFAULT
    }

    function writeWorkbenchSplit(value) {
      try {
        window.localStorage.setItem(WORKBENCH_SPLIT_KEY, String(value))
      } catch {
        // localStorage is a convenience, not a contract.
      }
    }

    function writeWorkbenchSelection(selection) {
      try {
        if (selection === null) window.localStorage.removeItem(WORKBENCH_SELECTION_KEY)
        else window.localStorage.setItem(WORKBENCH_SELECTION_KEY, JSON.stringify({ kind: selection.kind, id: selection.id }))
      } catch {
        // localStorage is a convenience, not a contract.
      }
    }

    /**
     * Workbench page: the project/task home. It is the management surface, while
     * the sidebar 项目区 remains the quick navigation surface.
     */
    function WorkbenchPage(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => zh[key] ?? key
      const ctx = workbenchContext
      if (ctx === undefined || ctx.sessions === undefined || ctx.sessions.list === undefined) {
        // Registration smoke tests and first-paint before services exist: keep the
        // lightweight shell. The real page is mounted once ctx is available.
        return h(
          'div',
          { className: 'dad-root', 'data-ai-desk': 'page' },
          h('style', null, CSS),
          h(
            'div',
            { className: 'dad-shell' },
            h('h1', { className: 'dad-heading' }, t('page.heading')),
            h('p', { className: 'dad-lead' }, t('page.lead')),
          ),
        )
      }
      return h(WorkbenchView, { ctx, t })
    }

    function WorkbenchView({ ctx, t }) {
      const [state, setState] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [view, setView] = useState(null)
      const [statusFilter, setStatusFilter] = useState('all')
      const [searchQuery, setSearchQuery] = useState('')
      const [projectDraft, setProjectDraft] = useState('')
      const [taskDraft, setTaskDraft] = useState({ goal: '', context: '', acceptance: '' })
      const [nameDraft, setNameDraft] = useState('')
      const [newTaskTitle, setNewTaskTitle] = useState('')
      const [newTaskProjectId, setNewTaskProjectId] = useState(null)
      const [newProjectTitle, setNewProjectTitle] = useState('')
      const [moveTarget, setMoveTarget] = useState('')
      const [notice, setNotice] = useState('')
      const [deleteTarget, setDeleteTarget] = useState(null)
      const [splitRatio, setSplitRatio] = useState(() => readWorkbenchSplit())
      const [resizingSplit, setResizingSplit] = useState(false)
      const workAreaRef = useRef(null)
      const editorRef = useRef(null)
      const navListRef = useRef(null)
      const [, rerender] = useReducer((count) => count + 1, 0)

      // Switching selection should show the top of the editor, and keep the
      // selected row visible in the persisted top list.
      useEffect(() => {
        if (view === null) return
        if (editorRef.current !== null) editorRef.current.scrollTop = 0
        const list = navListRef.current
        if (list !== null) {
          const selected = list.querySelector('[aria-current="true"]')
          if (selected !== null && typeof selected.scrollIntoView === 'function') {
            selected.scrollIntoView({ block: 'nearest' })
          }
        }
      }, [view?.kind, view?.id])

      const updateWorkbenchSplit = (next) => {
        const clamped = Math.min(WORKBENCH_SPLIT_MAX, Math.max(WORKBENCH_SPLIT_MIN, next))
        setSplitRatio(clamped)
        writeWorkbenchSplit(clamped)
      }
      const beginWorkbenchSplitDrag = (event) => {
        if (event.button !== undefined && event.button !== 0) return
        event.preventDefault()
        setResizingSplit(true)
      }
      const onWorkbenchSplitKeyDown = (event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          updateWorkbenchSplit(splitRatio + (event.key === 'ArrowUp' ? -0.04 : 0.04))
        } else if (event.key === 'Home') {
          event.preventDefault()
          updateWorkbenchSplit(WORKBENCH_SPLIT_MIN)
        } else if (event.key === 'End') {
          event.preventDefault()
          updateWorkbenchSplit(WORKBENCH_SPLIT_MAX)
        }
      }

      // Pointer drag on the splitter uses window listeners so the handle keeps
      // tracking while the cursor is outside the 14px gutter. Cleanup restores
      // text selection/cursor even if the workbench unmounts mid-drag.
      useEffect(() => {
        if (!resizingSplit) return undefined
        const onMove = (event) => {
          const area = workAreaRef.current
          if (area === null) return
          const rect = area.getBoundingClientRect()
          if (rect.height <= 0) return
          updateWorkbenchSplit((event.clientY - rect.top) / rect.height)
        }
        const stop = () => setResizingSplit(false)
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', stop)
        window.addEventListener('pointercancel', stop)
        document.body.style.cursor = 'row-resize'
        document.body.style.userSelect = 'none'
        return () => {
          window.removeEventListener('pointermove', onMove)
          window.removeEventListener('pointerup', stop)
          window.removeEventListener('pointercancel', stop)
          document.body.style.cursor = ''
          document.body.style.userSelect = ''
        }
      }, [resizingSplit])

      useEffect(() => {
        let alive = true
        requestJson('/state').then((payload) => {
          if (!alive) return
          setState(payload.state)
          setLoading(false)
        }, (reason) => {
          if (!alive) return
          setError(messageOf(reason))
          setLoading(false)
        })
        return () => { alive = false }
      }, [])

      useEffect(() => {
        const offSessions = ctx.sessions.list.subscribe(rerender)
        return () => { offSessions() }
      }, [ctx])

      useEffect(() => {
        const onStateChanged = (event) => {
          const next = event.detail
          if (next !== null && typeof next === 'object'
            && Array.isArray(next.projects) && Array.isArray(next.tasks)) setState(next)
        }
        window.addEventListener(STATE_EVENT, onStateChanged)
        return () => window.removeEventListener(STATE_EVENT, onStateChanged)
      }, [])

      useEffect(() => {
        if (deleteTarget === null) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape' && !busy) setDeleteTarget(null)
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [deleteTarget, busy])

      const allProjects = state === null ? [] : state.projects
      const allTasks = state === null ? [] : state.tasks
      // The workbench is the active management surface: archived projects and
      // tasks are hidden here too (restore from the 项目区's 已归档 toggle).
      const workbenchArchivedTaskIds = new Set(allTasks.filter((task) => task.archivedAt != null).map((task) => task.id))
      for (const task of allTasks) {
        if (task.parentTaskId !== null && workbenchArchivedTaskIds.has(task.parentTaskId)) workbenchArchivedTaskIds.add(task.id)
      }
      const workbenchArchivedProjectIds = new Set(allProjects.filter((project) => project.archivedAt != null).map((project) => project.id))
      const projects = allProjects.filter((project) => project.archivedAt == null)
      const tasks = allTasks.filter((task) => !workbenchArchivedTaskIds.has(task.id) && !workbenchArchivedProjectIds.has(task.projectId))
      const sessions = ctx.sessions.list.getSnapshot().byId
      const sessionTitleOf = (sessionId) => sessions[sessionId]?.displayTitle ?? sessionId
      const subtasksByParent = new Map()
      for (const task of tasks) {
        if (task.parentTaskId === null) continue
        const list = subtasksByParent.get(task.parentTaskId) ?? []
        list.push(task)
        subtasksByParent.set(task.parentTaskId, list)
      }
      const orderedProjectTasks = (projectId) => {
        const ordered = []
        for (const root of tasks.filter((task) => task.projectId === projectId && task.parentTaskId === null)) {
          ordered.push(root)
          for (const child of subtasksByParent.get(root.id) ?? []) ordered.push(child)
        }
        return ordered
      }

      // Which task does the current main-view conversation belong to? This only
      // chooses the initial selection; selecting tasks later never changes the
      // official main view.
      let mainSession = Object.values(sessions).find((row) => (row?.retainedBy?.mainView ?? 0) > 0)
      const seenMain = new Set()
      while (mainSession !== undefined
        && (mainSession.origin === 'subagent' || mainSession.origin === 'side')
        && typeof mainSession.parentId === 'string'
        && !seenMain.has(mainSession.id)) {
        seenMain.add(mainSession.id)
        const parent = sessions[mainSession.parentId]
        if (parent === undefined) break
        mainSession = parent
      }
      const currentSessionId = mainSession?.id

      const currentProject = view !== null && view.kind === 'project'
        ? (projects.find((project) => project.id === view.id) ?? null)
        : null
      const currentTask = view !== null && view.kind === 'task'
        ? (tasks.find((task) => task.id === view.id) ?? null)
        : null

      const goHome = () => {
        setView(null)
        writeWorkbenchSelection(null)
        setNotice('')
      }
      const openProject = (project) => {
        const next = { kind: 'project', id: project.id }
        setView(next)
        writeWorkbenchSelection(next)
        setProjectDraft(project.context ?? '')
        setNameDraft(project.name)
        setNewTaskTitle('')
        setNewTaskProjectId(null)
        setNotice('')
      }
      const openTask = (task) => {
        const next = { kind: 'task', id: task.id }
        setView(next)
        writeWorkbenchSelection(next)
        setTaskDraft({
          goal: task.goal ?? '',
          context: task.context ?? '',
          acceptance: task.acceptance ?? '',
        })
        setNameDraft(task.title)
        setMoveTarget(task.projectId)
        setNewTaskTitle('')
        setNewTaskProjectId(null)
        setNotice('')
      }

      // No separate overview page: the workbench always lands on an editable
      // task. Priority: valid last selection → task bound to the main view
      // session → first task → first project. Invalid/deleted selections fall
      // back the same way after state updates.
      useEffect(() => {
        if (loading || state === null) return
        if (view !== null) {
          const valid = view.kind === 'task'
            ? tasks.some((task) => task.id === view.id)
            : view.kind === 'project' && projects.some((project) => project.id === view.id)
          if (valid) return
        }
        if (currentSessionId !== undefined) {
          const sessionTask = tasks.find((task) => task.sessionId === currentSessionId)
          if (sessionTask !== undefined) { openTask(sessionTask); return }
        }
        const stored = readWorkbenchSelection()
        if (stored !== null) {
          const storedTask = stored.kind === 'task' ? tasks.find((task) => task.id === stored.id) : undefined
          if (storedTask !== undefined) { openTask(storedTask); return }
          const storedProject = stored.kind === 'project' ? projects.find((project) => project.id === stored.id) : undefined
          if (storedProject !== undefined) { openProject(storedProject); return }
        }
        const fallbackTask = tasks.find((task) => task.parentTaskId === null) ?? tasks[0]
        if (fallbackTask !== undefined) { openTask(fallbackTask); return }
        if (projects[0] !== undefined) openProject(projects[0])
        else if (view !== null) setView(null)
      }, [loading, state, view, currentSessionId])

      useEffect(() => {
        const openTarget = (target) => {
          if (target === null || typeof target !== 'object') return false
          if (target.kind === 'project') {
            const project = projects.find((candidate) => candidate.id === target.id)
            if (project !== undefined) { openProject(project); return true }
          } else if (target.kind === 'task') {
            const task = tasks.find((candidate) => candidate.id === target.id)
            if (task !== undefined) { openTask(task); return true }
          }
          return false
        }
        const onTarget = (event) => { if (openTarget(event.detail)) pendingWorkbenchTarget = null }
        window.addEventListener(WORKBENCH_TARGET_EVENT, onTarget)
        if (pendingWorkbenchTarget !== null && openTarget(pendingWorkbenchTarget)) pendingWorkbenchTarget = null
        return () => window.removeEventListener(WORKBENCH_TARGET_EVENT, onTarget)
      }, [projects, tasks])

      const act = async (payload) => {
        if (busy) return null
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const payloadResult = await requestJson('/action', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          setState(payloadResult.state)
          window.dispatchEvent(new CustomEvent(STATE_EVENT, { detail: payloadResult.state }))
          return payloadResult.state
        } catch (reason) {
          setError(messageOf(reason))
          return null
        } finally {
          setBusy(false)
        }
      }

      const saveProjectContext = async () => {
        if (currentProject === null) return
        const saved = await act({ action: 'setProjectContext', projectId: currentProject.id, context: projectDraft })
        if (saved === null) return
        const next = saved.projects.find((project) => project.id === currentProject.id)
        if (next !== undefined) setProjectDraft(next.context ?? '')
        setNotice('项目背景已保存')
      }
      const saveProjectName = async () => {
        if (currentProject === null) return
        const name = nameDraft.trim()
        if (name === '' || name === currentProject.name) return
        const saved = await act({ action: 'renameProject', projectId: currentProject.id, name })
        if (saved !== null) setNotice('项目名称已保存')
      }
      const saveTaskContext = async () => {
        if (currentTask === null) return
        const saved = await act({
          action: 'setTaskContext',
          taskId: currentTask.id,
          goal: taskDraft.goal,
          context: taskDraft.context,
          acceptance: taskDraft.acceptance,
        })
        if (saved === null) return
        const next = saved.tasks.find((task) => task.id === currentTask.id)
        if (next !== undefined) setTaskDraft({
          goal: next.goal ?? '',
          context: next.context ?? '',
          acceptance: next.acceptance ?? '',
        })
        setNotice('任务上下文已保存')
      }
      const saveTaskName = async () => {
        if (currentTask === null) return
        const title = nameDraft.trim()
        if (title === '' || title === currentTask.title) return
        const saved = await act({ action: 'renameTask', taskId: currentTask.id, title })
        if (saved !== null) setNotice('任务名称已保存')
      }
      const addTask = async (projectId) => {
        const title = newTaskTitle.trim()
        if (title === '' || projectId === undefined) return
        const knownTaskIds = new Set(tasks.map((task) => task.id))
        const saved = await act({ action: 'createTask', projectId, title })
        if (saved === null) return
        const created = saved.tasks.find((task) => !knownTaskIds.has(task.id))
        setNewTaskTitle('')
        setNewTaskProjectId(null)
        if (created !== undefined) {
          openTask(created)
          setNotice('已新建任务')
        }
      }
      const addProject = async () => {
        const name = newProjectTitle.trim()
        if (name === '') return
        const knownProjectIds = new Set(projects.map((project) => project.id))
        const saved = await act({ action: 'createProject', name })
        if (saved === null) return
        const created = saved.projects.find((project) => !knownProjectIds.has(project.id))
        setNewProjectTitle('')
        if (created !== undefined) {
          openProject(created)
          setNotice('已新建项目')
        }
      }
      const moveCurrentTask = async () => {
        if (currentTask === null || moveTarget === currentTask.projectId) return
        const saved = await act({ action: 'moveTask', taskId: currentTask.id, projectId: moveTarget })
        if (saved !== null) setNotice('任务已移动到项目')
      }
      const performDelete = async () => {
        if (deleteTarget === null || busy) return
        const target = deleteTarget
        const saved = await act(target.kind === 'project'
          ? { action: 'deleteProject', projectId: target.id }
          : { action: 'deleteTask', taskId: target.id })
        if (saved === null) return
        setDeleteTarget(null)
        if (target.kind === 'project') {
          goHome()
          setNotice('项目已删除')
          return
        }
        if (target.parentTaskId !== null) {
          const parent = saved.tasks.find((task) => task.id === target.parentTaskId)
          if (parent !== undefined) {
            openTask(parent)
            setNotice('任务已删除')
            return
          }
        }
        const project = saved.projects.find((candidate) => candidate.id === target.projectId)
        if (project !== undefined) {
          openProject(project)
          setNotice('任务已删除')
        } else goHome()
      }

      const taskCounts = { todo: 0, doing: 0, done: 0 }
      for (const task of tasks) taskCounts[taskStatusOf(task)] += 1

      const renderNavTask = (task) => {
        const status = taskStatusOf(task)
        const meta = TASK_STATUS_META[status]
        const selected = view !== null && view.kind === 'task' && view.id === task.id
        return h(
          'button',
          {
            key: task.id,
            type: 'button',
            className: 'dadw-navTask' + (task.parentTaskId !== null ? ' dadw-navTaskSub' : '')
              + (selected ? ' dadw-navTaskSelected' : ''),
            title: task.title,
            'aria-current': selected ? 'true' : undefined,
            onClick: () => openTask(task),
          },
          h('span', { className: 'dadw-statusIcon', style: { color: meta.color }, 'aria-hidden': true }, h(meta.icon, { status, size: 15 })),
          h('span', { className: 'dadw-navTaskTitle' }, task.title),
        )
      }

      const renderDeleteDialog = () => {
        if (deleteTarget === null) return null
        const isProject = deleteTarget.kind === 'project'
        const message = isProject
          ? '删除项目「' + deleteTarget.title + '」？项目下的所有任务和子任务会一起删除；会话本身不会被删除。'
          : '删除任务「' + deleteTarget.title + '」？它的子任务也会一起删除；会话本身不会被删除。'
        return h(
          'div',
          {
            className: 'dadw-modalBackdrop',
            onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) setDeleteTarget(null) },
          },
          h(
            'div',
            { className: 'dadw-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': isProject ? '删除项目' : '删除任务' },
            h('h2', { className: 'dadw-modalTitle' }, isProject ? '删除项目' : '删除任务'),
            h('p', { className: 'dadw-modalText' }, message),
            h(
              'div',
              { className: 'dadw-modalActions' },
              h('button', { type: 'button', className: 'dadw-button', disabled: busy, onClick: () => setDeleteTarget(null) }, '取消'),
              h('button', { type: 'button', className: 'dadw-button dadw-dangerSolid', disabled: busy, onClick: () => { void performDelete() } }, '删除'),
            ),
          ),
        )
      }

      const renderNav = () => {
        const query = searchQuery.trim().toLowerCase()
        const filters = [
          { value: 'all', label: '全部', count: tasks.length },
          { value: 'todo', label: '待办', count: taskCounts.todo },
          { value: 'doing', label: '进行中', count: taskCounts.doing },
          { value: 'done', label: '已完成', count: taskCounts.done },
        ]
        const groups = []
        for (const project of projects) {
          const ordered = orderedProjectTasks(project.id)
          const done = ordered.filter((task) => taskStatusOf(task) === 'done').length
          const projectMatches = query !== '' && project.name.toLowerCase().includes(query)
          let shown = ordered
          if (query !== '' && !projectMatches) {
            shown = shown.filter((task) => task.title.toLowerCase().includes(query))
          }
          if (statusFilter !== 'all') shown = shown.filter((task) => taskStatusOf(task) === statusFilter)
          const filtered = query !== '' || statusFilter !== 'all'
          if (filtered && shown.length === 0 && !projectMatches) continue
          groups.push({ project, shown, done, total: ordered.length })
        }

        const taskAdder = (projectId) => h(
          'div',
          { className: 'dadw-navTaskAdder' },
          h('input', {
            type: 'text',
            className: 'dadw-input dadw-navInput',
            value: newTaskTitle,
            placeholder: '新任务名称，回车创建',
            'aria-label': '新任务名称',
            disabled: busy,
            autoFocus: true,
            onChange: (event) => setNewTaskTitle(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') { event.preventDefault(); void addTask(projectId) }
              else if (event.key === 'Escape') { setNewTaskProjectId(null); setNewTaskTitle('') }
            },
          }),
          h('button', {
            type: 'button',
            className: 'dadw-button dadw-primary',
            disabled: busy || newTaskTitle.trim() === '',
            onClick: () => { void addTask(projectId) },
          }, '添加'),
        )

        const groupNodes = groups.map(({ project, shown, done, total }) => {
          const selectedProject = view !== null && view.kind === 'project' && view.id === project.id
          return h(
            'section',
            { key: project.id, className: 'dadw-navProject' },
            h(
              'div',
              { className: 'dadw-navProjectHead' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dadw-navProjectMain' + (selectedProject ? ' dadw-navProjectSelected' : ''),
                  'aria-current': selectedProject ? 'true' : undefined,
                  title: project.name,
                  onClick: () => openProject(project),
                },
                h(IconLayersOutlineRegular, { size: 15, 'aria-hidden': true }),
                h('span', { className: 'dadw-navProjectName' }, project.name),
                h('span', { className: 'dadw-navProjectProgress' }, done + '/' + total),
              ),
              h('button', {
                type: 'button',
                className: 'dadw-navAddBtn',
                title: '在项目「' + project.name + '」中新建任务',
                'aria-label': '在项目「' + project.name + '」中新建任务',
                'aria-expanded': newTaskProjectId === project.id,
                disabled: busy,
                onClick: () => {
                  setNewTaskTitle('')
                  setNewTaskProjectId((current) => current === project.id ? null : project.id)
                },
              }, h(IconListPenOutlineRegular, { size: 14, 'aria-hidden': true })),
            ),
            newTaskProjectId === project.id ? taskAdder(project.id) : null,
            shown.length === 0
              ? h('div', { className: 'dadw-navEmpty' }, '没有任务')
              : h('div', { className: 'dadw-navTasks' }, shown.map(renderNavTask)),
          )
        })

        return h(
          'aside',
          { className: 'dadw-nav', 'aria-label': '项目和任务' },
          h(
            'div',
            { className: 'dadw-navSearch' },
            h(IconSearchOutlineRegular, { size: 14, 'aria-hidden': true }),
            h('input', {
              type: 'text',
              className: 'dadw-navSearchInput',
              value: searchQuery,
              placeholder: '搜索项目或任务',
              'aria-label': '搜索项目或任务',
              onChange: (event) => setSearchQuery(event.target.value),
              onKeyDown: (event) => { if (event.key === 'Escape') setSearchQuery('') },
            }),
            searchQuery === ''
              ? null
              : h('button', {
                type: 'button',
                className: 'dadw-navClear',
                title: '清除搜索',
                'aria-label': '清除搜索',
                onClick: () => setSearchQuery(''),
              }, '×'),
          ),
          h(
            'div',
            { className: 'dadw-navFilters', role: 'group', 'aria-label': '按状态筛选任务' },
            filters.map((filter) => h('button', {
              key: filter.value,
              type: 'button',
              className: 'dadw-filter',
              'aria-pressed': statusFilter === filter.value,
              onClick: () => setStatusFilter(filter.value),
            }, filter.label, h('span', { className: 'dadw-filterCount' }, String(filter.count)))),
          ),
          h(
            'div',
            { className: 'dadw-navList', ref: navListRef },
            groups.length === 0
              ? h('div', { className: 'dadw-navEmpty' }, query !== '' || statusFilter !== 'all' ? '没有匹配的项目或任务' : '还没有项目')
              : groupNodes,
          ),
          h(
            'div',
            { className: 'dadw-navFoot' },
            h('input', {
              type: 'text',
              className: 'dadw-input dadw-navInput',
              value: newProjectTitle,
              placeholder: '新项目名称',
              'aria-label': '新项目名称',
              disabled: busy,
              onChange: (event) => setNewProjectTitle(event.target.value),
              onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void addProject() } },
            }),
            h('button', {
              type: 'button',
              className: 'dadw-button dadw-primary',
              disabled: busy || newProjectTitle.trim() === '',
              onClick: () => { void addProject() },
            }, '新建项目'),
          ),
        )
      }

      const renderProject = (project) => {
        const all = tasks.filter((task) => task.projectId === project.id)
        const counts = { todo: 0, doing: 0, done: 0 }
        for (const task of all) counts[taskStatusOf(task)] += 1
        const done = counts.done
        const total = all.length
        const percent = total === 0 ? 0 : Math.round((done / total) * 100)
        const dirtyContext = projectDraft !== (project.context ?? '')
        const countItems = [
          { key: 'todo', label: '待办', count: counts.todo, meta: TASK_STATUS_META.todo },
          { key: 'doing', label: '进行中', count: counts.doing, meta: TASK_STATUS_META.doing },
          { key: 'done', label: '已完成', count: counts.done, meta: TASK_STATUS_META.done },
        ]
        return h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'dadw-projectHead' },
            h(
              'div',
              { className: 'dadw-projectTitleBlock' },
              h(
                'div',
                { className: 'dadw-eyebrow' },
                h('span', { className: 'dadw-projectKind' }, '项目'),
                h('span', null, '背景与设置'),
              ),
              h('h1', { className: 'dadw-heading' }, project.name),
            ),
            h(
              'div',
              { className: 'dadw-projectProgressBlock' },
              h(
                'div',
                { className: 'dadw-projectProgressTop' },
                h('span', { className: 'dadw-projectProgressLabel' }, '任务进度'),
                h('span', { className: 'dadw-projectProgressPercent' }, percent + '%'),
              ),
              h('div', { className: 'dadw-progressBar dadw-projectProgressBar', 'aria-hidden': true }, h('span', { style: { width: percent + '%' } })),
              h('span', { className: 'dadw-projectProgressDetail' }, total === 0 ? '还没有任务' : done + ' / ' + total + ' 个任务已完成'),
            ),
          ),
          h(
            'div',
            { className: 'dadw-projectLayout' },
            h(
              'section',
              { className: 'dadw-panel dadw-projectContextPanel' },
              h(
                'div',
                { className: 'dadw-projectPanelHead' },
                h(
                  'div',
                  null,
                  h('h2', { className: 'dadw-panelTitle' }, '项目背景与约定'),
                  h('p', { className: 'dadw-hint' }, '项目目标、边界和长期约定。新会话的预填草稿会带上这段内容。'),
                ),
                h('span', { className: 'dadw-projectPanelMeta' }, '纯文本'),
              ),
              h('textarea', {
                className: 'dadw-textarea dadw-projectContextInput',
                rows: 10,
                value: projectDraft,
                placeholder: '为什么做这个项目、范围边界、长期约定、参考链接…',
                'aria-label': '项目背景与约定',
                disabled: busy,
                onChange: (event) => setProjectDraft(event.target.value),
              }),
              h(
                'div',
                { className: 'dadw-formRow dadw-projectContextFoot' },
                h('span', { className: 'dadw-projectCharCount' }, projectDraft.length === 0 ? '未填写' : projectDraft.length + ' 字符'),
                h('button', {
                  type: 'button',
                  className: 'dadw-button dadw-primary',
                  disabled: busy || !dirtyContext,
                  onClick: () => { void saveProjectContext() },
                }, '保存项目背景'),
              ),
            ),
            h(
              'div',
              { className: 'dadw-projectSide' },
              h(
                'section',
                { className: 'dadw-panel' },
                h('h2', { className: 'dadw-panelTitle' }, '项目名称'),
                h('p', { className: 'dadw-hint' }, '显示在上方项目导航和任务归属里。'),
                h('input', {
                  type: 'text',
                  className: 'dadw-input',
                  value: nameDraft,
                  'aria-label': '项目名称',
                  disabled: busy,
                  onChange: (event) => setNameDraft(event.target.value),
                  onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void saveProjectName() } },
                }),
                h(
                  'div',
                  { className: 'dadw-formRow', style: { marginTop: '8px' } },
                  h('button', {
                    type: 'button',
                    className: 'dadw-button',
                    disabled: busy || nameDraft.trim() === '' || nameDraft.trim() === project.name,
                    onClick: () => { void saveProjectName() },
                  }, '保存名称'),
                  nameDraft.trim() === '' ? h('span', { className: 'dadw-projectValidation' }, '名称不能为空') : null,
                ),
              ),
              h(
                'section',
                { className: 'dadw-panel dadw-projectSummary' },
                h('h2', { className: 'dadw-panelTitle' }, '任务概况'),
                h(
                  'div',
                  { className: 'dadw-projectCounts' },
                  countItems.map((item) => h(
                    'div',
                    { key: item.key, className: 'dadw-projectCount' },
                    h('span', { className: 'dadw-projectCountNumber', style: { color: item.meta.color } }, String(item.count)),
                    h('span', { className: 'dadw-projectCountLabel' }, item.label),
                  )),
                ),
                h('p', { className: 'dadw-hint dadw-projectSummaryHint' }, '在上方列表里选择任务，即可直接编辑。'),
              ),
            ),
          ),
          h(
            'section',
            { className: 'dadw-projectDanger' },
            h(
              'div',
              null,
              h('h2', { className: 'dadw-projectDangerTitle' }, '删除项目'),
              h('p', { className: 'dadw-projectDangerHint' }, '删除项目会移除它下面的所有任务和子任务，不会删除会话。'),
            ),
            h('button', {
              type: 'button',
              className: 'dadw-button dadw-danger',
              disabled: busy,
              onClick: () => setDeleteTarget({ kind: 'project', id: project.id, title: project.name }),
            }, '删除项目…'),
          ),
        )
      }

      const renderTask = (task) => {
        const children = subtasksByParent.get(task.id) ?? []
        const others = projects.filter((candidate) => candidate.id !== task.projectId)
        return h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'dadw-panels' },
            h(
              'div',
              { className: 'dadw-panel' },
              h('h2', { className: 'dadw-panelTitle' }, '任务名称'),
              h(
                'div',
                { className: 'dadw-formRow', style: { marginBottom: '16px' } },
                h('input', {
                  type: 'text',
                  className: 'dadw-input',
                  value: nameDraft,
                  'aria-label': '任务名称',
                  disabled: busy,
                  onChange: (event) => setNameDraft(event.target.value),
                  onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); void saveTaskName() } },
                }),
                h('button', {
                  type: 'button',
                  className: 'dadw-button',
                  disabled: busy || nameDraft.trim() === '' || nameDraft.trim() === task.title,
                  onClick: () => { void saveTaskName() },
                }, '保存名称'),
              ),
              h('h2', { className: 'dadw-panelTitle' }, '任务上下文'),
              h('p', { className: 'dadw-hint' }, '这些内容会进入新会话的预填草稿；你可以随时修改，仍然由你按回车才发送。'),
              h(
                'label',
                { className: 'dadw-field' },
                h('span', { className: 'dadw-fieldLabel' }, '任务目标'),
                h('textarea', {
                  className: 'dadw-textarea dadw-textareaSmall',
                  rows: 2,
                  value: taskDraft.goal,
                  placeholder: '这个任务要达成什么结果？',
                  disabled: busy,
                  onChange: (event) => setTaskDraft((previous) => ({ ...previous, goal: event.target.value })),
                }),
              ),
              h(
                'label',
                { className: 'dadw-field' },
                h('span', { className: 'dadw-fieldLabel' }, '任务上下文'),
                h('textarea', {
                  className: 'dadw-textarea',
                  rows: 4,
                  value: taskDraft.context,
                  placeholder: '背景、约束、相关资料…',
                  disabled: busy,
                  onChange: (event) => setTaskDraft((previous) => ({ ...previous, context: event.target.value })),
                }),
              ),
              h(
                'label',
                { className: 'dadw-field' },
                h('span', { className: 'dadw-fieldLabel' }, '验收标准'),
                h('textarea', {
                  className: 'dadw-textarea dadw-textareaSmall',
                  rows: 2,
                  value: taskDraft.acceptance,
                  placeholder: '做到什么程度算完成？',
                  disabled: busy,
                  onChange: (event) => setTaskDraft((previous) => ({ ...previous, acceptance: event.target.value })),
                }),
              ),
              h(
                'div',
                { className: 'dadw-formRow' },
                h('button', {
                  type: 'button',
                  className: 'dadw-button dadw-primary',
                  disabled: busy,
                  onClick: () => { void saveTaskContext() },
                }, '保存任务上下文'),
              ),
            ),
            h(
              'div',
              { className: 'dadw-panel' },
              h('h2', { className: 'dadw-panelTitle' }, '绑定会话'),
              task.sessionId === null || sessions[task.sessionId]?.blank === true
                ? h('p', { className: 'dadw-hint' }, '还没有绑定会话。可在侧栏任务菜单中新建或选择会话。')
                : h(
                  'div',
                  { className: 'dadw-sessionRow' },
                  h('span', { className: 'dadw-sessionTitle', title: task.sessionId }, sessionTitleOf(task.sessionId)),
                  h('button', {
                    type: 'button',
                    className: 'dadw-button',
                    disabled: busy,
                    onClick: () => { ctx.uiWorkspace.openSession(task.sessionId) },
                  }, '打开会话'),
                ),
              task.parentTaskId === null && others.length > 0
                ? h(
                  'div',
                  { style: { marginTop: '18px' } },
                  h('h2', { className: 'dadw-panelTitle' }, '所属项目'),
                  h(
                    'div',
                    { className: 'dadw-formRow' },
                    h('select', {
                      className: 'dadw-select',
                      value: moveTarget,
                      'aria-label': '移动到项目',
                      disabled: busy,
                      onChange: (event) => setMoveTarget(event.target.value),
                    }, projects.map((candidate) => h('option', { key: candidate.id, value: candidate.id }, candidate.name))),
                    h('button', {
                      type: 'button',
                      className: 'dadw-button',
                      disabled: busy || moveTarget === task.projectId,
                      onClick: () => { void moveCurrentTask() },
                    }, '移动'),
                  ),
                )
                : null,
              children.length > 0
                ? h(
                  'div',
                  { style: { marginTop: '18px' } },
                  h('h2', { className: 'dadw-panelTitle' }, '子任务'),
                  h('div', { className: 'dadw-navTasks' }, children.map(renderNavTask)),
                )
                : null,
            ),
          ),
          h(
            'div',
            { className: 'dadw-dangerZone' },
            h('button', {
              type: 'button',
              className: 'dadw-button dadw-danger',
              disabled: busy,
              onClick: () => setDeleteTarget({
                kind: 'task', id: task.id, title: task.title,
                projectId: task.projectId, parentTaskId: task.parentTaskId,
              }),
            }, task.parentTaskId === null ? '删除任务…' : '删除子任务…'),
          ),
        )
      }

      if (loading) {
        return h(
          'div',
          { className: 'dadw-root', 'data-ai-desk': 'page' },
          h('style', null, WORKBENCH_CSS),
          h('div', { className: 'dadw-shell dadw-shellLoading' },
            h('h1', { className: 'dadw-heading' }, t('page.heading')),
            h('div', { className: 'dadw-loading' }, '加载中…')),
        )
      }
      if (state === null) {
        return h(
          'div',
          { className: 'dadw-root', 'data-ai-desk': 'page' },
          h('style', null, WORKBENCH_CSS),
          h('div', { className: 'dadw-shell dadw-shellLoading' },
            h('h1', { className: 'dadw-heading' }, t('page.heading')),
            h('div', { className: 'dadw-error', role: 'alert' }, error === '' ? '加载失败' : error),
          ),
        )
      }

      const editor = currentTask !== null
        ? renderTask(currentTask)
        : currentProject !== null
          ? renderProject(currentProject)
          : null

      return h(
        'div',
        { className: 'dadw-root', 'data-ai-desk': 'page' },
        h('style', null, WORKBENCH_CSS),
        h(
          'div',
          { className: 'dadw-shell' },
          h(
            'header',
            { className: 'dadw-topbar' },
            h(
              'div',
              { className: 'dadw-topTitle' },
              h('h1', { className: 'dadw-heading' }, t('page.heading')),
              h('p', { className: 'dadw-lead' }, '上方选择项目或任务，下方直接编辑。'),
            ),
            h(
              'div',
              { className: 'dadw-stats' },
              h('span', { className: 'dadw-stat' }, projects.length + ' 个项目'),
              h('span', { className: 'dadw-stat' }, tasks.length + ' 个任务'),
              h('span', { className: 'dadw-stat' }, taskCounts.doing + ' 个进行中'),
              h('span', { className: 'dadw-stat' }, taskCounts.done + ' 个已完成'),
            ),
          ),
          error === '' ? null : h('div', { className: 'dadw-error', role: 'alert' }, error),
          notice === '' ? null : h('div', { style: { marginBottom: '10px' } }, h('span', { className: 'dadw-notice', role: 'status' }, notice)),
          h(
            'div',
            { className: 'dadw-work' + (resizingSplit ? ' dadw-resizing' : ''), ref: workAreaRef },
            h(
              'div',
              {
                className: 'dadw-topPane',
                style: { flexBasis: (splitRatio * 100).toFixed(2) + '%' },
              },
              renderNav(),
            ),
            h('div', {
              className: 'dadw-splitter',
              role: 'separator',
              tabIndex: 0,
              'aria-orientation': 'horizontal',
              'aria-label': '调整项目列表与编辑区高度',
              'aria-valuemin': Math.round(WORKBENCH_SPLIT_MIN * 100),
              'aria-valuemax': Math.round(WORKBENCH_SPLIT_MAX * 100),
              'aria-valuenow': Math.round(splitRatio * 100),
              title: '拖动调整高度，双击恢复默认',
              onPointerDown: beginWorkbenchSplitDrag,
              onKeyDown: onWorkbenchSplitKeyDown,
              onDoubleClick: () => updateWorkbenchSplit(WORKBENCH_SPLIT_DEFAULT),
            }),
            h(
              'main',
              { className: 'dadw-editor', 'aria-label': '编辑区', ref: editorRef },
              editor !== null
                ? editor
                : h('div', { className: 'dadw-editorEmpty' },
                  projects.length === 0 ? '还没有项目。先在上方新建一个项目。' : '在上方选择一个项目或任务。'),
            ),
          ),
          renderDeleteDialog(),
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'uiSession', 'uiSession.sessionStatus'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-ai-desk: dictionaries')

        workbenchContext = ctx
        const translate = (key) => {
          try {
            return ctx.locale.bind(NS)(key)
          } catch {
            return key
          }
        }
        const label = () => translate('panel.title')

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: -100, label, locale: NS },
          DeskIcon,
        ))

        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID, locale: NS },
          WorkbenchPage,
        ))

        installSessionMenuLink(ctx)

        const disposeProjects = startProjectsSection(ctx)
        ctx.effect(() => () => disposeProjects(), 'dsh-ai-desk: 项目区 sidebar section')
      },
    }
  },
})
