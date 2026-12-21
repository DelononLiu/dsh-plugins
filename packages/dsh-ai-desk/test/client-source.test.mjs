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
  assert.equal((source.match(/renderTaskLeadGlyph\(status, statusMeta, runtime\)/gu) ?? []).length, 4)
})

test('project session is the focus-view icon entry (idle chat icon, runtime StateDot); unassigned sessions show StateDot', () => {
  assert.match(source, /const runtime = mainSessionId === null \? null : runtimeOf\(mainSessionId\)/u)
  assert.match(source, /const runtime = runtimeOf\(sessionId\)/u)
  assert.match(source, /runtime === null \? h\(IconNewChatOutlineRegular, \{ size: 16 \}\) : h\(StateDot, \{ state: runtime\.state \}\)/u)
  const rowStart = source.indexOf('const renderMainConversation =')
  const rowEnd = source.indexOf('const renderSubtask =', rowStart)
  assert.ok(rowStart >= 0 && rowEnd > rowStart, 'project session renderer not found')
  assert.match(source.slice(rowStart, rowEnd), /IconNewChatOutlineRegular/u)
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


test('workbench is a persistent master-detail view with default task selection', () => {
  assert.match(source, /const WORKBENCH_SELECTION_KEY = 'dsh\.aiDesk\.workbenchSelection'/u)
  assert.match(source, /function readWorkbenchSelection\(/u)
  assert.match(source, /function writeWorkbenchSelection\(/u)
  assert.match(source, /const \[view, setView\] = useState\(null\)/u)
  assert.match(source, /const \[searchQuery, setSearchQuery\] = useState\(''\)/u)
  assert.match(source, /className: 'dadw-work'/u)
  assert.match(source, /className: 'dadw-nav'/u)
  assert.match(source, /className: 'dadw-editor'/u)
  assert.match(source, /dadw-navTaskSelected/u)
  assert.match(source, /placeholder: '搜索项目或任务'/u)
  assert.match(source, /const sessionTask = tasks\.find\(\(task\) => task\.sessionId === currentSessionId\)/u)
  assert.match(source, /const stored = readWorkbenchSelection\(\)/u)
  assert.match(source, /writeWorkbenchSelection\(next\)/u)
  assert.doesNotMatch(source, /renderOverview/u)
  assert.doesNotMatch(source, /view\.kind === 'home'/u)
})


test('workbench uses a resizable top list / bottom editor stack', () => {
  assert.match(source, /const WORKBENCH_SPLIT_KEY = 'dsh\.aiDesk\.workbenchSplit'/u)
  assert.match(source, /function readWorkbenchSplit\(/u)
  assert.match(source, /function writeWorkbenchSplit\(/u)
  assert.match(source, /const \[splitRatio, setSplitRatio\] = useState\(\(\) => readWorkbenchSplit\(\)\)/u)
  assert.match(source, /className: 'dadw-topPane'/u)
  assert.match(source, /className: 'dadw-splitter'/u)
  assert.match(source, /'aria-orientation': 'horizontal'/u)
  assert.match(source, /onPointerDown: beginWorkbenchSplitDrag/u)
  assert.match(source, /onKeyDown: onWorkbenchSplitKeyDown/u)
  assert.match(source, /window\.addEventListener\('pointermove', onMove\)/u)
  assert.match(source, /flexBasis: \(splitRatio \* 100\)\.toFixed\(2\) \+ '%'/u)
  assert.match(source, /\.dadw-work\{display:flex;flex:1;flex-direction:column/u)
  assert.doesNotMatch(source, /\.dadw-work\{display:grid;flex:1;grid-template-columns:286px/u)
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
  assert.match(source, /renderMainConversation\(project\),/u)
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

test('project editor has a focused header, context area, task stats and structured danger section', () => {
  for (const marker of [
    'dadw-projectHead',
    'dadw-projectKind',
    'dadw-projectProgressBlock',
    'dadw-projectLayout',
    'dadw-projectContextInput',
    'dadw-projectCharCount',
    'dadw-projectCounts',
    'dadw-projectSummary',
    'dadw-projectDanger',
  ]) assert.ok(source.includes(marker), 'project editor marker missing: ' + marker)
  assert.match(source, /const dirtyContext = projectDraft !== \(project\.context \?\? ''\)/u)
  assert.match(source, /disabled: busy \|\| !dirtyContext/u)
  assert.match(source, /projectDraft\.length === 0 \? '未填写'/u)
  assert.match(source, /名称不能为空/u)
})

test('task editor skips the redundant breadcrumb, display title and three-status control row', () => {
  const start = source.indexOf('      const renderTask = (task) => {')
  const end = source.indexOf('      if (loading) {', start)
  assert.ok(start >= 0 && end > start, 'renderTask block not found')
  const taskRender = source.slice(start, end)
  assert.doesNotMatch(taskRender, /dadw-editorHead|dadw-statusPicker|dadw-statusOption/u)
  assert.doesNotMatch(taskRender, /TASK_STATUS_ORDER\.map/u)
  assert.doesNotMatch(source, /const changeTaskStatus = async/u)
  assert.match(taskRender, /'任务名称'/u)
  assert.match(taskRender, /'任务目标'/u)
  assert.match(taskRender, /'验收标准'/u)
  assert.match(taskRender, /'保存任务上下文'/u)
  assert.match(taskRender, /'绑定会话'/u)
})


test('项目区 follows the current task project and switches the viewed project without changing session', () => {
  assert.match(source, /const VIEWED_PROJECT_KEY = 'dsh\.aiDesk\.viewedProjectId'/u)
  assert.match(source, /const \[viewedProjectId, setViewedProjectId\] = useState\(\(\) => readViewedProject\(\)\)/u)
  assert.match(source, /const currentSessionTask = currentSessionId === undefined/u)
  assert.match(source, /const focusedTask = highlightedTaskId !== null/u)
  assert.match(source, /if \(focusedTask\.projectId === viewedProjectId\) return/u)
  assert.match(source, /setViewedProjectId\(focusedTask\.projectId\)\n\s+persistViewedProject\(focusedTask\.projectId\)/u)
  assert.match(source, /const selectViewedProject = \(projectId\) => \{\n\s+setViewedProjectId\(projectId\)\n\s+persistViewedProject\(projectId\)\n\s+\}/u)
  assert.match(source, /onChange: \(event\) => selectViewedProject\(event\.target\.value\)/u)
  assert.match(source, /'切换项目区显示的项目（不切换当前会话）'/u)
})

test('focus view has a pinned current task, active membership from runtime, and visible collapsed counts', () => {
  assert.match(source, /const renderPinnedCurrentTask = \(task\) =>/u)
  assert.match(source, /body\.push\(renderPinnedCurrentTask\(focusedTask\)\)/u)
  assert.match(source, /const taskNodeIsActive = \(task\) => \{/u)
  assert.match(source, /taskStatusOf\(task\) === 'doing'/u)
  assert.match(source, /runtime\?\.kind === 'running' \|\| runtime\?\.kind === 'pending'/u)
  assert.match(source, /const rootIsActive = \(root\) => taskNodeIsActive\(root\) \|\| childrenOfTask\(root\)\.some\(taskNodeIsActive\)/u)
  assert.match(source, /const groupOfRoot = \(root\) => rootIsActive\(root\) \? 'active' : taskStatusOf\(root\) === 'done' \? 'done' : 'todo'/u)
  assert.match(source, /addGroup\('active', '进行中', groups\.active\)/u)
  assert.match(source, /addGroup\('todo', '待办', groups\.todo\)/u)
  assert.match(source, /addGroup\('done', '已完成', groups\.done\)/u)
  assert.match(source, /className: 'dadp-groupCount'/u)
  assert.match(source, /'aria-expanded': open/u)
  assert.match(source, /toggleExpandedTodo\(project\.id\)/u)
  assert.match(source, /toggleExpandedDone\(project\.id\)/u)
})

test('selecting or creating a todo/done task auto expands its group and viewed project', () => {
  assert.match(source, /const EXPANDED_TODO_KEY = 'dsh\.aiDesk\.expandedTodoProjects'/u)
  assert.match(source, /const EXPANDED_DONE_KEY = 'dsh\.aiDesk\.expandedDoneProjects'/u)
  const expandStart = source.indexOf('// Selecting/creating a task in 待办 or 已完成 must reveal its native group.')
  const expandBlock = source.slice(expandStart, expandStart + 1500)
  assert.match(expandBlock, /focusedGroup === 'todo'/u)
  assert.match(expandBlock, /focusedGroup === 'done'/u)
  assert.match(expandBlock, /setExpandedTodoProjects/u)
  assert.match(expandBlock, /setExpandedDoneProjects/u)
  assert.match(source, /\[focusedTaskId, focusedGroup, focusedRootProjectId\]/u)
})

test('focused project switcher renders main-conversation button with tooltip/aria and still supports group actions', () => {
  assert.match(source, /const renderProjectSwitcher = \(project\) =>/u)
  assert.match(source, /className: 'dadp-iconBtn dadp-mainConversationBtn'/u)
  assert.match(source, /title: label,\n\s+'aria-label': label,/u)
  assert.match(source, /开始项目「\$\{project\.name\}」的项目会话/u)
  assert.match(source, /openRowMenu\(event, 'project', project\.id, project\.name\)/u)
  assert.match(source, /beginNewTask\(project\.id\)/u)
  assert.match(source, /renderProjectSwitcher\(viewedProject\)/u)
})

test('project search still spans all projects after focus view change', () => {
  assert.match(source, /if \(searchActive\) \{\n\s+for \(const project of viewableProjects\) \{\n\s+const node = renderProject\(project, searchText\)/u)
  assert.match(source, /if \(search !== null\) return true/u)
})
