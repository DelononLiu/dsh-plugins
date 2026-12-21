# Agent Note: 工作台重新实现为 A 深色项目导航 + B 项目文档 + 右侧卡片（A 配色）

Status: implemented

> 后续交互补充：项目背景标题可点击折叠，左/右列宽可拖拽或用键盘调小并持久化，见 [工作台可折叠项目背景 + 左右列宽可调](2026-12-21-ai-desk-workbench-resizable-collapse.md)。

> 配色补充：现在默认 A 浅色板，并在 `body[data-ds-dark-theme]` 下自动切深蓝暗色板，见 [工作台浅 / 深双色板随 DSH 主题自动切换](2026-12-21-ai-desk-workbench-theme.md)。

## Problem

工作台此前在「总览 / 详情 / 上下分区 / 双栏」之间来回调整，信息结构仍不明确：项目、任务、上下文和右侧操作混在同一张表单里，左侧导航没有承担项目切换；用户明确要发散比较后拍板：「喜欢 A 做左侧边栏，和 B 的主界面（项目，任务，还有右侧的卡片），配色使用 A 的，重新实现工作台」。因此这次不再局部调整旧上下分区，而是换成三栏工作台。

## Decision

- **三栏结构** `.dadw-app`：`250px minmax(0,1fr) 332px`，对应 `.dadw-nav` 深色项目导航、`.dadw-doc` 项目文档、`.dadw-aside` 右侧卡片。≤1220px 缩窄；≤1080px 隐藏右栏；≤860px 隐藏左栏并改用文档顶部 `.dadw-mobileProject` select。
- **A 的左侧边栏**：沿用 A 原型的深蓝渐变、品牌「工作台 / PERSONAL AI DESK」、搜索框、项目 glyph、完成数/总数、进行中任务数与底部新建项目输入；使用 A 的 `--dw-*` 冷蓝/深蓝配色。搜索过滤项目列表（项目名或任务名命中）并过滤当前项目任务。
- **B 的主界面（项目 + 任务）**：项目标题直接输入、01「项目背景与约定」textarea + 字符数/未改动禁用保存、02「任务」状态筛选与任务手风琴。点击左侧项目只切换文档并收起任务；点击任务只在同一份文档内展开其手风琴，不再跳到「任务详情页」。`currentProject` 对 task view 也取该任务所属项目。子任务按 `orderedProjectTasks` 以缩进行列出。
- **任务编辑在文档内完成**：展开 `renderTaskItem` / `renderTaskBody` 后直接改任务名称、`goal` / `context` / `acceptance`（手动保存 `setTaskContext`）；绑定会话可打开；根任务可移动；可删除；状态仍在任务行的图标/文案以及侧栏「下一步」菜单，不新增三态按钮行。项目名与任务名拆成 `projectNameDraft` / `nameDraft`，避免旧的单个 `nameDraft` 同时服务二者。
- **B 的右侧卡片，A 的配色**：`ON THE DESK`（当前任务/第一个 doing 或 todo，`查看 →`）、`项目会话`（已有 mainSessionId 打开；没有则按侧栏语义 create + project-only draft + `linkMainSession`）、`任务进度` 环形百分比 + 计数、`CONTENTS` 任务目录、底部 `删除项目…`。文案结构沿用 B，全部改成 A 的蓝灰白冷色。
- **移除旧上下分区**：删除 `WORKBENCH_SPLIT_KEY` / `readWorkbenchSplit` / `writeWorkbenchSplit`、splitRatio、resizingSplit、workAreaRef、pointer splitter、旧 topbar 及 `.dadw-topPane` / `.dadw-splitter` 样式/JSX；选择仍走 `dsh.aiDesk.workbenchSelection`，初始选择优先级不变（当前主视图会话任务 → 上次选择 → 第一个任务 → 第一个项目）。
- **行为不扩权**：复用 `/api/dsh-ai-desk/state` 与现有 actions；state schema 不变；仅新增工作台右栏的 `createProjectSession`（与项目区同一 workspace/draft/linkMainSession 语义）。项目区（侧栏）不改。

## Alternatives

- 采用 C「FLOW 看板」：总览最强，但用户明确选 B 的文档式主界面，且看板与任务手风琴的编辑节奏不同。否决。
- 保留旧上下分区只换皮：正是此前一直没搞清的结构问题；且用户要「重新实现」。否决。
- 原样使用 B 的暖纸色 + 衬线配色：用户明确「配色使用 A 的」；只保留 B 的版式与衬线文档层次，颜色换为 A 的冷蓝/深蓝/白。否决原色板。
- 把项目/任务拆成两页或弹窗：会破坏 B 的同一页文档阅读与编辑；否决。

## Consequences

- 工作台从「视图选择主区」变成「当前项目文档」：同一时间只显示一个项目的文档，左栏切换项目；搜索可筛出另一项目再点击切换。
- 右侧卡片在宽屏可见；窄屏依次隐藏右栏、再隐藏左栏（保留项目 select），核心编辑仍可用。`workbenchSplit` 旧本地设置不再读取。
- 任务手风琴每次只开一项（当前 `view` 为 task）；点开另一项或收起当前项会在同一项目内切换，不改变官方主视图会话。
- 旧 workbench 三栏/上下分区相关 Agent Note 被本 note 取代布局部分，保留原决策理由与链接。
