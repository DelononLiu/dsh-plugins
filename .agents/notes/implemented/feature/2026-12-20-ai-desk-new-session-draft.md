# ai-desk：未绑定任务直接进官方新会话界面并预填任务标题

## 背景

> 后续新增的 [项目 / 任务上下文](2026-12-20-ai-desk-task-context.md) 已把预填从 `task.title` 扩成 `buildTaskDraftPrompt(task, project)`（项目背景 + 任务目标/上下文/验收，空字段省略）；创建流程仍不自动发送。

上一版 [未绑定任务点击新建会话](2026-12-20-ai-desk-new-session-binding.md) 做了一个自绘「新建会话」弹窗（工作区下拉、提示词 textarea、创建按钮）。用户澄清：不是要这个弹窗——**点击未绑定任务应该直接显示官方的「新会话」界面**；只要在输入框里预填任务描述，等用户自己按回车发送。

## 决策

- 删除自绘「新建会话」modal 及其 workspace/prompt/error 状态；`createNewSession(task)` 直接执行：
  1. 取当前会话 cwd 对应的 workspace，否则第一个 workspace（沿用 f1370be 的选择）。
  2. `ctx.sessions.create({ workspaceId })` → `ctx.uiWorkspace.openSession(sessionId)`，打开官方的空白会话 = 新会话界面。
  3. `ctx.sessions.binding(sessionId)` + `ctx.get('conversation').input.requestDraftInitialization(binding, { prompt: task.title, whenDraftExists: 'replace' })`，通过官方 `DraftInitializationOptions` 只把**任务标题**写进 composer 草稿，不调用 `send`、不自动回车。
  4. `runAction({ action: 'linkSession', taskId: task.id, sessionId })` 立即绑定；绑定/草稿失败使用现有 `setError`，成功由官方界面表现。
- 任务目前没有单独的 description 字段，`prompt` 用 `task.title`；以后有描述可替换或拼接。
- 菜单「新建会话并绑定…」与左键未绑定任务走同一个 `createNewSession(task)`；`选择已有会话… / 更换会话…` 原 picker 保留。之前的自绘 modal 代码、`newSessionTask/WorkspaceId/Prompt/Error` state 全部移除；`creatingSession` 继续作为防重复点击 guard。
- 只有 `whenDraftExists: 'replace'` 保证有旧草稿时也被任务标题替换；这是新会话（刚创建的空白）上的草稿，不影响别的会话。

## 备选与否决

- 继续用自绘 modal：用户明确不要，改用官方界面；否决。
- 用 `uiWorkspace.startSession(workspaceId,{prompt})` 打开：它会复用该 workspace 的第一个 reusable blank session，可能正好是另一个任务已绑定的 blank；我们已用 `sessions.create` 拿到新 session，再 `openSession`，确保绑定对象确定。否决（虽然 draft API 是同一个）。
- 自动 `scope.conversation.send(prompt)`：用户要求等自己按回车；不做。
- 保留 workspace 下拉：用户要直接进新会话界面；不改。

## 验证与限制

- `node --test packages/dsh-ai-desk/test/*.test.mjs`；`client-source.test.mjs` 断言预填通过 `requestDraftInitialization`、不出现自动 send/旧 modal；待 UI 手测。
- `conversation.input.requestDraftInitialization` 需已 retained binding；调用在 `openSession` 后立即进行，失败会 `setError` 但链接照常尝试。
- 每次点击未绑定任务都会 `sessions.create` 一个新 blank（即便前一个已绑空会话）；不与官方 reusable blank 冲突，但可能积累空白会话，后续可考虑复用本任务已绑定 blank。
