# Agent Note: `/handoff #任务名 内容` 跨任务分派命令

Status: superseded by [2026-12-21-ai-desk-handoff-model-tool.md](2026-12-21-ai-desk-handoff-model-tool.md)

## Problem

用户想从当前任务会话把另一块工作交给另一个任务：先尝试 `@工作台设计`，但 `@` 已经是官方「引用会话」、会插入 `引用会话 · 工作台设计`。需要独立语法，并且真的把消息送进目标任务的会话，而不只是引用。用户确认命令名为 `handoff`、语法为 `/handoff #工作台设计 …`。

## Decision

- 注册 Host 斜杠命令 **`handoff`**（`index.js` 的 `inject` 增加 `commands` + `sessionController`），不是改 `@` 的会话引用。DSH host 命令名只允许 `[a-z][a-z0-9_-]*`，因此不能直接叫 `/分派任务`；`#` 任务前缀、用户接受 `/handoff`。
- `src/handoff.js`：`parseHandoffInput(rawInput, tasks, projects)` 先 trim，要求 `#`；用**最长匹配**已知任务标题（标题可含空格；`工作台设计` 胜过 `工作台`），标题后必须是空白；余下非空文本是分派内容。同名多个任务时返回带项目名的错误不猜。`createHandoffCommand({ sessionController, stateFile })` 提供 definition：`input.hint: '#任务名 分派内容'`；handler 读取 `readState(stateFile).tasks`，要求目标有 `sessionId`、拒绝分派给当前会话所属任务，再发。
- 投递用官方 `SessionController.prompt`（Host 服务）/ 其远端 `session/prompt` 的同一 request 形状：
  `ctx.sessionController.prompt({ requestId: randomUUID(), sessionId: target.sessionId, mode: 'queue', content: [{ type: 'text', text }] }, invocation.signal)`。
  `mode:'queue'` 让正在运行的目标排到本轮之后；不抢断。消息 body 前加 `【来自任务：<来源任务 title>】\n`（来源 task 用 `invocation.agent.session?.id ?? invocation.agent?.id` 匹配 `sessionId`；找不到则 `【任务分派】`）。
- Command handler 只返回 `CommandResult`：成功文本含目标任务及项目；不可解析/未绑定/自指/prompt 异常返回 `kind:'error'`。它不改 ai-desk state（不写 handoff 记录，也没有收件箱）；命令生命周期会记在来源会话的 `command/run|done`，但这是 official command 机制，**不会发给来源模型**。
- 没做 `#` 的 task picker/补全、没做 `handoff` 收件箱/记录/确认框。先保证内联字面语法和发送链路。

## Alternatives

- 复用 `@`：官方 `@` 已经引用会话（用户截图的同名会话），冲突；否决。
- 客户端 `commandUi`：client contribution 只允许裸调用（action/popupSelect），不能解析 `/handoff #… 内容` 的一行 rawInput；Host command 才有 `rawInput`。故用 Host `commands.register`。
- 用 `uiWorkspace.startSession` / 打开目标窗口：会切换当前视图，用户要的是后台发送；否决。
- `mode:'steer'`：会打断目标正在运行的轮次；V1 用 `'queue'`。
- 创建新的 target 空会话：目标必须已有 session；没有时返回明确错误让用户先绑定（不擅自创建）。否决自动创建。

## Consequences

- 需要**完整重启 DSH Host** 后新 `inject`/命令才生效；不是刷新页面即可。
- 当前 state v7 不动、无迁移；任务标题变更/重名立刻影响解析（每次 handler 读 state）。标题同名需改名；没有按项目限定的 # 语法。
- 发送后目标会话收到一条普通 `user` 消息（带来源前缀），目标会话历史/模型就跟有人在那里输入了一样；来源模型不参与。
- 没有 handoff 历史/收件箱/回执持久化，目标会话里的消息是唯一双方可追溯的记录（加上来源的 command 日志）。
