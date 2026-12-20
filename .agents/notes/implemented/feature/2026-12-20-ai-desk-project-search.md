# Agent Note: 项目区 搜索项目/任务/会话

Status: implemented

> 数据/交互已由 [任务 → 可选子任务 → 单会话](2026-12-20-ai-desk-task-subtasks.md) 取代（任务/子任务各最多 1 个会话，不渲染会话行）；本 note 保留当时的决策与理由。

> 默认形态已被 [点击展开搜索](2026-12-20-ai-desk-search-expand.md) 调整：默认只显示图标，点击后才展开输入框；筛选算法与范围沿用本 note。

## Problem

项目区已有完整的 项目 → 任务 → 会话 树，但树可能很长，用户没有按名字找项目/任务/会话的入口。用户要求在「新建项目」左边放搜索图标和 placeholder「搜索项目/任务/会话」。

## Decision

- `项目区` header 在标题与新项目按钮之间放一个 inline `type=search` 输入框，配官方 `IconSearchOutlineRegular`，placeholder/aria-label 均为「搜索项目/任务/会话」。
- 筛选在客户端基于当前 `state` 与 `ctx.sessions.list` 快照完成（不请求后端），`trim().toLowerCase()` 后包含匹配；标题/会话 `displayTitle` 都是搜索面。
- 命中时保留祖先：项目名命中显示整个项目；任务名命中显示该任务（及其所有会话）；只有会话命中时复制一份 `task`、只带命中 `sessionIds`。搜索期间强制展开命中层级；清空后回到原来的 localStorage 展开状态。
- 无命中时显示「没有匹配的项目、任务或会话」；搜索中按 Escape 清空；开始新建项目/任务时清空搜索。
- `<input type=search>` 保留浏览器原生清除按钮；搜索框高度 26，圆角与 hover/背景遵循侧栏 token。

## Alternatives

- 后端全文搜索：当前数据都在 client 快照里，立即可搜；后端搜索留到数据量/范围扩大时。
- 把搜索做成按钮弹层：用户明确要「新建项目左边」的 inline 位置；不做。
- 只显示命中的扁平行：失去 项目 → 任务 → 会话 的上下文；否决。

## Consequences

- 搜索态下点击行仍会写 localStorage 的展开状态，但视觉上命中层级保持强制展开；清空搜索后按已存状态显示。
- 搜索不含工作区名/会话正文，只搜显示的节点名。
