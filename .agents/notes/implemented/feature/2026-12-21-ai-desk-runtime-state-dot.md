# Agent Note: 项目区运行态统一用官方 StateDot 占左侧槽

Status: implemented

## Problem

项目区只有运行中的任务/子任务把左侧状态方框换成自绘的 `IconLoadingOutlineRegular` 转圈，等待审批、上次执行失败、有新回复仍是名字后的文字徽标；主对话和未归属会话也仍把运行中放在右侧。同一类运行态分成两套位置和两套图形，与官方「工作区」会话行的左侧状态指示不一致。官方工作区的行使用 `@deepseek-ai/dsh-client-ui-primitives` 的 `StateDot`：`ongoing` 是动画圆环，`done` 是绿点，`warning` / `error` 是黄点 / 红点。

## Decision

- `runtimeOf(sessionId)` 保持 `pending > running > failed > unread` 的优先级和原有文案，并返回 `StateDot` 的 `state`：`pending` → `warning`、`running` → `ongoing`、`failed` → `error`、`unread` → `done`。`running` 仍由 `sessionStatus.running` 或 `sessions[id].running` 决定。
- 从 `@deepseek-ai/dsh-client-ui-primitives` 引入官方 `StateDot`，不传 `size`（`ongoing` 默认 14px，其余状态点默认 10px），不另画图标、不自定义颜色或动画。
- `StateDot` 占据行首的 16px 槽：任务/子任务替换 `TaskStatusIcon`（运行态存在时盖住待办/进行中/已完成方框），主对话替换 `IconNewChatOutlineRegular`，未归属会话替换气泡；无运行态时恢复原图标。任务/子任务有子任务时，悬停仍让位给官方展开三角。
- 移除 `renderRuntimeBadge`、`.dadp-runtime*`、`.dadp-leadSpin` 和 `dadpSpin`；右侧不再显示运行态文字徽标。
- 运行态仍只读，不写 `status` / store；`title` 和 `.dadp-srOnly` 保留可访问的状态文案。
- 本次只改项目区；工作台和 focus 置顶区不在范围内。

本 note 取代 [会话运行中占用任务左侧状态槽](2026-12-20-ai-desk-running-lead.md) 中「只有 running 占左侧、其它运行态继续在右侧」的决定。

## Alternatives

- 保留自绘 `IconLoadingOutlineRegular` 转圈，只把未读文字换成圆点：与官方工作区的运行态图形不一致。
- 运行态作为第二个图标放在任务状态方框旁边：左侧槽会从 16px 变宽，任务行与主对话/未归属会话的标题不再同轨；官方工作区是在运行态出现时由它占据首槽。
- 只搬运行中和未读，等待审批/失败仍在右侧：同一组运行态的规则被拆成两套。否决。

## Consequences

- 不改任何写入、迁移、协议或注入服务；client-only，刷新页面即可。
- 有运行态时用户看不到底层待办/进行中/已完成方框（可从菜单、工作台详情或读屏文案得到）；运行态结束后恢复。`status` 本身不变化。
- 主对话和未归属会话的左侧图标在运行态期间被替换，其它时间保持原图标。
- 验证：`node --check packages/dsh-ai-desk/client.js`、`node --test packages/dsh-ai-desk/test/*.test.mjs`；测试断言官方 `StateDot` 的四种 state 映射、左侧接管与右侧徽标移除。
