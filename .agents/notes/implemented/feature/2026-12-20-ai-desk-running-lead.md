# Agent Note: 会话运行中占用任务左侧状态槽

Status: implemented

部分被 [项目区运行态统一用官方 StateDot 占左侧槽](2026-12-21-ai-desk-runtime-state-dot.md) 取代：运行中不再使用自绘 spinner，且所有运行态都使用官方 `StateDot` 占据左侧状态槽。下方保留原决策记录。

## Problem

任务/子任务绑定会话正在运行时，右侧会出现一个「运行中」文字徽标，既重复又抢注意力。用户提出：不需要右侧文字，直接替换左侧的蓝色状态方框。视觉上任务状态因此多了一个只读状态「会话正在运行」。

## Decision

- 判定仍用 `runtimeOf(sessionId)?.kind === 'running'`（官方 sessionStatus 优先，`sessions[id].running` fallback）。「等待审批 / 等待回答 / 等待确认」因 `runtimeOf` 优先返回 `pending`，不占左侧；它们和「上次执行失败 / 有新回复」继续显示在名字后的右侧徽标。
- 任务/子任务 `running === true` 时：左侧 `.dadp-leadBase` 内的用户状态方框（todo 灰框 / doing 蓝框 / done 绿勾）替换为 `IconLoadingOutlineRegular` 16px + `.dadp-leadSpin`（1.2s 旋转，复用 `dadpSpin`；prefers-reduced-motion 停转）。颜色借 `TASK_STATUS_META.doing.color` 的蓝色；运行结束恢复原状态图标。
- 任务/子任务行把 `renderRuntimeBadge(sessionId, true)` 的 `true` 传为 `hideRunning`：`running` 不输出右侧文字/小 spinner；其它 runtime kind 仍输出。未归属会话行仍调用 `renderRuntimeBadge(sessionId)`，保留「运行中」右侧徽标（这里左侧是会话气泡，不是任务状态槽）。
- `status` / store / state schema 都不变：running 是只读视觉覆盖，不是第四个可选任务状态。菜单的「下一步」仍按底层 `status` 走；切回、暂停/结束会话后自动回到底层状态图标。
- 无可见文字：lead 有 `title`（`会话运行中 · 任务状态：<label>`），行内加 `.dadp-srOnly` 文本（`会话运行中（任务状态：<label>）`）供读屏。
- 有子任务的任务仍沿用 hover 时 lead 让位给官方展开三角的规则（`.dadp-leadBase` display none）；移开/键盘聚焦后回到 spinner。

## Alternatives

- 把 running 加进 `status` 自枚举/DB：否；它由会话实时状态派生，用户状态不能被它自动改写。
- 仅改颜色或加第三个徽标：用户明确要替换左侧状态位；重复文字删掉。
- 把 pending/failed/unread 也塞进左侧：未获确认；本轮只搬 running，其它继续右侧文字。

## Consequences

- 不改任何写入/迁移/协议，无需重启 host；client-only，刷新页面即可。
- running 覆盖期间用户看不到底层 todo/doing/done 图标（可从菜单、工作台详情或读屏文案得到）。同一行有任务状态改变（菜单）时仍显示该状态，直到 running 结束。
- Workbench 的任务行/详情没有 runtime badge，也未画左侧 spinner：本次只改项目区的任务/子任务行。
