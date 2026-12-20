# Agent Note: 新建任务后本地选中新节点（不新建/不绑定会话）

Status: implemented

> 后续变更：创建成功后改为自动进入新会话输入页；会创建 blank 草稿会话并在 UI 上按未绑定处理到首条消息。见 [blank 草稿不算已绑定](2026-12-20-ai-desk-blank-draft-unbound.md)。本 note 中「不创建/不绑定会话」的表述由该 note 取代。

## Problem

新建任务（回车提交）后列表里出现新节点，但「选中」一直按官方主视图当前会话的 `retainedBy.mainView` 推导。新任务没有会话、当前主视图仍是旧会话，所以高亮留在上一个任务上；用户要求此时选中状态位于新建任务。另一方面，用户澄清新建任务本身不应绑定会话，点击未绑定任务才进入新会话界面。

## Decision

- `createTask` / `createSubtask` 仍创建 `sessionId: null` 的节点，不创建会话、不 linkSession；点击未绑定任务仍走既有 `createNewSession`（官方新会话界面 + callback 草稿）流程。
- `ProjectsSection` 新增组件本地 `selectedTaskId`。`runAction` 成功时（只对 `createTask` / `createSubtask`）用返回 state 中不在旧 `tasks` id 集合里的新节点 id 调 `setSelectedTaskId(created.id)`；回车（`commitEdit`）和按钮都走同一个 `runAction`，所以都会选中。
- 选中派生：`highlightedTaskId = selectedTaskId !== null && tasks.some(id 匹配) ? selectedTaskId : null`；`selectedSessionId = highlightedTaskId === null ? currentSessionId : undefined`。任务/子任务用 `highlightedTaskId !== null ? task.id === highlightedTaskId : sessionId === selectedSessionId`；未归属会话行也用 `selectedSessionId`，所以旧会话的 `.dadp-selected` 也暂时让位，不会同时高亮两个。
- `useEffect(() => setSelectedTaskId(null), [currentSessionId])`：主视图会话改变后清掉本地选择，回到官方会话驱动的选中。新建任务不会改 currentSessionId，所以新选中会保持。`openTaskSession`（点任意任务行、pinned strip open-task）也先清本地选择，处理“点了当前已经是 mainView 的旧会话，currentSessionId 没变化”的情况，让点击的任务重新按会话驱动选中。
- 只存在组件 local state：刷新/重开不保留（刷新后会按当前会话高亮）。只覆盖项目区；工作台没有选中态。旧 `currentSessionId` 仍用于 cwd/新会话工作区/草稿等其它逻辑，不改。

## Alternatives

- 为了能选中而新建/绑定会话：用户明确反对——此时不应有会话；否决。
- 把选定写进 state/新增字段：选中是 UI 瞬时态，不需要持久化、也不该升 schema；否决。
- 只改 CSS 或把新任务置顶后不处理选中：无法满足「选中在新任务」，旧会话高亮仍会显示；否决。

## Consequences

- 回车创建（以及已有的按钮提交）后新任务/子任务立即有 `.dadp-selected` + `aria-selected`，尽管 `sessionId` 仍是 null。
- 用户在别处切换会话后，临时选择被清掉，以官方当前会话为准；如果用户点击另一个无会话任务，按现有规则新建会话后 currentSessionId 改变，选中自然落到该任务。
- Host store 的新排序改动仍需重启才能看到「新建后第一位」；本地选中是 client-only。
