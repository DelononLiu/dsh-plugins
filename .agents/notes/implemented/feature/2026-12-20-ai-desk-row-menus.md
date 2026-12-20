# Agent Note: 项目区 项目/任务 行的 ⋯ 菜单

Status: implemented

> 入口已扩展为 `⋯` 或右键，见 [项目 / 任务行右键菜单](2026-12-20-ai-desk-row-context-menu.md)。

> 数据/交互已由 [任务 → 可选子任务 → 单会话](2026-12-20-ai-desk-task-subtasks.md) 取代（任务/子任务各最多 1 个会话，不渲染会话行）；本 note 保留当时的决策与理由。

## Problem

项目区和任务行只有 hover 的 `＋`/`×` 快捷动作，用户找不到重命名、删除、移动任务到项目等常用管理动作；项目/任务数据放在 `$DSH_HOME/ai-desk/state.json`，编辑和删除也缺少 UI。

## Decision

- 项目行与任务行的 hover 动作区末尾（`＋` 之前）增加 `⋯` 按钮，使用官方 `IconEllipsisOutlineRegular` 与 `MenuItemButton` 风格；菜单是挂在 body 的自绘浮层（滚到哪都能完整显示，点击外部/Esc 关闭）。
- 项目菜单：**新建任务、重命名项目…、删除项目…**；任务菜单：**重命名任务…、移动到项目…、删除任务…**。`✏️`/trash/plus 用官方 primitives 图标，删除项用错误色。
- 重命名：弹窗输入，自动全选，空值或未改时按钮禁用，Enter/点击「重命名」调 `renameProject`/`renameTask`。删除：确认弹窗说明后果；项目删除级联项目下的任务，**不删会话/工作区**；任务删除只解除会话关联。移动：列出其他项目，调新 store action `moveTask`（改 projectId、保留 sessionIds），成功后展开目标项目。
- 菜单浮层位置由按钮 `getBoundingClientRect()` 计算，空间不够时翻到上方。`rowMenu` 打开时给行加 `dadp-menuOpen`，保持动作区可见。

## Alternatives

- 把 `关联会话…` 也放进任务菜单：与 hover 的 `＋` 重复；不做。
- 用 `window.prompt` 做重命名：不可控、Electron 下不一致；用弹窗 input。
- 删除项目时保留孤儿任务：会让任务没有归属项目，否决；级联删除但明确说明会话不受影响。
- 改名/删除放进项目页：常用高频操作离行太远，放 `⋯` 菜单更快。

## Consequences

- `projectId` 现在可以通过 `moveTask` 改写；`task.updatedAt` 更新；会话/工作区不动。
- 删项目/任务的 `expandedTasks`/`collapsedProjects` localStorage 里可能留有失效 id，无害。
- 菜单/弹窗是目前最小样式；没有键盘方向键走查；Enter/Esc、外部点击已处理。
