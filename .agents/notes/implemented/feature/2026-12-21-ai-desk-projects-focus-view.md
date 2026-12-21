# Agent Note: 项目区焦点视图（当前任务 + 状态分组）

Status: implemented

## Problem

工作台主区是 master–detail 管理台，项目区（侧栏）应是高频「继续做」入口，而不是第二份完整项目树。此前的项目区把全部项目、项目会话、任务和子任务铺在同一条列表里，项目行与官方会话行混在一起；用户先界定了两者职责，选 A「继续做」焦点版并要求先讨论再实现。

## Decision

- **职责分开**：工作台主区负责全量项目/任务、上下文、筛选与编辑；项目区一次只聚焦一个项目，回答「现在继续哪个任务 / 项目」。
- **项目切换器**：顶部 `renderProjectSwitcher` 的 `<select className="dadp-projectSelect">` 只改 `viewedProjectId` 并写入 localStorage `dsh.aiDesk.viewedProjectId`，不调用 `uiWorkspace.openSession`，不切官方会话。默认跟随当前主视图任务所属项目（`focusedTask.projectId`）；没有当前任务时用上次查看项目，否则第一个可见项目。
- **当前任务置顶**：`focusedTask = highlightedTaskId ?? currentSessionTask`；`.dadp-currentTask` 无论任务 `todo / doing / done` 都显示在项目内容最上方，点击仍走 `openTaskSession`。置顶卡是快捷入口，原状态分组中也保留同一条任务。
- **状态分组**：根任务自己或任一可见子任务 `status === 'doing'`，或运行态为 `running` / `pending` 时归 `进行中`；其余按根任务 status 分到 `待办` / `已完成`。这保证「进行中」不会漏掉正在运行但仍是 todo 的任务。`进行中` 始终展开；`待办` / `已完成` 默认按项目折叠，标题右侧计数显示根任务数，偏好存 `dsh.aiDesk.expandedTodoProjects` / `dsh.aiDesk.expandedDoneProjects`。展开后仍走原 `renderTask` / `renderSubtask`，菜单、子任务折叠、hover 操作和拖动排序不变。
- **自动跟随与展开**：新建或选中任务令 `focusedTaskId` 变化时，自动把 `viewedProjectId` 切到该任务项目，并把其 `待办` / `已完成` 分组加入 expanded 集合。手动切换项目不改 `focusedTaskId`，不会被自动跟随拉回。
- **项目会话入口**：由任务列表第一行改成项目切换器行的 `renderMainConversation(project)` 图标按钮（`IconNewChatOutlineRegular`；运行态由官方 `StateDot` 占用）。`title` 与 `aria-label` 都是 `开始项目「项目名」的项目会话`，已有会话（运行中会附状态）时是 `打开项目「项目名」的项目会话...`。旧任务行有行文字故空闲隐藏图标；这里的图标按钮是唯一入口，空闲时必须保留 `IconNewChatOutlineRegular`。模型、创建、关联规则沿用 [项目会话 note](2026-12-21-ai-desk-project-main-conversation.md)。
- **搜索**：仍跨全部可见项目；搜索时命中的状态分组临时全部展开，清空后回到当前聚焦项目。旧的 `dsh.aiDesk.collapsedProjects` 项目整体折叠状态不再使用。

## Alternatives

- **继续把完整项目树折叠成多个项目**：默认只展开当前项目，其他项目仍占一行；信息仍多，也仍是「管理台」。否决。
- **项目标签页 + 当前项目全部任务**：层级少，但顶部多一排标签，项目多时拥挤；任务仍无重点。否决，改为单项目切换器。
- **状态优先的扁平任务队列**：最贴「现在做什么」，但打散项目树和同项目排序心智；否决。
- **当前任务只在顶部置顶、从原分组移出**：会让分组数量与原位置对不上；保留两份（快捷卡 + 原行）更直接。
- **切项目同时切官方会话**：会把「浏览视图」误当成「进入任务」；明确禁止。

## Consequences

- 项目区重心从全量概览变为行动焦点：同时只能看到一个项目的任务，其他项目靠切换器；全量查看去工作台主区。
- 置顶当前任务与它所在分组会同时出现（用户要求的置顶卡是额外快捷行）。
- 活动判定以 status doing 为显式信号；运行态读取官方 `sessionStatus` 快照与 `sessions[].running` fallback。
- 纯 client 行为变化：无需完整重开 Desktop，刷新页面加载即可；state schema 未变。
- 旧项目折叠 localStorage 键忽略，不影响已存数据；新展开偏好按项目持久化。
