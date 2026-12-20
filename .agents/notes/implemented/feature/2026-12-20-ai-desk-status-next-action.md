# Agent Note: 任务菜单的状态项只显示「下一步」

Status: implemented

## Problem

状态改成三态后，任务 `⋯` / 右键菜单会列出所有非当前状态（通常两项：“标记为进行中 / 标记为已完成”）。用户觉得菜单太长、选择成本高，只需要一个“当前任务的下一个状态”。

## Decision

- 用单个状态动作替换循环：`todo → doing`（`标记为进行中`）、`doing → done`（`标记为已完成`）、`done → todo`（`重新打开（待办）`）。已完成没有更高的下一状态，保留“重新打开”以免误点完成后无法恢复。
- 只渲染一个菜单按钮 `key:'status-next'`，图标/颜色取**目标状态**的 `TASK_STATUS_META`（蓝空框→绿勾/绿勾→灰空框），仍调 `setTaskStatus`；`setRowMenu(null)` 后退出。项目菜单不变，子任务与根任务同一规则。
- 状态字段/迁移/图标均沿用 [task-status note](2026-12-20-ai-desk-task-status.md) 与 [checkbox note](2026-12-20-ai-desk-task-status-checkbox.md)；仅改菜单显示项。

## Alternatives

- 显示所有非当前状态（旧）：信息全但菜单冗余，用户否。
- 只允许 todo→doing→done、done 后不给操作：误点完成无法回退；否决，保留 reopen。
- 用下拉子菜单：仍比一个按钮慢；不做。

## Consequences

- 菜单高度降低一项；`estimatedHeight` 仍按任务菜单 330 的保守值。
- 不再支持从 todo 直接跳 done，或从 done 直接跳 doing；要改需多次点“下一步”/reopen。当前用户要求接受。
