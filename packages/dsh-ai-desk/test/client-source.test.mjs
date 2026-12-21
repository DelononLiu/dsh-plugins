import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

test('project and task rows expose right-click menus', () => {
  assert.ok((source.match(/onContextMenu:/gu) ?? []).length >= 3)
  assert.match(source, /openRowContextMenu\(event, 'project'/u)
  assert.match(source, /openRowContextMenu\(event, 'task'/u)
})

test('unbound tasks open the official new-session view with an unsent context draft', () => {
  assert.match(source, /ctx\.sessions\.create\(\{ workspaceId: workspace\.workspaceId \}\)/u)
  assert.match(source, /ctx\.uiWorkspace\.openSession\(sessionId\)/u)
  assert.match(source, /requestDraftInitialization\(binding, \{\s*prompt: buildTaskDraftPrompt\(task, project\),\s*whenDraftExists: 'replace',?\s*\}\)/u)
  assert.doesNotMatch(source, /conversation\.send\(|scope\.conversation\.send\b|renderNewSessionModal/u)
  assert.match(source, /action: 'linkSession'/u)
  assert.match(source, /void createNewSession\(task\)/u)
})

test('task draft prompt composes project context and task goal/context/acceptance', () => {
  assert.match(source, /function buildTaskDraftPrompt\(task, project\)/u)
  for (const marker of ['project?.context', 'task.goal', 'task.context', 'task.acceptance']) {
    assert.ok(source.includes(marker), `missing context field: ${marker}`)
  }
  assert.match(source, /【项目背景】/u)
  assert.match(source, /【任务目标】/u)
  assert.match(source, /【任务上下文】/u)
  assert.match(source, /【验收标准】/u)
})

test('workbench exposes project/task management editing', () => {
  assert.match(source, /function WorkbenchView\(/u)
  for (const action of ['setProjectContext', 'setTaskContext', 'setTaskStatus', 'moveTask', 'createProject', 'createTask', 'deleteProject', 'deleteTask']) {
    assert.ok(source.includes(action), 'workbench action missing: ' + action)
  }
  for (const label of ['项目背景与约定', '任务目标', '任务上下文', '验收标准', '打开会话', '新建任务', '新建项目']) {
    assert.ok(source.includes(label), 'workbench label missing: ' + label)
  }
  assert.match(source, /window\.addEventListener\(STATE_EVENT/u)
  assert.match(source, /window\.dispatchEvent\(new CustomEvent\(STATE_EVENT/u)
})

test('archive/restore UI and archived task filtering exist', () => {
  assert.match(source, /action: archived \? 'restoreProject' : 'archiveProject'/u)
  assert.match(source, /action: archived \? 'restoreTask' : 'archiveTask'/u)
  assert.match(source, /setShowArchived/u)
  assert.match(source, /archivedCount/u)
  assert.match(source, /project\.archivedAt != null/u)
})

test('unassigned sessions render with a bind-to-task action', () => {
  assert.match(source, /未归属会话/u)
  assert.match(source, /visibleUnassignedIds/u)
  assert.match(source, /openTaskPicker\(sessionId\)/u)
})

test('unassigned group has a project-icon collapsible header, collapsed by default and no divider', () => {
  assert.match(source, /COLLAPSED_UNASSIGNED_KEY = 'dsh\.aiDesk\.collapsedUnassigned'/u)
  assert.match(source, /const collapsed = unassignedCollapsed && !searchActive/u)
  assert.match(source, /className: 'dadp-row dadp-projectRow dadp-unassignedHeader'/u)
  assert.match(source, /\.dadp-unassigned\{margin-top:6px\}/u)
  assert.doesNotMatch(source, /\.dadp-unassigned\{[^}\n]*border-top/u)
  assert.match(source, /window\.localStorage\.getItem\(key\) !== '0'/u)
})

test('project rows use the official StateDot for session runtime state', () => {
  assert.match(source, /ctx\.get\('uiSession'\)\?\.sessionStatus/u)
  assert.match(source, /pendingInteraction/u)
  assert.match(source, /completionUnread/u)
  assert.match(source, /\bStateDot,/u)
  assert.match(source, /state: 'ongoing'/u)
  assert.match(source, /state: 'warning'/u)
  assert.match(source, /state: 'error'/u)
  assert.match(source, /state: 'done'/u)
  assert.doesNotMatch(source, /renderRuntimeBadge|dadp-runtime-|IconLoadingOutlineRegular|dadp-leadSpin/u)
  assert.match(source, /inject: \[.*'uiSession', 'uiSession\.sessionStatus'\]/u)
})

test('project/task menus include workbench edit links but no redundant open-session item', () => {
  assert.match(source, /edit-project/u)
  assert.match(source, /edit-task/u)
  assert.doesNotMatch(source, /key: 'open-session'/u)
  assert.match(source, /ctx\.uiWorkspace\.openSession\(task\.sessionId\)/u)
  assert.match(source, /layout\.selectPanel\(PANEL_ID\)/u)
  assert.match(source, /WORKBENCH_TARGET_EVENT/u)
  assert.match(source, /pendingWorkbenchTarget/u)
  assert.match(source, /openWorkbench\(\{ kind: 'project', id: project\.id \}\)/u)
  assert.match(source, /openWorkbench\(\{ kind: 'task', id: task\.id \}\)/u)
})

test('runtime StateDot takes over the task leading slot; task status returns when idle', () => {
  assert.match(source, /const renderTaskLeadGlyph = \(status, statusMeta, runtime\) =>/u)
  assert.match(source, /if \(runtime !== null\) return h\(StateDot, \{ state: runtime\.state \}\)/u)
  assert.match(source, /return h\(statusMeta\.icon, \{ status, 'aria-hidden': true \}\)/u)
  assert.match(source, /const runtime = sessionId === null \? null : runtimeOf\(sessionId\)/u)
  assert.match(source, /renderTaskLeadGlyph\(status, statusMeta, runtime\)/u)
  assert.match(source, /会话\$\{runtime\.label\}（任务状态：\$\{statusMeta\.label\}）/u)
  assert.equal((source.match(/renderTaskLeadGlyph\(status, statusMeta, runtime\)/gu) ?? []).length, 3)
})

test('project session has no idle icon but keeps runtime StateDot; unassigned sessions also show StateDot', () => {
  assert.match(source, /const runtime = mainSessionId === null \? null : runtimeOf\(mainSessionId\)/u)
  assert.match(source, /const runtime = runtimeOf\(sessionId\)/u)
  assert.match(source, /runtime === null \? null : h\(StateDot, \{ state: runtime\.state \}\)/u)
  const rowStart = source.indexOf('const renderMainConversation =')
  const rowEnd = source.indexOf('const renderSubtask =', rowStart)
  assert.ok(rowStart >= 0 && rowEnd > rowStart, 'project session renderer not found')
  assert.doesNotMatch(source.slice(rowStart, rowEnd), /IconNewChatOutlineRegular/u)
  assert.equal((source.match(/h\(StateDot, \{ state: runtime\.state \}\)/gu) ?? []).length, 3)
  assert.match(source, /runtime === null \? null : h\('span', \{ className: 'dadp-srOnly' \}, runtime\.label\)/u)
  assert.match(source, /等待审批/u)
  assert.match(source, /completionUnread/u)
  assert.doesNotMatch(source, /renderRuntimeBadge|className: 'dadp-runtime/u)
})

test('row menu placement measures the rendered menu instead of fixed height guesses', () => {
  assert.match(source, /useLayoutEffect\(/u)
  assert.match(source, /rowMenu\.measured === true/u)
  assert.match(source, /const placed = anchorPoint\.type === 'rect'/u)
  assert.match(source, /maxHeight: typeof rowMenu\.maxHeight === 'number'/u)
  assert.match(source, /overflow-y:auto;overscroll-behavior:contain/u)
  assert.doesNotMatch(source, /estimatedHeight/u)
})

test('task menus can pin/unpin to the shared 置顶区 and open-task bridge exists', () => {
  assert.match(source, /action: pinned \? 'unpinTask' : 'pinTask'/u)
  assert.match(source, /pinned \? '从置顶区移除' : '添加到置顶区'/u)
  assert.match(source, /dsh-ai-desk:open-task/u)
  assert.match(source, /if \(typeof taskId !== 'string'\) return/u)
})

test('task session menu is state-simple: bound shows only unlink, unbound shows only choose', () => {
  assert.match(source, /if \(hasSession\) \{\s*\/\/ Bound: only offer unlink here/u)
  const boundStart = source.indexOf('if (hasSession) {\n            // Bound:')
  const boundEnd = source.indexOf('} else {', boundStart)
  assert.ok(boundStart >= 0 && boundEnd > boundStart, 'bound/unbound session menu branch not found')
  const boundBlock = source.slice(boundStart, boundEnd)
  const unboundBlock = source.slice(boundEnd, source.indexOf('\n          }\n', boundEnd))
  assert.match(boundBlock, /key: 'unlink'/u)
  assert.match(boundBlock, /'解除会话关联'/u)
  assert.doesNotMatch(boundBlock, /key: 'new-session'|key: 'choose-session'/u)
  assert.doesNotMatch(unboundBlock, /key: 'new-session'/u)
  assert.match(unboundBlock, /key: 'choose-session'/u)
  assert.match(unboundBlock, /'绑定已有会话'/u)
  assert.doesNotMatch(source, /更换会话…|更换为其他会话…/u)
})

test('a newly created task is locally selected until the main-view session changes', () => {
  assert.match(source, /const \[selectedTaskId, setSelectedTaskId\] = useState\(null\)/u)
  assert.match(source, /const highlightedTaskId = selectedTaskId !== null && tasks\.some\(\(task\) => task\.id === selectedTaskId\)/u)
  assert.match(source, /const selectedSessionId = highlightedTaskId === null \? currentSessionId : undefined/u)
  assert.match(source, /useEffect\(\(\) => \{ setSelectedTaskId\(null\) \}, \[currentSessionId\]\)/u)
  assert.match(source, /payload\.action === 'createTask' \|\| payload\.action === 'createSubtask'/u)
  assert.match(source, /const created = payloadResult\.state\.tasks\.find\(\(task\) => !knownTaskIds\.has\(task\.id\)\)/u)
  assert.match(source, /if \(created !== undefined\) \{\s+setSelectedTaskId\(created\.id\)/u)
  assert.match(source, /task\.id === highlightedTaskId/u)
  assert.match(source, /const openTaskSession = \(task\) => \{[\s\S]{0,400}setSelectedTaskId\(null\)/u)
})

test('new task creation enters its new-session composer; blank draft sessions still read as unbound', () => {
  assert.match(source, /void createNewSession\(created\)/u)
  assert.match(source, /const hasSession = typeof task\.sessionId === 'string' && task\.sessionId !== ''\s*&& sessions\[task\.sessionId\]\?\.blank !== true/u)
  assert.match(source, /task\.sessionId === null \|\| sessions\[task\.sessionId\]\?\.blank === true/u)
})


test('workbench is a persistent project-document view with default task selection', () => {
  assert.match(source, /const WORKBENCH_SELECTION_KEY = 'dsh\.aiDesk\.workbenchSelection'/u)
  assert.match(source, /function readWorkbenchSelection\(/u)
  assert.match(source, /function writeWorkbenchSelection\(/u)
  assert.match(source, /const \[view, setView\] = useState\(null\)/u)
  assert.match(source, /const \[searchQuery, setSearchQuery\] = useState\(''\)/u)
  assert.match(source, /className: 'dadw-app'/u)
  assert.match(source, /className: 'dadw-nav'/u)
  assert.match(source, /className: 'dadw-editor'/u)
  assert.match(source, /dadw-taskItemOpen/u)
  assert.match(source, /dadw-projectActive/u)
  assert.match(source, /placeholder: '搜索项目或任务'/u)
  assert.match(source, /const sessionTask = tasks\.find\(\(task\) => task\.sessionId === currentSessionId\)/u)
  assert.match(source, /const stored = readWorkbenchSelection\(\)/u)
  assert.match(source, /writeWorkbenchSelection\(next\)/u)
  assert.match(source, /const currentProject = view === null/u)
  assert.match(source, /currentTask\.projectId\) \?\? null\)/u)
  assert.doesNotMatch(source, /renderOverview/u)
  assert.doesNotMatch(source, /view\.kind === 'home'/u)
})

test('workbench uses a dark project rail, a project document, and right-side cards (no top/bottom split)', () => {
  for (const marker of [
    'const renderSidebar = () =>',
    'const renderTaskBody = (task) =>',
    'const renderTaskItem = (task) =>',
    'const renderProjectDocument = (project) =>',
    'const renderRightRail = () =>',
    'dadw-nav', 'dadw-project', 'dadw-docSection', 'dadw-taskList', 'dadw-taskToggle',
    'dadw-aside', 'dadw-sideCard', 'dadw-focusRow', 'dadw-ring', 'dadw-outline',
  ]) assert.ok(source.includes(marker), 'new workbench marker missing: ' + marker)
  for (const removed of ['WORKBENCH_SPLIT_KEY', 'readWorkbenchSplit', 'writeWorkbenchSplit', 'dadw-topPane', 'dadw-splitter', 'workAreaRef', 'splitRatio'])
    assert.ok(!source.includes(removed), 'old split workbench marker still exists: ' + removed)
  assert.match(source, /className: 'dadw-app' \+ \(currentProject === null \? ' dadw-appEmpty' : ''\)/u)
  assert.match(source, /className: 'dadw-mobileProject'/u)
})

test('workbench has light and dark palettes auto-switched by DSH body[data-ds-dark-theme]', () => {
  const cssStart = source.indexOf('const WORKBENCH_CSS = `')
  const cssEnd = source.indexOf('const PROJECTS_CSS = `', cssStart)
  const css = source.slice(cssStart, cssEnd)
  assert.match(css, /\.dadw-root\{--dw-bg:#edf1f6;--dw-panel:#fff;--dw-ink:#0e1c2f/u)
  assert.match(css, /body\[data-ds-dark-theme\] \.dadw-root\{--dw-bg:#0f1724;--dw-nav-bg:/u)
  assert.ok(css.includes('--dw-panel:#142131;--dw-ink:#e8f1fd;'))
  const darkStart = css.indexOf('body[data-ds-dark-theme] .dadw-root{')
  const darkBlock = css.slice(darkStart, css.indexOf('\n', darkStart))
  for (const token of ['--dw-bg', '--dw-nav-bg', '--dw-panel', '--dw-ink', '--dw-muted', '--dw-line', '--dw-blue', '--dw-blue-soft', '--dw-field-bg', '--dw-stage', '--dw-ring-track'])
    assert.ok(darkBlock.includes(token + ':'), 'dark palette token missing: ' + token)
  assert.match(css, /\.dadw-doc\{[^}\n]*background:var\(--dw-stage\)/u)
  assert.match(css, /\.dadw-nav\{[^}\n]*background:var\(--dw-nav-bg\)/u)
  assert.match(css, /\.dadw-root ::selection\{background:var\(--dw-selection\)\}/u)
  assert.match(css, /\.dadw-primary\{[^}\n]*background:var\(--dw-primary-bg\)/u)
  assert.match(css, /-webkit-font-smoothing:antialiased;color-scheme:light\}/u)
  assert.match(darkBlock, /;color-scheme:dark\}/u)
  assert.match(source, /var\(--dw-ring-track\)/u)
  assert.doesNotMatch(css, /prefers-color-scheme/u)
})

test('workbench project background is a clickable per-project disclosure with an aria-expanded header', () => {
  assert.match(source, /const WORKBENCH_CONTEXT_COLLAPSED_KEY = 'dsh\.aiDesk\.workbenchCollapsedContext'/u)
  assert.match(source, /const \[collapsedContextProjects, setCollapsedContextProjects\] = useState\(\(\) => readIdSet\(WORKBENCH_CONTEXT_COLLAPSED_KEY\)\)/u)
  assert.match(source, /const contextCollapsed = collapsedContextProjects\.has\(project\.id\)/u)
  assert.match(source, /className: 'dadw-sectToggle'/u)
  assert.match(source, /'aria-expanded': !contextCollapsed/u)
  assert.match(source, /'aria-controls': 'dadw-project-context-' \+ project\.id/u)
  assert.match(source, /hidden: contextCollapsed/u)
  assert.match(source, /persistIdSet\(WORKBENCH_CONTEXT_COLLAPSED_KEY, next\)/u)
  assert.match(source, /const toggleContextCollapsed = \(projectId\) => \{/u)
})

test('workbench project rail and right rail can be resized by pointer and keyboard with clipped persisted widths', () => {
  for (const key of ['WORKBENCH_NAV_WIDTH_KEY', 'WORKBENCH_ASIDE_WIDTH_KEY', 'WORKBENCH_NAV_WIDTH_MIN', 'WORKBENCH_ASIDE_WIDTH_MIN', 'WORKBENCH_NAV_WIDTH_DEFAULT', 'WORKBENCH_ASIDE_WIDTH_DEFAULT'])
    assert.ok(source.includes(key), 'resize constant missing: ' + key)
  assert.match(source, /function readWorkbenchWidth\(key, min, max, fallback\)/u)
  assert.match(source, /function writeWorkbenchWidth\(key, value\)/u)
  assert.match(source, /const \[navWidth, setNavWidth\] = useState\(\(\) => readWorkbenchWidth\(/u)
  assert.match(source, /const \[asideWidth, setAsideWidth\] = useState\(\(\) => readWorkbenchWidth\(/u)
  assert.match(source, /const \[resizingColumn, setResizingColumn\] = useState\(null\)/u)
  assert.match(source, /const beginWorkbenchColumnResize = \(column\) => \(event\) => \{/u)
  assert.match(source, /window\.addEventListener\('pointermove', onMove\)/u)
  assert.match(source, /document\.body\.style\.cursor = 'col-resize'/u)
  assert.match(source, /const onWorkbenchColumnKeyDown = \(column\) => \(event\) => \{/u)
  assert.match(source, /const renderColumnResizer = \(column, width\) => \{/u)
  assert.match(source, /'aria-orientation': 'vertical'/u)
  assert.match(source, /'aria-valuenow': width/u)
  assert.match(source, /renderColumnResizer\('nav', navWidth\)/u)
  assert.match(source, /renderColumnResizer\('aside', asideWidth\)/u)
  assert.match(source, /'--dw-nav-width': navWidth \+ 'px', '--dw-aside-width': asideWidth \+ 'px'/u)
  assert.match(source, /grid-template-columns:var\(--dw-nav-width,250px\) minmax\(0,1fr\) var\(--dw-aside-width,332px\)/u)
  assert.match(source, /\.dadw-colResizer\{position:absolute;[^}\n]*cursor:col-resize/u)
  assert.match(source, /onDoubleClick: \(\) => resetWorkbenchColumn\(column\)/u)
})

test('ProjectsSection does not reference WorkbenchView-only selection state', () => {
  const projectsStart = source.indexOf('    function ProjectsSection(')
  const projectsEnd = source.indexOf('    /**\n     * Mount the 项目区 block', projectsStart)
  const workbenchStart = source.indexOf('    function WorkbenchView(')
  assert.ok(projectsStart >= 0 && projectsEnd > projectsStart && workbenchStart > projectsEnd)
  const projectsBlock = source.slice(projectsStart, projectsEnd)
  const workbenchBlock = source.slice(workbenchStart)
  assert.doesNotMatch(projectsBlock, /if \(view === null\) return/u)
  assert.doesNotMatch(projectsBlock, /\beditorRef\b|\bnavListRef\b/u)
  assert.match(workbenchBlock, /Switching selection should show the top of the editor/u)
  assert.match(workbenchBlock, /editorRef\.current\.scrollTop = 0/u)
})

test('project main conversation uses mainSessionId, project-only draft, and a first child row', () => {
  assert.match(source, /function buildProjectDraftPrompt\(project\)/u)
  assert.match(source, /action: 'linkMainSession'/u)
  assert.match(source, /const renderMainConversation = \(project\) =>/u)
  assert.match(source, /children\.push\(renderMainConversation\(project\)\)/u)
  assert.match(source, /'开始项目会话' : '打开项目会话'/u)
  assert.match(source, /project\.mainSessionId/u)
  const start = source.indexOf('function buildProjectDraftPrompt(project)')
  const block = source.slice(start, source.indexOf('function TaskStatusIcon', start))
  assert.doesNotMatch(block, /task\.goal|task\.context|task\.acceptance|task\.title/u)
})

test('linkedSessionIds also excludes the project main conversation from 未归属会话', () => {
  const block = source.slice(source.indexOf('const linkedSessionIds = new Set()'), source.indexOf('const subtasksByParent = new Map()'))
  assert.match(block, /project\.mainSessionId/u)
  assert.match(block, /linkedSessionIds\.add\(project\.mainSessionId\)/u)
})

test('project document has editable title, context, task filters and B-style right rail cards', () => {
  for (const marker of [
    'dadw-projectHead', 'dadw-projectTitle', 'dadw-docSection', 'dadw-contextInput',
    'dadw-contextMeta', 'dadw-taskFilters', 'dadw-taskItem', 'dadw-aside', 'dadw-sideCard',
    'dadw-ring', 'dadw-linkDanger',
  ]) assert.ok(source.includes(marker), 'project document marker missing: ' + marker)
  assert.match(source, /const \[projectNameDraft, setProjectNameDraft\] = useState\(''\)/u)
  assert.match(source, /const projectNameDirty = projectNameDraft\.trim\(\) !== project\.name/u)
  assert.match(source, /value: projectNameDraft/u)
  assert.match(source, /disabled: busy \|\| projectDraft === \(project\.context \?\? ''\)/u)
  assert.match(source, /projectDraft\.length === 0 \? '未填写' : projectDraft\.length \+ ' 字符'/u)
  assert.match(source, /名称不能为空/u)
})

test('workbench task selection prepares its owner project background and name for the same document', () => {
  assert.match(source, /const owner = projects\.find\(\(project\) => project\.id === task\.projectId\)/u)
  assert.match(source, /setProjectDraft\(owner\?\.context \?\? ''\)/u)
  assert.match(source, /setProjectNameDraft\(owner\?\.name \?\? ''\)/u)
  assert.match(source, /setProjectNameDraft\(project\.name\)/u)
  assert.match(source, /if \(isOpen\) \{ if \(currentProject !== null\) openProject\(currentProject\) \}/u)
})

test('task accordion body edits goal/context/acceptance and keeps session, move and delete actions', () => {
  const start = source.indexOf('      const renderTaskBody = (task) => {')
  const end = source.indexOf('      const renderTaskItem = (task) => {', start)
  assert.ok(start >= 0 && end > start, 'renderTaskBody block not found')
  const taskRender = source.slice(start, end)
  assert.doesNotMatch(taskRender, /dadw-editorHead|dadw-statusPicker|dadw-statusOption/u)
  assert.doesNotMatch(taskRender, /TASK_STATUS_ORDER\.map/u)
  assert.doesNotMatch(source, /const changeTaskStatus = async/u)
  for (const label of ['任务目标', '任务上下文', '验收标准', '保存任务上下文', '绑定会话', '打开会话', '所属项目'])
    assert.ok(taskRender.includes(label), 'task accordion label missing: ' + label)
  assert.match(source, /aria-expanded': isOpen/u)
  assert.match(source, /onClick: \(\) => \{\n\s+if \(isOpen\) \{ if \(currentProject !== null\) openProject\(currentProject\) \}\n\s+else openTask\(task\)\n\s+\}/u)
})

test('workbench right rail can open or create the project-level session', () => {
  assert.match(source, /const createProjectSession = async \(project\) => \{/u)
  assert.match(source, /const sessionId = await ctx\.sessions\.create\(\{ workspaceId: workspace\.workspaceId \}\)/u)
  assert.match(source, /prompt: buildProjectDraftPrompt\(project\)/u)
  assert.match(source, /action: 'linkMainSession', projectId: project\.id, sessionId/u)
  assert.match(source, /className: 'dadw-sideCard dadw-sessionCard'/u)
  assert.match(source, /if \(parentSessionId !== null\) ctx\.uiWorkspace\.openSession\(parentSessionId\)\n\s+else void createProjectSession\(project\)/u)
  assert.match(source, /h\(IconNewChatOutlineRegular, \{ size: 17 \}\)/u)
})
