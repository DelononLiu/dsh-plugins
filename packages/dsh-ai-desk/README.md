# dsh-ai-desk

个人 AI 工作台在侧栏的两个入口：**工作台** 与 **项目区**。

- **工作台**：左侧栏顶层 `sidebar.panellist` 行（id `ai-desk`，排在官方内置项前）；点击打开同名主区页面——上方可调高度的项目/任务列表 + 下方直接编辑的**上下分区主档与管理页**（见下）。
- **项目区**：插在官方「工作区」区块之前的一段侧栏内容，是「继续做」的焦点入口：顶部是**当前项目切换器**（项目行 + 进度 + 项目会话图标）；其下**当前任务置顶**，再按 **进行中 / 待办 / 已完成** 分组列出该项目的任务，任务下仍保留**可选的一层子任务**。一次只聚焦一个项目（切换项目只切换项目区视图，不切官方会话）。
  - 项目是长期容器；一个项目下有若干任务。
  - 一个任务可以手动拆出一层 **子任务**：子任务是用户拆出来的目标，不是会话里 AI 生成的 TODO（也不读取 AI 待办）。
  - 每个任务 / 子任务最多绑定一个会话；**不再单独显示会话行**——点任务或子任务行直接打开它的会话；没有「非空白」会话时直接在当前工作区创建并打开官方的**新会话界面**，用官方 draft 初始化把任务上下文（任务标题、项目背景、任务目标/上下文/验收标准）预填进输入框（不自动发送，等用户按回车）。这时只是 `blank` 草稿会话：菜单仍按未绑定显示（只显示「绑定已有会话」），发出第一条消息、`blank` 变为 false 后才显示为已绑定。**新建任务/子任务按回车成功后也会立刻进入它的新会话输入页**；不会停留在上一个任务的对话。
  - 任务不存 `workspaceId`，工作区仍由会话的 `cwd` 决定；任务 / 子任务名字后面不再显示工作区角标，避免噪声。
  - **官方「工作区」区块原样保留**：工作区/会话树仍可用；项目区不改它。

## 工作台当前能做什么

- **可调高度的上下分区（master–detail）**：上面是项目/任务列表，下面是当前选中项的编辑区。点上方任意任务或项目标题，下方原地切换编辑内容，不再经过「总览 → 项目 → 任务」页面跳转。中间有分隔条：拖动可调两部分高度（18%–72%，记在 localStorage），双击恢复默认 36%；分隔条也支持键盘 ↑/↓ 与 Home/End。
- **打开即编辑任务**：首次打开默认选中当前主视图会话对应的任务；没有则用上次选中的项目/任务（localStorage），再否则第一个任务、第一个项目。上方导航行有选中高亮，编辑区直接是任务表单，不需要先点进详情。
- **上方导航**：搜索项目/任务、状态筛选、项目行（完成数/总数）、任务/子任务（缩进）；项目行的 `＋` 打开该项目的新任务输入（回车即创建并打开编辑），底部可以新建项目。
- **任务编辑**：直接从「任务名称」表单开始（不再显示顶部的项目/任务面包屑、重复的大标题或「待办 / 进行中 / 已完成」三态按钮行）；修改任务名称；编辑并保存 `goal` / `context` / `acceptance`；查看绑定会话并「打开会话」；根任务可移动到其他项目；查看子任务；删除任务前确认。任务状态仍在上方导航的图标和项目区的「下一步」菜单里查看/切换。
- **项目编辑**：顶部是项目标题 + 任务进度卡（百分比 / 进度条 / 已完成数）；左侧大面板编辑并保存项目背景与约定（`context`，带字符计数，未改动时保存禁用）；右侧是项目名称与任务概况（待办 / 进行中 / 已完成数字）；底部是带说明的「删除项目」区。项目下的任务在上方导航中直接选。
- 顶部只保留紧凑的项目/任务/状态统计，不再是单独的总览页。
- 工作台与项目区共用 `/api/dsh-ai-desk` 的 state/action；任一界面写入后通过 `window` 的 `dsh-ai-desk:state-changed` 事件同步，不用刷新页面。
- 工作台同样不显示已归档项目或任务（与项目区默认视图一致）；归档/恢复操作和「已归档」开关在项目区。
- 表单是纯文本编辑（textarea），没有 Markdown 预览/富文本；工作台有导航搜索与状态筛选，没有批量操作或排序（侧栏有项目区搜索和拖动排序）。

## 项目区当前能做什么

- 新建项目（`项目区` 标题右侧按钮）；
- 在项目下新建任务（hover 项目切换器行右侧的 `＋`）；
- 在任务下新建子任务（hover 任务行右侧的 `＋`；`⋯` 菜单里也有「新建子任务」）；
- 任务 / 子任务 `⋯` 菜单的会话动作按是否有**非空白**会话显示：**已绑定**时只显示「解除会话关联」；解除后变成未绑定，菜单只显示「绑定已有会话」。`blank` 草稿会话（刚打开的新会话输入页，首条消息未发送）不算已绑定，同样只显示「绑定已有会话」；点击任务行本身就是新建并绑定，菜单不再重复提供「新建会话并绑定…」。换绑有意走两步：先解除，再点任务行新建或选择已有会话。**「打开会话」不在菜单里**——点任务/子任务整行就会打开（工作台任务详情仍保留按钮）。菜单还有重命名、删除；根任务还有「移动到项目…」，`任务` 行还提供新建子任务。
- 官方**会话右键菜单 →「关联到任务…」**：弹出项目 / 任务 / 子任务选择器，选择一个节点即把该会话绑定过去（一个会话只属于一个节点）；当前所属的节点标「当前」。
- **焦点视图（一个项目）**：`viewedProjectId` 顶部的 `<select className="dadp-projectSelect">` 切换当前查看的项目，行上有项目图标、`已完成/总数` 进度、项目会话图标与 hover 的 `⋯` / 新建任务按钮。项目视图默认跟随**当前主视图会话对应任务所属的项目**；主视图没有对应任务时用上次查看的项目（localStorage `dsh.aiDesk.viewedProjectId`），否则第一个项目。切换项目只 `setViewedProjectId` + 持久化，**不调用 `openSession`、不切官方会话**；此时顶部当前任务仍可看到。
- **当前任务置顶**：`focusedTask = highlightedTaskId ?? currentSessionTask`；顶部 `.dadp-currentTask` 固定显示当前主视图对应的任务（本地刚新建/选中的任务也算），**不受 todo / doing / done 状态影响**，点它走标准 `openTaskSession`。它是一个额外的快捷行，原分组里仍保留同一条任务。
- **状态分组**：`进行中` 的根任务 = 自己或任一可见子任务 `status === 'doing'`，**或运行态为 running / pending**（所以正在运行但仍是 todo 的任务不会漏掉）；其余按根任务 `status` 分到 `待办` / `已完成`。`进行中` 始终展开；`待办` / `已完成` 默认按项目折叠，标题右侧 `dadp-groupCount` 显示该分组根任务数，展开后沿用原来的任务/子任务行（菜单、子任务折叠、拖动仍可用）。折叠偏好存 `dsh.aiDesk.expandedTodoProjects` / `dsh.aiDesk.expandedDoneProjects`。
- **自动跟随 + 自动展开**：新建任务或选中任务使 `focusedTaskId` 变化时，自动把 `viewedProjectId` 切到该任务所属项目，并把其所在 `待办` / `已完成` 分组加入对应 expanded 集合（`进行中` 本来就展开）。手动切换项目不改 `focusedTaskId`，因此不会被 follow effect 拉回去。
- **任务/子任务行**：任务/子任务行左侧是**任务状态图标**（见下）；根任务有子任务时，hover 行首会换成官方展开三角 `IconTriangleRightFillRegular`（16px 图标槽，展开时旋转 90°），**只有这个三角负责展开/收起子任务**。点任务 / 子任务行直接打开它绑定的会话。
- **项目会话**：每个项目最多一个 `project.mainSessionId`，它**不是任务**：没有任务状态、不计入 `已完成/总任务数`、不进入任务的父子关系。它不再占一条任务行，而是**当前项目切换器行上的图标按钮** `renderMainConversation(project)`（`IconNewChatOutlineRegular`；有运行态时由 `StateDot` 占据）：没有会话时点击打开官方新会话输入页，只预填项目背景（`buildProjectDraftPrompt`）并 `linkMainSession` 绑定；已有则打开。按钮的 `title` 与 `aria-label` 使用 `开始项目「项目名」的项目会话`（有运行态时 `打开项目「项目名」的项目会话（运行态）`），保证 tooltip 和无障碍名称明确。项目菜单也有「开始项目会话 / 打开项目会话」。项目会话从「未归属会话」中排除；搜索也匹配它的会话标题。一个会话仍只属于一个任务、子任务或项目会话。
- **项目 / 任务上下文**：项目有 `context`；任务/子任务有 `goal`、`context`、`acceptance`（默认空串）。已实现迁移、`setProjectContext` / `setTaskContext`；**工作台的项目/任务详情里有编辑表单**，新建会话的 prompt 会组合这些字段。
- **任务状态（用户字段）**：每个任务/子任务有 `status`，默认「待办」。三态统一用自绘 16px 圆角方框（官方没有方形 checkbox 图标）：`待办` = 灰色空框；`进行中` = 蓝色空框（约 10% 蓝色底加强可辨）；`已完成` = 绿色实心方框 + 白勾。`⋯` 菜单按当前状态只显示**一个下一步动作**：待办 →「标记为进行中」；进行中 →「标记为已完成」；已完成 →「重新打开（待办）」。绑定会话有运行态时，左侧状态槽临时换成官方 `StateDot`（见「会话运行态」），不改 `status`。
- **当前任务选中**：用官方主视图会话信号 `sessions.byId[*].retainedBy.mainView` 找到当前会话，对应任务/子任务行加 `.dadp-selected` 背景和 `aria-selected`（和官方 session 行同一个 hover token）；从任务打开会话后选中跟随，切到官方工作区打开同一会话也一样，子任务会话选中对应子任务。**新建任务/子任务成功后**（回车或按钮），先本地选中新节点（`selectedTaskId`），随后自动进入它的 blank 草稿会话输入页；主视图会话换成其它会话或点击任意任务行后清除本地选中、恢复按当前会话高亮。
- **拖动排序**：根任务可在所属项目内拖动重排；子任务可在同一父任务下拖动重排。拖拽预览复用官方会话行的 `useRowDragPreview`（同一张行克隆，按原指针偏移）；插入标记也用官方会话行同款——行首小三角 + 2px 业务蓝线。跨项目、跨父级、根任务与子任务之间都不接受 drop。`reorderTask` 只改顺序，不改 `projectId`、`parentTaskId`、`sessionId`、`status`；跨项目移动仍用 `⋯` →「移动到项目…」。按钮/输入框上按下不会启动拖动。
- **项目进度**：项目切换器行显示「已完成任务数 / 总任务数」（例如 `3/5`；统计项目下所有任务节点，含子任务；没有任务时 `0/0`）。悬停可看「已完成 x 个 / 共 y 个任务（含子任务）」。
- **未归属会话**：项目列表之后有 `未归属会话 N` 分组；头部与项目行同款（左侧 `IconLayersOutlineRegular` 项目图标、hover 显示折叠三角），无顶部分隔线，**默认折叠**（偏好存 `dsh.aiDesk.collapsedUnassigned`）。展开后列出未绑定任务、非归档、非空白的会话（按最近更新，最多 50）；点行打开会话，hover / 键盘 focus 的链接按钮打开现有「关联到任务…」选择器。搜索激活时临时展开并过滤未归属会话标题。
- **任务置顶**：任务/子任务菜单有「添加到置顶区 / 从置顶区移除」（`IconGlobeOutlineRegular`，同 dsh-focus-session 的会话置顶文案）；写 `task.pinnedAt`（`pinTask` / `unpinTask`）。任务钉与原有的**会话置顶共存**于 dsh-focus-session 的同一个侧栏「置顶区」：会话置顶行在前，任务行在后（标题 + 任务状态方块 + 所属项目小字）；任务行点击通过 `dsh-ai-desk:open-task` 回到标准任务行为（有会话打开，没会话新建并预填上下文），行尾菜单有「打开任务 / 从置顶区移除」。任务进归档或所属项目归档时不在置顶区显示，恢复后按 pinnedAt 回来；任务置顶不写官方会话 pin。
- **归档 / 恢复**：项目、任务、子任务都有归档/恢复动作（记 `archivedAt`，不删会话）；归档后默认隐藏（项目归档会隐藏其下节点）。底部「已归档（N）」开关临时显示已归档节点（`.dadp-archivedRow` 变淡并标「已归档」），可恢复。项目进度与总数不计归档任务。
- **会话运行态**：任务/子任务、项目会话、未归属会话都在左侧固定 16px 状态槽显示运行态，复用官方工作区会话的 `StateDot`（来自 `@deepseek-ai/dsh-client-ui-primitives`）：`running` → `ongoing`（动画圆环）、`pendingInteraction`（等待审批/等待回答/等待确认）→ `warning`（黄点）、`completionFailed` → `error`（红点）、`completionUnread` → `done`（绿点，有新回复）。有运行态时它占用左侧状态槽：任务/子任务暂时盖住待办/进行中/已完成方框，未归属会话暂时盖住气泡；项目会话在焦点视图里是项目切换器行上的图标入口（没有行文字），所以空闲时也显示 `IconNewChatOutlineRegular`，有运行态时换成 StateDot；旧任务行的「空闲隐藏项目会话图标」不再适用。右侧不再显示运行态文字徽标。`status` 不写，只读视觉态；状态通过 `title` 和 `.dadp-srOnly` 文本保留可访问名称。来源是官方 `uiSession.sessionStatus` 快照（客户端 manifest 加 `@deepseek-ai/dsh-client-ui-session-status`）并订阅更新；列表的 `running` 作 fallback。
- **菜单分组 + 工作台入口**：新增「编辑项目信息… / 编辑任务信息…」→ `layout.selectPanel('ai-desk')` 切到工作台并直接定位到该项目的背景/该任务的信息编辑页（`dsh-ai-desk:open-workbench-target` 事件 + pending target；工作台的过滤见上）；菜单用分隔线分成查看/管理、会话、归档/删除等区段。
- **右侧操作只在 hover / 键盘 focus 时显示**：项目切换器行是 `⋯` + 新建任务、任务是 `⋯` + 新建子任务、子任务是 `⋯`；项目常态的任务数在 hover 时让位给动作按钮。
- **新建/增加图标**：新建项目 → `IconAppsAddOutlineRegular`；新建任务 / 子任务 → `IconListPenOutlineRegular`；选择会话 → `IconLinkOutlineRegular`。
- **项目 / 任务 / 子任务行都有右键菜单**：在行的任意位置右键，会弹出和 `⋯` 完全相同的那一套菜单（锚定在鼠标/触发按钮旁；菜单渲染后按**实际高度**定位，优先下方/上方，两侧都放不下时选空间大的一侧并在菜单内滚动，不会顶到窗口外；键盘 Context Menu 键/Shift+F10 也可打开）。右键不会触发左键的展开或打开会话。
- **`⋯` / 右键菜单内容**（两者入口等价）：
  - 项目：**新建任务、重命名项目…、编辑项目信息…、归档或恢复项目、删除项目…**
  - 根任务：**下一步状态（单个：标记为进行中 / 标记为已完成 / 重新打开）、新建子任务、重命名任务…、编辑任务信息…、添加到置顶区 / 从置顶区移除、会话动作（已绑定只显示「解除会话关联」；未绑定只显示「绑定已有会话」）、移动到项目…、归档或恢复任务、删除任务…**
  - 子任务：**下一步状态（单个）、重命名子任务…、编辑任务信息…、添加到置顶区 / 从置顶区移除、会话动作（同上）、归档或恢复子任务、删除子任务…**
  - 重命名是弹窗输入（回车/按钮确认）；删除有确认弹窗。删项目会删项目下的所有任务和子任务，但不删会话 / 工作区；删根任务会级联删它的子任务；移动根任务会带子任务一起走，会话关联保留。
- 子任务默认展开；折叠状态保存在浏览器 localStorage 的 `dsh.aiDesk.collapsedSubtasks`。待办/已完成分组的展开偏好见上（`dsh.aiDesk.expandedTodoProjects` / `dsh.aiDesk.expandedDoneProjects`）；项目视图现在只聚焦一个项目，旧的项目整体折叠（`dsh.aiDesk.collapsedProjects`）已不再使用。
- **搜索**：标题栏默认只在「新建项目」左边显示官方 `IconSearchOutlineRegular` 搜索图标按钮；点击后按官方工作区搜索的方式展开为整条输入框（标题和新建项目按钮暂时隐去，placeholder 是「搜索项目/任务/会话」），自动聚焦。搜索跨全部可见项目，而不是只查当前聚焦项目；输入即筛选：项目名命中显示整个项目；根任务或它的子任务（按标题 / 绑定会话标题）命中时显示该根任务及它的子任务；命中的状态分组与任务层级临时全部展开，清空后回到当前焦点项目。清除按钮或 Escape 清空并收起；无查询时点击外部也收起，有查询内容时点击外部保留搜索。没有匹配项时显示「没有匹配的项目、任务、子任务或会话」。


## 跨任务分派：`handoff` 模型工具

- 在输入区直接用自然语言说，例如：「把这件事分派给工作台设计：请优化项目区信息显示 UI」。模型看到工具后调用 `handoff({ task: '工作台设计', content: '请优化项目区信息显示 UI' })`。**没有 `/handoff` 斜杠入口**；旧的 Host slash command 已移除。
- `handoff` 是模型工具（`index.js` 用 `ctx.tools.register` 注册），所以 **tool call 和 tool result 会进入当前会话的模型上下文**；当前模型能知道已经分派过。目标任务的模型收到一条普通用户消息。
- 参数：`task` 用精确任务标题（开头 `#` 可带）、任务 id，或 `项目名 / 任务名` 消歧；同名任务会报错并列出项目与任务 id。`content` 是交给对方的完整指令。工具只在用户明确要求「分派 / 转交」给另一个任务时调用。
- 投递：目标任务必须已有 `sessionId`（`blank` 草稿也算）；通过 `ctx.sessionController.prompt({ requestId, sessionId, mode: 'queue', content: [{type:'text',text}] }, signal)` 发到该会话，正在运行就排队不打断。消息是一张显式的交接单，工具结果也会回显同一张：

  ```text
  【任务交接】
  from: 项目区设计
  to: 工作台设计
  内容:
  项目区的UI设计依然不满意，请给几个版本，并回复我
  ```

  `from` 由当前会话绑定的 ai-desk 任务得出（找不到时写 `当前会话`），`to` 是目标任务标题，`内容` 是完整 `content`。自指、未绑定、找不到/重名、投递失败都会抛出错误给模型。
- 这是与 `/compact` 等不同的模型工具面；不写 ai-desk state（无 handoff 记录/收件箱），不改任务归属/状态/置顶。输入区目前没有 `#` 候选下拉；任务标题由你说出后交给工具解析。需要完整重启 DSH Host 后新 `inject` 与工具才出现。
- **回信**：目标会话也可以调用同一个 `handoff` 工具，`task` 指向来源任务、`content` 写回复/结果——来源会话会收到另一张 `【任务交接】`（`from: 工作台设计` / `to: 项目区设计`）。这是对方模型主动调用，不是自动完成回执。

## 数据与接口

- 状态保存在 `$DSH_HOME/ai-desk/state.json`（默认 `~/.dsh/ai-desk/state.json`），与工作区无关。
- Host 半区（`index.js` / `src/`）只在回环地址注册 `/api/dsh-ai-desk/state`（GET）和 `/api/dsh-ai-desk/action`（POST）。
- State v7：项目有 `context`、`archivedAt`、`mainSessionId`；任务节点 `{ id, projectId, parentTaskId, title, sessionId, status, goal, context, acceptance, archivedAt, pinnedAt, createdAt, updatedAt }`；`status ∈ todo|doing|done`，默认 todo；三个 context 字段默认空串，`archivedAt` 与 `pinnedAt` 默认 `null`，`mainSessionId` 默认 `null`；`parentTaskId` 为 `null` 是根任务，子任务只有一层；`sessionId` 可为 `null`（未关联）。一个会话最多属于一个任务或子任务。
- **数据迁移**：读旧 `state.json` 时自动迁移。v1→v2：每个旧任务第一个会话留作主会话，多余会话按顺序生成 `子任务 1` / `子任务 2` …（标题可在 UI 改名）；v2→v3：任务状态默认补 `todo`；v3→v4：项目 `context`、任务 `goal/context/acceptance` 默认补空串；v4→v5：项目/任务 `archivedAt` 默认 `null`；v5→v6：任务 `pinnedAt` 默认 `null`；v6→v7：项目 `mainSessionId` 默认 `null`；下一次写入动作后落盘为 v7。
- `moveTask` 改根任务的 `projectId`，连同它的子任务一起移动；`moveSession` 把会话从原节点改绑到目标节点（会把目标节点原会话解除关联）；`deleteTask` 级联删除子任务；`setTaskStatus` 改任务/子任务的 `status`。
- `setProjectContext { projectId, context }` / `setTaskContext { taskId, goal?, context?, acceptance? }`：只接受字符串、两端 trim；任务字段可局部更新；上下文只属于用户，不读 AI TODO。
- `archiveProject` / `restoreProject` / `archiveTask` / `restoreTask`：写/清 `archivedAt`（不级联修改子任务自己的归档标记；项目归档在视图上隐藏整棵树，恢复后按原状显示）。
- `pinTask` / `unpinTask`：写/清任务 `pinnedAt`，不修改会话、状态或排序。
- `linkMainSession { projectId, sessionId }` / `unlinkMainSession { projectId, sessionId }`：绑定/解除项目的单个项目会话；`linkMainSession` 拒绝已属于任务或其他项目会话的会话；`moveSession` 移到任务时也会清掉原项目的项目会话引用。
- 新建会话草稿由 `buildTaskDraftPrompt(task, project)` 组合：任务标题 + 项目名 / 项目背景 + 任务目标 / 上下文 / 验收标准；空字段省略，全空时只剩任务标题；仍只填草稿不发送。
- `reorderTask`（`taskId` / `targetTaskId` / `position: before|after`）：只允许同一 `projectId` 且同一 `parentTaskId` 的两个任务节点；在 `tasks` 数组里重排 sibling 顺序（数组顺序即显示顺序，无额外 order 字段）；拒绝跨项目、跨父级及无效 position。
- 新建排序：`createTask` / `createSubtask` 把新节点插入 `tasks` 数组最前，所以在各自的同级列表里排第一（已有节点的相对顺序不变）；之后仍可用 `reorderTask` / 拖动重排。
- 首次读盘缺失 = 空状态；损坏文件会改名为 `state.json.corrupt-<时间戳>`，不静默覆盖。

## 测试

```sh
node --test test/*.test.mjs
```

## 范围

见 [docs/DETAIL.md](docs/DETAIL.md)。
