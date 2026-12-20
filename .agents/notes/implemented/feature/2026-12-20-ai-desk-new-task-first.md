# Agent Note: 新任务 / 子任务创建后排在同级第一位

Status: implemented

> 后续变更：创建成功后改为自动进入新会话输入页；会创建 blank 草稿会话并在 UI 上按未绑定处理到首条消息。见 [blank 草稿不算已绑定](2026-12-20-ai-desk-blank-draft-unbound.md)。本 note 中「不创建/不绑定会话」的表述由该 note 取代。

> 后续补充：新建任务/子任务成功后还会在项目区本地选中新节点（不创建、不绑定会话），见 [新建任务后本地选中新节点](2026-12-20-ai-desk-new-task-selected.md)。

## Problem

工作台/项目区列表按 `tasks` 数组顺序显示；`createTask` / `createSubtask` 之前用 `push`，按回车创建的新任务总出现在同级列表末尾。用户希望新建后立刻在第一行看到它。

## Decision

- `createTask`、`createSubtask` 的 `state.tasks.push` 改为 `state.tasks.unshift`：新节点进入数组最前，在各 `projectId + parentTaskId` sibling 组中排第一。已有节点的相对顺序不变，其他项目/父级的显示顺序不变（过滤后它们仍按数组顺序）。
- 数组顺序仍同时是显示顺序；不新增 order 字段、不改 state schema/版本。既有 `reorderTask`、拖动排序、归档过滤逻辑照旧。
- 新任务创建时仍是未绑定会话（`sessionId: null`），该排序改动不触及会话/状态/上下文。
- 测试：更新 reorder 测试对创建顺序的预期（创建 a,b,c → 显示 c,b,a），并单独断言 root/subtask 新节点都在同级第一位。

## Alternatives

- 在客户端显示时倒序或按 createdAt 排序：会让既有拖动手工顺序失真，且未改 store 时刷新后顺序不一致；否决。
- 写 `order` 字段：需要升级 schema；数组顺序已足够。
- 只对新任务设临时「靠前」：不持久，刷新回到底部；否决。

## Consequences

- Host 侧 store 改动，需完全退出重开 DSH Desktop（加载新 store）后生效；client 无需额外改动（继续用 state 数组顺序）。
- 用户最终选择的显示顺序仍可由拖动/reorderTask 改，新插入只影响刚创建那一刻。
