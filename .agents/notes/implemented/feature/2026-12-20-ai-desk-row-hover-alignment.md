# Agent Note: 项目区行交互对齐官方工作区

Status: implemented

> 数据/交互已由 [任务 → 可选子任务 → 单会话](2026-12-20-ai-desk-task-subtasks.md) 取代（任务/子任务各最多 1 个会话，不渲染会话行）；本 note 保留当时的决策与理由。

## Problem

项目区第一版把展开三角、`＋`、`×`、计数常显；官方「工作区」是“默认类型图标，hover 换成展开三角；右侧操作区只在 hover 时出现”。用户要求三类行（项目、任务、任务下的会话）都按这个风格，且整行可点击展开/收起。

## Decision

- 项目行：左 16px 槽默认 `IconLayersOutlineRegular`（用户从候选中选 A；不再用工作区的文件夹图标）；任务行：默认 `IconGoalOutlineRegular`（靶心）；hover 时换成官方 `IconTriangleRightFillRegular`（展开时 `rotate(90deg)`，150ms）。尺寸/行高/图标槽沿用官方工作区（32px 行、16px 槽、`--dsh-sidebar-label-gap`）。
- 会话行：左固定气泡图标；右侧常态 `[工作区]` 角标，hover 时隐藏、换成 `×` 解除关联。
- 右侧操作区 `.dadp-actions` 默认 `display:none`，`@media (hover:hover)` 的 `:hover` 才显示；键盘模态（`html[data-input-modality=keyboard]`）的 `:focus-within` 同样显示。触屏（`hover:none`）去掉常量 `×` 常显。
- 项目/任务整行 `onClick` 切换展开；会话整行 `onClick` 打开会话；行内 `Enter`/`Space` 同效。动作按钮容器 `stopPropagation`，不触发行切换。展开状态继续存 localStorage。
- 去掉项目行的任务计数与任务行的会话计数；需要时放在 tooltip 或后续版本。

## Alternatives

- 保留常显箭头/按钮（第一版）：用户明确要求照官方工作区 hover 交互；否决。
- 只在图标上绑定 click、标题不响应：不符合“整条区域都可折叠展开”；否决。
- 仅 `hover` 显示、不给键盘焦点入口：会挡键盘用户，沿用官方键盘模态 focus 规则。

## Consequences

- 鼠标离开行后操作区隐藏；键盘 Tab 到行时（键盘模态）操作区可见，能 Tab 到行内按钮。
- 常显计数与 `×` 不再显示，减少了视觉噪声；任务/项目计数可在后续 hover 卡或菜单中补回。
- 图标来自 `@deepseek-ai/dsh-client-ui-primitives` 的官方导出；若内核更名需同步。

项目/任务行菜单见 [ai-desk-row-menus](2026-12-20-ai-desk-row-menus.md)。
