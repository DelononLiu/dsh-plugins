# Agent Note: 新建后自动进新会话输入页；blank 草稿不算已绑定

Status: implemented

## Problem

上一轮只在新任务创建后本地高亮它，主视图仍停在旧会话；用户要求回车后直接进入新任务的新会话输入框页面。同时，点击未绑定任务会 `sessions.create` 一个 blank 会话并立刻 `linkSession`，菜单马上出现「解除会话关联」；用户认为还没有发第一条消息、会话还没真正开始，不该显示为已绑定。

## Decision

- `runAction` 对 `createTask` / `createSubtask` 成功后的处理：先 `setSelectedTaskId(created.id)`，再 `void createNewSession(created)`，自动进入该任务的新会话输入页。仍由 `createNewSession` 的 `requestDraftInitialization` 预填上下文、不自动发送。
- **blank 草稿不算已绑定**（不改 store/schema）：
  - 任务菜单的 `hasSession` 增加 `sessions[task.sessionId]?.blank !== true`。刚打开的新会话输入页是 `blank` 会话，菜单仍显示「新建会话并绑定…」「绑定已有会话」，不显示「解除会话关联」。
  - 工作台任务详情的「绑定会话」判定也把 `sessions[task.sessionId]?.blank === true` 当未绑定，不暴露空白会话标题/打开按钮。
  - 首条消息发出后 `sessions.list` 订阅更新，summary 的 `blank` 变为 false；菜单自动切到「解除会话关联」，无需额外 link 逻辑。
- **内部仍有 blank 会话**：DSH 官方新会话页面必须有一个 blank session 承载 composer/draft，所以 `createNewSession` 仍创建 session 并 `linkSession` 写 `task.sessionId`；产品语义的「未绑定」指还没有非空白会话。`openTaskSession` 仍按 `task.sessionId` 打开已有 blank；它不会再创建第二个会话。
- 选中：创建后 `selectedTaskId` 先选新节点；自动 `openSession` 后 `currentSessionId` 变化、本地 selectedTaskId 被清空，但 blank 已 link 到新任务，按会话选中仍然落在该任务。
- 点击任意任务行仍先清本地 `selectedTaskId`；`currentSessionId` 改变时也清。Workbench 的 task detail 只改 blank 判定，未做运行态/选中。

## Alternatives

- 只本地选中但不自动打开：用户实际测试后明确要主视图进新会话输入页；否决。
- 不 link 会话、用内存/本地映射待首条消息后再 `linkSession`：可让 `task.sessionId` 更早保持 null，但需要额外 pending map、首条消息检测和刷新恢复；且 DSH 官方会复用 blank，风险更大。采用「blank 草稿按未绑定」的 UI 语义。
- 不做 blank 判定、一 link 就显示已绑定：用户明确说「此时会话还没有新建」，会过早出现解除会话关联；否决。

## Consequences

- 新建 task/subtask 回车或按钮提交后：新节点已在同级第一位（需 host 新 store）、本地选中并自动打开官方新会话输入页。
- 首条消息发出前：菜单仍是未绑定两项，工作台也显示还没有绑定会话；但 `state.json` 里该 task 的 `sessionId` 已经指向 blank session。看数据时要知道 blank 才可判定「真正已绑定」。
- 若用户放弃 blank 草稿去新建/绑定别的会话，旧 blank 会话留在工作区（非当前 blank 在官方侧仍按官方规则显示），不自动清理。
- 只是 client 逻辑（菜单/工作台判断/创建后的调用）；需要刷新页面加载。上轮 store 排序仍需重启 host。
