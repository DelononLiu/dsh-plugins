# Agent Note: `handoff` 改为进入上下文的模型工具

Status: implemented

Supersedes: [2026-12-21-ai-desk-handoff-command.md](2026-12-21-ai-desk-handoff-command.md)

## Problem

`/handoff` 曾注册为 Host 斜杠命令并成功把消息送进了目标任务会话。但 DSH 把 `command/run`、`command/done` 放在模型历史之外：来源会话的模型看不到这次分派，界面上只有 command 回执。用户要求“注册为进入上下文的”：让来源模型知道已分派，避免它不知道已经交接而重复做。DSH 没有“斜杠命令同时直接进模型上下文”的注册方式；能进入上下文的是模型发起的 tool call / result。

## Decision

- 删除旧 `ctx.commands.register({ name: 'handoff', ... })` 与 `/handoff` 输入入口；`inject` 从 `['webServer','commands','sessionController']` 改为 `['webServer','tools','sessionController']`。不改 `@`（官方会话引用）。
- `src/handoff.js` 改为 `createHandoffTool({ sessionController, stateFile })`，用 `ctx.tools.register(tool)` 注册模型工具 **`handoff`**，参数为 `{ task: string, content: string }`。工具描述明确只在用户明确要求“分派/转交”给另一个任务时调用；不要用于子任务/汇报；不要在当前会话重复做。
- `resolveHandoffTarget(query, tasks, projects)`：接受精确任务标题（开头 `#` 可带）、精确任务 id，或 `项目名 / 任务名`（用于同名消歧）。同名多任务返回包含项目与 id 的错误，不猜。
- `execute(args, exec)` 每次读 `readState(stateFile)`：校验非空 `task`/`content`；要求目标 `sessionId` 非空；用 `exec.agent.session?.id ?? exec.agent?.id` 找来源会话并拒绝自指；把当前来源任务作为 `from`（找不到时 `当前会话`）；目标标题作为 `to`；`content` 作为 `内容`。组装成一张 `【任务交接】` 交接单（5 行：header / from / to / 内容: / 正文）。调用 `ctx.sessionController.prompt({ requestId: randomUUID(), sessionId: target.sessionId, mode: 'queue', content: [{type:'text',text}] }, exec?.signal)`；成功返回 `{ text: '已分派给任务「…」…' + 空行 + 同一张交接单 }`，失败 throw Error（工具框架变成普通错误结果给模型）。
- 工具 output 的公开 schema 与 `dsh-ai-project` 的文本工具一致：`{ text: string }`，`render` 为纯 text block；`isConcurrencySafe: () => false`（会写另一个会话）。
- 不做 state 写入 / handoff 收件箱 / `#` 候选补全；这轮只换注册形态，让 tool call 和 tool result 自然进入来源模型上下文。

## Alternatives

- **保留斜杠命令 + 额外给来源会话发一条“已分派”的 user 消息**：会多触发一轮模型回复，且不是 tool call，否决。
- **保留 `/handoff` 作入口命令，回调再请求模型调工具**：可保留快速输入但只是把 slash 变入口，多一轮模型调用且复杂；用户本轮明确要“模型工具执行，去掉斜杠入口”，否决。
- **继续 Host slash command**：UI 有回执但不进模型上下文；正是用户不接受的行为。

## Consequences

- 输入区不再识别 `/handoff …`；用户用自然语言提出分派，模型自行调用 `handoff`。若模型不调，就不能像斜杠命令那样确定触发——这是 model tool 的固有性质。
- 成功时用户会在当前会话看到 handoff 工具调用及其结果，且它在上下文中；来源模型后续知道已分派。目标会话收到的是带 `from` / `to` / `内容` 的普通 `user` 消息（排队，不打断）；tool result 回显同一张交接单。
- 现有的手工 `#任务名` 语法不再由命令的 `rawInput` 解析；`task` 参数中可带 `#`，但输入区还没有 `#` 候选。无同名冲突时直接说任务名即可。`handoff` 的可用任务范围仍是 ai-desk 当前 state 的全部任务（根/子任务）。
- 需要完整重启 Host 才加载新的 `inject` 和工具（刷新页面不够）。state 不迁移。

## Payload follow-up

用户反馈原先前缀太短，要求交接内容明确包含 `from`、`to`、`内容`。现在发送目标和 tool result 都是 `【任务交接】` + `from: <来源任务>` + `to: <目标任务>` + `内容:` + 正文；`from` 只由当前会话绑定任务推导，不让模型另填/伪造。已在同一 `handoff.test.mjs` 断言完整 payload 与 tool result 后缀。

## Reply path

同一个 `handoff` 工具是双向的：目标会话模型若被要求“回复/交回结果”，可以调用 `handoff({ task: <来源任务>, content: <结果> })`；工具按来源任务解析目标、从当前会话推导 from，生成另一张 `from: 工作台设计` / `to: 项目区设计` 的交接单并发回来源会话。工具描述已明确把“收到其他任务交接后的回复/结果交回”列为合法调用场景；没有自动完成回调、没有 handoffId 关联，仍靠模型主动调用。`handoff.test.mjs` 覆盖了 target→source 的回信调用。
