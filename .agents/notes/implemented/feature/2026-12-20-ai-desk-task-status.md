# Agent Note: 任务状态图标与当前任务选中

Status: implemented

> 状态菜单已收成单个「下一步」动作（不再列两个非当前状态），见 [状态菜单只显示下一步](2026-12-20-ai-desk-status-next-action.md)。

> 状态图标已由 [三态自绘圆角方框](2026-12-20-ai-desk-task-status-checkbox.md) 取代（原来的靶心/loading/圆框勾不再用）。

## Problem

用户要求任务/子任务左侧显示任务状态，并让「点击任务（打开它的会话）后，当前任务表现为选中」。状态只能用用户可见、可修改的字段表达；选中不能只由本组件记住上次点击，因为同一会话也可能从官方工作区打开、切换会话或由其他入口进入。

## Decision

- State v3 给每个任务节点加 `status: 'todo' | 'doing' | 'done'`，默认 `todo`；`setTaskStatus` 是显式用户动作，**不**从会话/AI TODO 推导。v1 经既有 v1→v2 迁移，再走 v2→v3（补默认 todo）；v1/v2 文件读取时内存迁移，首次写 action 后落盘为 v3。
- 左侧 lead 槽直接变成状态图标：`todo` = `IconGoalOutlineRegular` 灰、`doing` = `IconLoadingOutlineRegular` 蓝、`done` = `IconCheckCircleFillRegular` 绿。形状与颜色一起表达，不只靠颜色；子任务同用状态图标（不再用清单图标做类型区分），层级由缩进表达；根任务有子任务时 hover 仍显示官方三角并只由它切换展开。
- `⋯` 菜单列出**非当前**的两个状态操作「标记为待办/进行中/已完成」，点击调用 `setTaskStatus`；当前状态由左侧图标表示。菜单为纯用户动作，未接 AI 自动状态。
- 选中状态从官方会话快照 `sessions.byId[*].retainedBy.mainView` 派生（按官方 `currentRowSessionId` 的 subagent/side parent 追溯），找 `task.sessionId === currentSessionId` 的节点加 `dadp-selected` 背景与 `aria-selected`；token 与官方 session 行相同（`--dsw-alias-interactive-bg-hover`）。根任务或子任务只高亮真正绑定的那一行。
- 给行加 `data-task-status` 供 CSS/诊断；打开会话仍走 `ctx.uiWorkspace.openSession(sessionId)`。

## Alternatives

- 同一靶心只改颜色：色弱不能区分、done 的语义也弱；否决。
- 叠加状态点/徽章：会像先前被否的「层叠 + 小加号」组合一样脏；把 lead 槽直接当状态图标更干净。
- 用本地 state 记录 selected id：从官方工作区打开同一会话、前进/返回时会对不上；以官方 retainedBy 为准。
- 四态（加 blocked）：用户同意先上三态；等真的需要再加 `blocked`（有警告三角样式可复用）。

## Consequences

- 需要再重启一次 DSH host 加载 v3 store 和 `setTaskStatus`；刷新页面拿到新 client 后会先看到 todo 默认图标，但改状态要等 host 重启完成。
- 没有会话的任务/子任务没有 current session 可匹配，不会显示选中背景；点它仍打开选会话框。
- 选中跟随当前主视图会话；如果该任务被搜索过滤掉，自然看不到高亮。
- v3 的 `status` 不参与搜索；后续进度可由子任务 status 统计。
