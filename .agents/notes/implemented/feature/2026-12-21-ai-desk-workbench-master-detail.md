# Agent Note: 工作台改为常驻双栏 master–detail

Status: implemented

> 布局后由 [A 深色项目导航 + B 项目文档 + 右侧卡片（A 配色）](2026-12-21-ai-desk-workbench-a-rail-b-studio.md) 取代（该重做仍采用三栏而非左右主区）；本 note 的常驻编辑/选择模型背景仍适用。

> 布局后续调整：由左右双栏改为上下分区（上项目/任务列表 + 下编辑区），中间分隔条可拖、键盘可调和本地记忆比例，见 [工作台改为上下分区](2026-12-21-ai-desk-workbench-stacked-resizable.md)。

## Problem

工作台原来有三层页面：总览 → 项目详情 → 任务详情 → 表单。用户要改一个任务的上下文要点好几次，且每次切换任务都要经历面包屑/返回。要求重新设计工作台交互，把到任务编辑的层级压平。

## Decision

- **不再有总览/项目详情/任务详情这三个页面**。`WorkbenchView` 的 `view` 从 `{kind:'home'|'project'|'task'}` 改为 `null | {kind:'task'|'project', id}`；页面一直渲染「左侧固定导航 + 右侧选中项编辑器」的 `.dadw-work` 双栏。
- **打开即进入任务编辑**：加载完数据后如果 `view` 无效/为空，按顺序选：
  1. 当前主视图会话（`retainedBy.mainView`，沿用 subagent/side 向上追溯）对应的任务；
  2. 上次选的 task/project（`localStorage` `dsh.aiDesk.workbenchSelection`，读写成 `readWorkbenchSelection` / `writeWorkbenchSelection`）；
  3. 第一个根任务；
  4. 第一个项目。
  选中的 task 直接显示任务表单；不需要先点卡片/进入项目。选中的项目显示项目背景/名称编辑。有效选择在 state 更新后保持。
- **左侧导航 `renderNav()`**：搜索框（`searchQuery` 按项目名/任务标题过滤）、状态筛选（全部/待办/进行中/已完成+counts）、项目分组。项目标题按钮 `openProject`，显示 done/total，右侧 `＋` 展开 `newTaskProjectId` 的内联新任务输入；任务/子任务行直接 `openTask`（`dadw-navTaskSelected` + `aria-current`）；底部新建项目输入。搜索/筛选只过滤导航，不清空右侧选择。
- **右侧编辑器**：`renderTask(task)` / `renderProject(project)` 改造成同栏的编辑器内容（无面包屑/无新任务列表/无总览卡片）。任务栏保留状态按钮、名称、goal/context/acceptance、会话打开、移动、子任务、删除；项目栏保留 context、重命名、进度、删除。顶部 `.dadw-topbar` 只保留标题+紧凑计数，stats 不再是独立页面。
- **处理函数**：`openTask`/`openProject` 写入选择并初始化草稿；`addTask(projectId)` 从新 state 找 created 后 `openTask(created)`；`addProject` 同样打开新项目；`goHome` 仅作为 clearSelection（本地选择存 null）；当前选择被删后 fallback effect 会重选。
- CSS：`.dadw-root` 撑满可用高度且不滚动整页，`.dadw-shell` flex column，`.dadw-work` grid（286px 导航 + 1fr 编辑器），左右各自滚动；<=1180px 编辑面板单列，<=860px 上下堆叠。沿用原有输入/按钮/textarea token 样式。
- 侧栏的 `编辑任务信息… / 编辑项目信息…` 仍通过 `WORKBENCH_TARGET_EVENT` 直接打开对应 task/project editor（这条路径本来就跳过层级，保留）。

## Alternatives

- 保留总览但加「编辑」快捷按钮：仍有页面层级，且与左侧导航重复；否决。
- 单栏内联展开编辑：任务多时会变成很长的滚动列表，且滚动位置难管理；否决。
- 只在总览卡片上叠加编辑表单：会放弃项目编辑与跨项目导航；否决。
- 把列表移到官方侧栏复用：项目区已存在且职责不同（快速开会话），工作台需要管理态搜索/筛选；新建工作台内导航；否决。

## Consequences

- 进入工作台默认就在任务编辑；从一个任务切到另一个只需左侧 1 次点击，不换页、不丢滚动位置（右侧编辑器滚动容器独立）。
- 以前「进入项目 → 在项目里看任务列表」的路径没了：项目下的任务统一在左侧导航中看/选；项目行本身现在只是切到项目编辑。
- 工作台导航的搜索/筛选是只读视图过滤；不改变 state 或已选中的 editor target。无新增 store/action/schema。
- `localStorage` 只是首选项；损坏/缺失回退。当前会话的任务优先于上次选择（用户前面确认的默认选择顺序）。
- 工作台不显示会话运行态 spinner / 未归档清单（仍在项目区）；工作台无 Markdown 预览/排序/批量操作。
- 仍同步侧栏：`STATE_EVENT` 写后共享；从工作台切任务不调用 `uiWorkspace.openSession`，不会改变官方会话。
