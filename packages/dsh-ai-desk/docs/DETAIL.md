# dsh-ai-desk · 当前范围

## 已做

- 左侧栏 `sidebar.panellist` 顶层入口：工作台（`id: ai-desk`、`order: -100`）。
- `main` 插槽的工作台页面（`key: ai-desk`）：**A 配色 × B 文档结构的三栏工作台**（不再是上下分区/可拖分隔条，无独立总览/项目详情/任务详情页）。
- **`handoff` 模型工具（进入上下文）**：Host `index.js` 通过 `ctx.tools.register` 注册 `handoff`（`inject` 为 `webServer` + `tools` + `sessionController`）；不再注册 `/handoff` 斜杠命令。`src/handoff.js` 的 `resolveHandoffTarget` 按任务标题（可带 `#`）/ 任务 id / `项目 / 任务` 解析目标；`createHandoffTool` 校验参数并经 `ctx.sessionController.prompt({...,mode:'queue'})` 发给目标任务的 `sessionId`，发送并回显 `【任务交接】` 交接单（`from` 取当前会话绑定的任务，`to` 是目标任务标题，`内容` 是 content）；未绑定/同名/自指/投递失败抛出错误。tool call + result 进当前模型上下文；不写 state、暂不记 handoff 收件箱；需完整重启 host 加载。
- **工作台**（`WorkbenchPage` -> `WorkbenchView`，`main` slot）
  - 读 `/api/dsh-ai-desk/state`；写 `/action`；同时监听/派发 `window` event `dsh-ai-desk:state-changed`；订阅 `sessions.list` 与 `workspaces.list`。不切官方主视图、不打开会话（「打开会话」/项目会话按钮显式打开）。
  - 选择：`view` 为 `null | {kind: 'task'|'project', id}`。state 至少加载一次后，无有效选择则按「当前主视图会话对应的任务 → 上次选择（`localStorage` `dsh.aiDesk.workbenchSelection`）→ 第一个任务 → 第一个项目」选一个；失效/被删的选择同样回退。`currentProject` 由 view 派生：project 直接取项目，task 取所属项目，因此同一项目文档始终可见。`openTask` / `openProject` 写选择并准备草稿；全局 `nameDraft` 是任务名，`projectNameDraft` 是项目名（两个独立 draft）。
  - 布局 `.dadw-app`（`250px minmax(0,1fr) 332px`）：`.dadw-nav`（A 的深蓝项目导航）+ `.dadw-doc`（项目文档）+ `.dadw-aside`（右侧卡片）；≤1220px 缩窄，≤1080px 隐藏右栏，≤860px 隐藏左栏并显示 `.dadw-mobileProject` select。`WORKBENCH_CSS` 的 `--dw-*` 变量直接采用 A 的冷蓝/深蓝/白配色，B 的文档结构（衬线项目标题、01/02 分节、右栏 ON THE DESK/项目会话/任务进度/CONTENTS）沿用但配色全部落回 A 色板。旧 `WORKBENCH_SPLIT_KEY`、`readWorkbenchSplit`/`writeWorkbenchSplit`、`splitRatio`/`workAreaRef`、`dadw-topPane`、`dadw-splitter` 已删除。
  - 左栏 `renderSidebar`：品牌（`t('page.heading')` + `PERSONAL AI DESK`）、搜索（`searchQuery`，过滤左侧项目 — 项目名或任务名命中，同时过滤当前项目任务；`Esc` 清空）、项目列表（A 风格 glyph/完成比率/进行中数量/live 点）、底部新建项目输入 + `新建`（`addProject`）。项目行 `openProject`；`aria-current` 使选择滚动到可见。`navProjects` 在搜索下为空时显示「没有匹配的项目」。
  - 中间 `renderProjectDocument`：顶部 `.dadw-docTop` 的 `PROJECT NOTE`/编号 + `＋ 新建任务`（`newTaskProjectId` 显示输入框，回车 `createTask` 随后 `openTask`）；项目标题输入（`projectNameDraft`，回车/保存名称，空名 `.dadw-validation`「名称不能为空」）；meta 行已完成/进行中；`01 项目背景与约定` 是 `.dadw-contextInput` textarea（字符数/未改动时禁用保存，`setProjectContext`）；`02 任务` 是 `.dadw-taskFilters`（全部/待办/进行中/已完成 + 本项目的 counts）和任务手风琴。搜索或状态筛选只过滤任务行，不改变当前选择。
  - 任务手风琴 `renderTaskItem` + `renderTaskBody`：`orderedProjectTasks` 把根任务及其子任务按原顺序列出（子任务 `.dadw-taskItemSub` 缩进）；每项 `.dadw-taskToggle` `aria-expanded`，当前选中项 `.dadw-taskItemOpen`；点击已开的收起为 `openProject`，点其它 `openTask`。展开后 `renderTaskBody` 直接改任务名称 + `goal`/`context`/`acceptance`（`setTaskContext`，`保存任务上下文`），`绑定会话`（已有非 blank 会话显示标题 + 打开会话），根任务的 `所属项目` 移动（`moveTask`，成功后刷新新的项目 draft），`删除任务…`/`删除子任务…`。状态显示仍是任务行上的 `TASK_STATUS_META` 图标/文案；状态切换仍由项目区任务菜单的「下一步」和侧栏菜单，不在工作台新增三态按钮行。`noSession` 使用原 `task.sessionId === null || sessions[task.sessionId]?.blank === true` 语义。
  - 右栏 `renderRightRail`：`ON THE DESK`（`focusTask = currentTask ?? 第一个 doing ?? 第一个 todo ?? 第一项`，`查看 →` 打开该任务）；`项目会话` 按钮（有 mainSessionId 时 `uiWorkspace.openSession`，没有则 `createProjectSession`：选当前 workspace → `ctx.sessions.create` → `openSession` → 项目草稿 `buildProjectDraftPrompt`（仅项目名/背景，无 task 字段）→ `linkMainSession`，与侧栏同一语义）；`任务进度` `.dadw-ring`（conic-gradient 百分数 + 待办/进行中计数）；`CONTENTS`（`orderedProjectTasks` 目录，点一项 `openTask`）；底部 `删除项目…` 走确认弹窗。
  - 字段仍然手动保存：项目背景 `setProjectContext`、项目名 `renameProject`、任务名 `renameTask`、任务上下文 `setTaskContext`。notice/error 显示在中心文档顶部；删除仍 `deleteTarget` 模态（Esc/遮罩取消）。`newTaskProjectId` 内联创建、`moveCurrentTask`、`addProject` 等沿用原 store action。旧的「项目编辑器」专用样式/分栏和 `.dadw-topbar` stats 不在当前 DOM。
- **项目区**：插在官方 `工作区` 浏览器之前（`data-dsh-ai-desk-projects`）。
  - 树：项目 → 任务 →（可选）子任务；每个任务/子任务最多绑一个 `sessionId`，**不单独渲染会话行**。工作区仍由 `session.cwd` 派生，但任务/子任务名字后不显示工作区（避免噪声；选会话下拉里还用 `workspaceOf` 标注）。
  - 图标/交互对齐官方工作区：项目行叠层 `IconLayersOutlineRegular`；任务/子任务行左侧是**自绘 16px 圆角方框状态图标**：待办灰色空框、进行中蓝色空框（10% 蓝色底）、已完成绿色实心方框 + 白勾；有子任务的根任务 hover 行首换成官方 `IconTriangleRightFillRegular`（16px lead 槽、展开时 rotate 90°），只有这个箭头负责展开/收起子任务。任务状态用 `⋯` 菜单的单个「下一步」动作切换：待办→标记为进行中、进行中→标记为已完成、已完成→重新打开（待办）；默认 todo。
  - 点击项目行整行展开/收起任务；点击任务/子任务行其余区域直接打开它绑定的会话（`ctx.uiWorkspace.openSession`），没有会话就打开选择框。右侧操作区默认隐藏，hover / 键盘 focus 才显示：项目 `⋯` + 新建任务、任务 `⋯` + 新建子任务、子任务 `⋯`。
  - 拖动排序：根任务在同项目内、子任务在同一 `parentTaskId` 下可拖动重排；行 `draggable`（button/input 上按下不启动）。预览复用官方 `useRowDragPreview('dadp-dragPreview', DRAG_PREVIEW_PROPERTIES)`（同一克隆拖动图、inherited sidebar vars；克隆包在 `data-dsh-ai-desk-projects` 里共用本区样式）。`dadp-dragging` 降透明度；合法目标按指针上半/下半显示 `dadp-dropBefore` / `dadp-dropAfter`，CSS 用官方会话行的「行首小三角 + 2px 业务蓝线」标记。拖拽中在 document 层 `dragover`/`drop` preventDefault 接受拖动（官方 `useNativeDragAcceptance` 同款）；onDragEnd 无有效目标则取消、有待提交的最后合法目标则提交；drop 调 `reorderTask`。跨项目/跨父级/根↔子任务不更新目标，不动 projectId/parentTaskId/sessionId/status。
  - 项目行名字后保留 `.dadp-resting` 的 `.dadp-progress`：`已完成 / 总数`（统计项目下全部任务节点，含子任务；无任务 `0/0`），hover 时让位给动作按钮。
  - 新建/增加图标（用户选定）：新建项目 = `IconAppsAddOutlineRegular`；新建任务/子任务 = `IconListPenOutlineRegular`；选择会话 = `IconLinkOutlineRegular`。
  - 官方会话右键菜单的「关联到任务…」：走 `sidebar.workspaces.session.menu.item` slot；弹窗按项目列出任务和子任务（子任务缩进）。未关联的调 `linkSession`，已关联的调 `moveSession`（一步改绑，目标节点原有会话解除关联）。
  - 项目/任务折叠状态在 localStorage：`dsh.aiDesk.collapsedProjects` / `dsh.aiDesk.collapsedSubtasks`（子任务默认展开）。
  - 当前任务选中：从官方 `sessions.byId[*].retainedBy.mainView`（并按官方规则向上追溯 subagent/side 的 parentId）算当前会话；`sessionId` 等于当前会话的任务/子任务加 `.dadp-selected` 背景 + `aria-selected`（和官方 session 行同一个 hover token）。从任务打开、从工作区打开同一会话、切换会话，选中都会跟随。
  - 新建后的临时选中 + 自动进入新会话：`createTask` / `createSubtask` 成功后从新 state 里找出新 id 写入本地 `selectedTaskId`，并 `void createNewSession(created)` 自动打开它的 blank 草稿会话新会话输入页；`highlightedTaskId` 覆盖任务/子任务及未归属会话行的选中判断，避免旧会话仍高亮；`currentSessionId` 改变时 `selectedTaskId` 清空，回到会话驱动（blank 已 link 到 task.sessionId，所以该任务仍被当前会话选中）。仅存在组件 state，不持久化。
  - 搜索照官方工作区：标题栏默认只在「新建项目」左侧显示搜索图标按钮（`IconSearchOutlineRegular`）；点击展开为整条 32px 输入框（标题/新建按钮隐去、自动聚焦、placeholder「搜索项目/任务/会话」、右侧清空按钮），带 180ms 展开过渡。Esc/清空按钮清空并收起；无查询时点击外部收起，有查询时保留。筛选按项目/任务/子任务/会话标题即时进行，祖先自动展开；无匹配给出提示；只读当前快照，不请求后端。
- 未绑定任务点击 / 新建 task/subtask 成功后：选当前会话所在的 workspace（否则第一个）→ `sessions.create({workspaceId})` → `uiWorkspace.openSession(sessionId)` 打开官方新会话界面 → 用 `ctx.get('conversation').input.requestDraftInitialization(ctx.sessions.binding(sessionId), { prompt: buildTaskDraftPrompt(task, project), whenDraftExists: 'replace' })` 预填项目/任务上下文（不发送，等用户回车）→ `linkSession` 写 `task.sessionId`。**但 `sessions[id].blank === true` 的草稿会话按未绑定显示**：`renderRowMenu` 的 `hasSession` 要同时满足非空 id 且 summary 的 blank 不是 true，所以菜单仍是「绑定已有会话」（点击任务行本身就是新建并绑定，菜单不再有重复的「新建会话并绑定…」）；工作台任务详情也显示「还没有绑定会话」。`sessions.list` 订阅随首条消息更新使 blank 变 false 后，菜单才显示「解除会话关联」。自定义「新建会话」弹窗已删除；「绑定已有会话」仍走原 picker（非空白任务要先解除会话关联才会出现）。
- Host 状态接口 `/api/dsh-ai-desk/state`、`/api/dsh-ai-desk/action`；状态在 `$DSH_HOME/ai-desk/state.json`。
- 项目行 `⋯`：新建任务、重命名项目…、删除项目…；根任务行 `⋯`：新建子任务、重命名任务…、会话动作（未绑定：绑定已有会话；已绑定：解除会话关联）、移动到项目…、删除任务…；子任务行 `⋯`：重命名子任务…、会话动作（未绑定：绑定已有会话；已绑定：解除会话关联）、删除子任务…。
- 重命名/删除走弹窗：输入框自动全选、回车确认；删除有确认，项目删除级联其所有任务和子任务（会话、工作区不删）；根任务删除级联子任务；移动根任务会带子任务一起走，会话关联保留（`moveTask`）。
- 项目 / 任务 / 子任务行的 `onContextMenu` 打开和 `⋯` 同一个浮层（`rowMenu` 状态共用），位置锚定鼠标；键盘触发的 contextmenu（clientX/clientY 为 0）回退到行内位置；`preventDefault` 阻止浏览器菜单，且不触发左键行为。菜单打开后存下锚点（按钮 rect 或鼠标点），`useLayoutEffect` 读取菜单实际 `getBoundingClientRect()` 把 x 夹在视口内并依次尝试下方、上方；两侧都放不下时选空间更大的一侧，`maxHeight` 夹到剩余空间并在 `.dadp-rowMenu` 内滚动（`overflow-y:auto`），避免固定 `estimatedHeight` 估大导致菜单被顶到屏幕最上方/被裁掉。
- 项目会话：`renderProject` 的 children 第一项固定 `renderMainConversation(project)`（无状态方块；空闲时不显示常规图标，只保留 16px 对齐槽，有运行态时显示 `StateDot`），有 `mainSessionId` 时行点击 `uiWorkspace.openSession`；无则 `createMainSession` 创建会话，`buildProjectDraftPrompt(project)` 只给项目名 + 项目背景（不含 task.goal/acceptance），`requestDraftInitialization` 只填草稿不发送，然后 `linkMainSession`。`linkedSessionIds` 同时收 task.sessionId 与 project.mainSessionId，因此项目会话不进未归属会话。搜索命中项目会话的 session displayTitle 也显示项目。项目菜单新增「开始项目会话 / 打开项目会话」。

- 未归属会话：项目列表后显示「未归属会话 N」；头部是项目行同款的 `dadp-row dadp-projectRow dadp-unassignedHeader`（`IconLayersOutlineRegular`，hover 折叠三角、整行点击），`.dadp-unassigned` 不带 border-top，默认折叠（`unassignedCollapsed`，localStorage `dsh.aiDesk.collapsedUnassigned` 缺省视为折叠；搜索激活时临时展开显示匹配）。展开后来源是 `availableSessionIds`（未绑定、非归档、非空白、按 updatedAt 倒序 ≤50），行点击 `uiWorkspace.openSession`，hover 的链接按钮调用 `openTaskPicker(sessionId)`；搜索同步过滤未归属会话标题。
- 归档/恢复：项目、任务、子任务菜单写 `archiveProject/restoreProject/archiveTask/restoreTask`；`archivedAt` 非 null 默认隐藏（项目归档整棵隐藏；根任务归档连带隐藏其子任务），底部「已归档（N）」toggle 可显示为 `.dadp-archivedRow` 变淡 + 已归档标签；进度只统计非归档节点（含父归档的子树不计）。
- 运行态：`runtimeOf(sessionId)` 从 `ctx.get('uiSession')?.sessionStatus` 的 `getSnapshot()` + `subscribe` 读取（fallback `sessions[].running`；client `inject` 需同时声明 `uiSession` 与 `uiSession.sessionStatus`，否则渲染直接抛错）。返回 `{kind, state, label}`：`pending` → `warning`、`running` → `ongoing`、`failed` → `error`、`unread` → `done`。四种运行态都渲染官方 `StateDot` 并占据左侧槽：任务/子任务替换 `.dadp-leadBase` 的用户状态方框，未归属会话替换气泡；项目会话空闲时槽内**没有图标**，有运行态时才出现 `StateDot`。`StateDot` 不传 `size`（`ongoing` 默认 14px，其余 10px），状态不写 `status`；`title` 和 `.dadp-srOnly` 保留文案。右侧 `.dadp-runtime*` 文字徽标已移除。
- 菜单重排：项目 = 新建任务 / 重命名 / 编辑项目信息… / 分隔 / 归档/恢复 / 删除；根任务 = 下一步状态 / 新建子任务 / 重命名 / 编辑任务信息… / 分隔 / 会话动作 / 移动到项目 / 分隔 / 归档/恢复 / 删除；子任务同而去掉新建子任务与移动到项目。**任务菜单不再有「打开会话」**（点行即可，工作台详情仍有按钮）；会话动作按 `hasSession` 显示：**有会话时只有「解除会话关联」**；解除后变成未绑定，才显示「绑定已有会话」。点击任务行本身就是新建并绑定（`openTaskSession` → `createNewSession`），菜单不再重复提供「新建会话并绑定…」。换绑有意是两步（先解除再点任务行/选择已有会话），菜单不再直接提供更换会话。`编辑…信息` 通过 `ctx.get('layout').selectPanel(PANEL_ID)` 切到工作台，并触发 `dsh-ai-desk:open-workbench-target`（detail `{kind:'project'|'task',id}`；模块级 pending target 兜底首次挂载）定位对应项目/任务详情编辑页。工作台的数据视图与项目区一致过滤已归档节点；归档/恢复开关只在项目区。

- 任务置顶与 focus 置顶区共存：`dsh-focus-session` 的 `PinnedStrip` 仍是置顶区 owner（会话 `pinned` 列表不动）；新增可选 deps `getPinnedTasks/subscribePinnedTasks/openTask/unpinTask`。focus index 从 `GET /api/dsh-ai-desk/state` 读取 `pinnedAt`（并监听 `dsh-ai-desk:state-changed`，初始 load 失败即视为未装 ai-desk）；排序按 `pinnedAt` 倒序，过滤归档（含父归档/所属项目归档）。同一 `data-dsh-pinned-list` 里 session 行先、task 行后（`data-dsh-pinned-task-row` 独立于 `data-dsh-pinned-row`，不参与编号/拖拽）；task 行用 `data-dsh-pinned-task-state` 三态方块（绑定会话运行中时换成项目区同款转圈，`data-state="running"`）+ 标题 + `data-dsh-pinned-task-project`，复用 ⋯ 菜单按钮（打开任务 / 从置顶区移除）。任务行点击（以及 Enter/Space）派发 `dsh-ai-desk:open-task`（detail.taskId），ai-desk ProjectsSection 监听后调用 `openTaskSession`（未绑定任务仍新建会话 + 上下文草稿）。focus 的「从置顶区移除」POST `unpinTask` 后把返回 state 通过 `dsh-ai-desk:state-changed` 发给 ai-desk UI；不写官方 session pin/settings。
- State v7：`parentTaskId`（一层子任务）、单个 `sessionId`、`status`（todo/doing/done，默认 todo）、`goal` / `context` / `acceptance`（默认空串）、项目 `context`（默认空串）、`mainSessionId`（默认 null，项目会话的单个会话）；项目/任务有 `archivedAt`（默认 null），任务有 `pinnedAt`（默认 null）。读 v1 自动迁移为 v2（旧任务第一个会话留作主会话，多余会话生成 `子任务 N`），v2→v3 补 status 默认 todo，v3→v4 补 context 字段空默认，v4→v5 补 archivedAt 默认 null，v5→v6 补 task.pinnedAt 默认 null，v6→v7 补 project.mainSessionId 默认 null；写动作后落盘为 v7。`moveSession` 改绑到目标节点（目标原会话解除关联）；`setTaskStatus` 改状态；`archiveProject` / `restoreProject` / `archiveTask` / `restoreTask` 写/清 `archivedAt`；`pinTask` / `unpinTask` 写/清 `pinnedAt`；`linkMainSession {projectId,sessionId}` / `unlinkMainSession {projectId,sessionId}` 绑定/解除 project.mainSessionId（link 同样拒绝已被任务或其他项目会话占用的会话；`moveSession` 移入任务时清掉原项目会话引用）；`setProjectContext {projectId,context}`、`setTaskContext {taskId,goal?,context?,acceptance?}` 改用户文本（trim、可局部）；`reorderTask` 只在同一 projectId + parentTaskId 的 sibling 内按 before/after 重排 `tasks` 数组（数组顺序即显示顺序），不改其它字段；`createTask` / `createSubtask` 把新节点 `unshift` 到 `tasks` 最前，因此插入各自 sibling 组第一（已有节点顺序不变）。`buildTaskDraftPrompt(task,project)` 把 `项目背景 + 任务目标/上下文/验收` 组进新会话草稿，空字段省略，仍等用户回车。


## 没做 / 边界

- 不是默认首页：启动/新会话仍走官方原流程。
- 工作台没有 Markdown 预览、批量操作或排序；导航有搜索与状态筛选。工作台的任务行/详情没有会话运行态显示（运行态 `StateDot` 只在项目区）。
- 不改官方 `sidebar.workspaces`（工作区浏览器）：它照旧渲染；同一会话会同时出现在项目区（任务下）与官方工作区列表里，是同一对象的两个入口。
- 项目区没有改写工作区 registry，也不改变会话的 cwd / 权限边界。
- 临时会话仍从官方工作区列表进入，不在项目区。
- Shell 外壳（新建项目/任务/子任务输入框、选会话 select）是最小样式；没有虚拟列表、全文搜索；暂不自动新建空白会话。

## 涉及的官方扩展点

| 机制 | 用途 |
| --- | --- |
| `sidebar.panellist` / `main` slot | 工作台入口与 A 配色 × B 文档结构的三栏项目工作台 |
| DOM 注入（同 dsh-focus-session 的 `regionArea` 座位） | 在官方工作区浏览器前插入项目区；官方没有第二个区块的 seat |
| `ctx.sessions.list`、`ctx.workspaces.list` 快照 | 会话标题、cwd → 工作区标题、订阅 rerender |
| `ctx.uiWorkspace.openSession` | 打开会话（与官方会话行同一入口） |
| `/api/dsh-ai-desk/*` 回环路由 | 项目区状态读写 |
| `sidebar.workspaces.session.menu.item` slot | 官方会话右键菜单追加「关联到任务…」（id `dsh-ai-desk/task-link`，order 600） |