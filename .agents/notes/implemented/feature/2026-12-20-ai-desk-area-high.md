# Agent Note: 项目区高优先级补全（归档 / 未归属 / 运行态 / 菜单分组）

Status: implemented

> 后续简化：有会话时只保留「解除会话关联」；解除后变为未绑定，再显示「新建会话并绑定… / 选择已有会话…」。见 [任务菜单会话动作简化](2026-12-20-ai-desk-task-menu-unlink-first.md)。

> 后续调整：任务菜单已去掉「打开会话」，会话动作按是否绑定条件显示；见 [任务菜单去掉「打开会话」](2026-12-20-ai-desk-task-menu-session-actions.md)。

> 后续调整：running 的运行态已改为占用左侧任务状态槽（只读视觉态），右侧只在非 running 时显示文字徽标；见 [会话运行中占用任务左侧状态槽](2026-12-20-ai-desk-running-lead.md)。本文中「运行态不覆盖左侧」的旧表述由该 note 取代。

> 后续调整：全部运行态统一为官方 `StateDot` 占左侧槽（running / pending / failed / unread），右侧文字徽标已移除；见 [项目区运行态统一用官方 StateDot 占左侧槽](2026-12-21-ai-desk-runtime-state-dot.md)。

## Problem

项目区主干闭环之后，用户确认了一批高优先级缺口：没有未归属会话入口（工作区一旦隐藏，临时会话看不到）、只有硬删除不能归档恢复、任务行没有会话运行态、上下文缺可读摘要/编辑入口；另外 `⋯`/右键菜单越来越长，缺少分组与「打开会话」「编辑信息」入口。

## Decision

- **State v5**：项目和任务/子任务都有 `archivedAt: string | null`（默认 `null`）；`archiveProject` / `restoreProject` / `archiveTask` / `restoreTask` 只写/清时间戳，不级联写子任务、不删会话。v1→v2→v3→v4→v5 内存迁移，v4 文件补 `archivedAt:null`。
- **归档视图**：默认隐藏 archived 项目（整棵）和 archived 任务/子任务；父任务归档时其子任务在视图里也隐藏（不修改子任务自身标记）。底部有「已归档（N）/ 隐藏已归档（N）」toggle（仅组件 state，不持久），显示 archived 节点时用 `.dadp-archivedRow` 变淡 +「已归档」标签；归档节点菜单显示「恢复项目/恢复任务/恢复子任务」。项目进度只统计非归档节点（含父归档的子树都不计）。
- **未归属会话**：复用 `availableSessionIds`（未绑定、非归档、非 blank、按 updatedAt 倒序、≤50），项目列表后渲染「未归属会话 N」分组。点击行调用 `uiWorkspace.openSession`，hover/keyboard focus 的链接按钮直接用 `openTaskPicker(sessionId)` 打开现有选择器手动绑定；搜索也会过滤该组标题。未归属行沿用 `dadp-row`/`.dadp-selected`/`.dadp-actions` 和当前任务选中。
  - 后续视觉收敛：分组头部复用项目行（`IconLayersOutlineRegular`，hover 换折叠三角、整行点击）；去掉 `.dadp-unassigned` 顶部横线；`unassignedCollapsed` 默认折叠并持久化在 `dsh.aiDesk.collapsedUnassigned`（缺省 `true`）；`searchActive` 时临时展开以呈现匹配。
- **会话运行态**：`ctx.get('uiSession')?.sessionStatus`（官方 `@deepseek-ai/dsh-client-ui-session-status`）的 `getSnapshot()`/`subscribe`；fallback 到列表 `sessions[id].running`。**client 返回的 `inject` 同时声明 `uiSession` 和 `uiSession.sessionStatus`**（manifest 的包级 client.inject 只添加这个包不够；缺服务声明会在 ProjectsSection 渲染时抛 `cannot get property "uiSession.sessionStatus" without inject`，整个项目区不显示）。`archivedAt` 判断用 `!= null`，兼容没有 v5 字段的旧 state 快照（undefined 不能当成 archived）。任务/子任务名字后显示独立 `.dadp-runtime-*` 徽标：pendingInteraction（approval/question/plan-review → 等待审批/等待回答/等待确认）、running（IconLoadingOutlineRegular 小 spinner + 运行中）、completionFailed（上次执行失败）、completionUnread（有新回复）。**不覆盖**左侧任务状态；没有状态时不渲染。
- **菜单重排**：`renderRowMenu` 用分隔线分区，`estimatedHeight` project 240 / task 450。
  - 项目：新建任务 / 重命名项目… / 编辑项目信息… / sep / 归档或恢复项目 / 删除项目…。
  - 根任务：打开会话（有 session 时第一项） / 下一步状态（单个） / 新建子任务 / 重命名 / 编辑任务信息… / sep / 新建会话并绑定… / 选择或更换会话… / 解除会话关联 / 移动到项目… / sep / 归档或恢复任务 / 删除任务…。
  - 子任务同上，但无新建子任务、无移动项目；有会话时同样有打开会话。
- **编辑信息入口**：项目「编辑项目信息…」/任务「编辑任务信息…」调用 `ctx.get('layout').selectPanel('ai-desk')` 切到工作台，并触发 `dsh-ai-desk:open-workbench-target`（detail `{kind:'project'|'task',id}`），同时写模块级 `pendingWorkbenchTarget` 以覆盖工作台首次挂载尚未监听的情况；WorkbenchView 的 effect 处理事件/pending 后调用 `openProject`/`openTask` 初始化草稿，直接进详情编辑。工作台已合并（合并后做了与归档的集成：WorkbenchView 的 projects/tasks 过滤已归档；其根任务/子任务展示也随过滤）。
- 其他小修：README 删除「还不能：归档」；加上 session-status 依赖；没有改 state 读写协议/路径。

## Alternatives

- 归档级联设子任务 archivedAt：恢复根时无法区分本来单独归档的子任务；采用「父归档在视图上传播、store 不级联」折中。
- 把归档做删除的软删字段名字：`archivedAt` 与状态/恢复区分清楚；仍保留现有硬删除（有确认弹窗）。
- 未归属会话做成独立 sidebar 顶层入口或工作台 inbox：先放项目区列表后（最小闭环，且用户要手动分配会话）；更多入口以后再说。
- 运行态覆盖左侧用户状态（绿色完成等）：用户明确分开；否决。
- 选中提示直接当未归属：未归属分组独立；用 `dadp-selected` 同样高亮当前会话。
- 引入子菜单/命令面板：这次只做分组 + 关键入口，避免再增 JS 状态复杂度。

## Consequences

- **必须重启 host 加载 v5 store / archive actions / session-status service**，刷新页面不够；client 仍只需刷新。
- v4→v5 自动补 `archivedAt:null`；旧数据没有丢失。
- 「已归档」toggle 是临时视图 state（刷新/重开恢复默认隐藏）；没有已归档计数时 toggle 不显示。
- 归档项目或根任务后，子节点可能仍带 archivedAt=null，但默认视图不可见（由 effective archived 集合派生）；`showArchived` 后能看到。
- 运行态徽标依赖官方 `uiSession.sessionStatus`，拿不到时只有 fallback running；pending/失败/未读暂不显示。会随 status 订阅 rerender。
- 菜单投影高度估算；极小窗口仍需另行测量/滚动优化。
- 工作台已合并且在本次 rebase 后直接把编辑入口接到详情；归档后的项目/任务会从工作台总览与项目详情中消失（与项目区一致），恢复只在项目区「已归档」视图中操作。
