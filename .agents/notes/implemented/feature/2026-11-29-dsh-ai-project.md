# Agent Note: dsh-ai-project v0（`/task` 人侧工作流命令面）

Status: implemented

## Problem

`dsh-ai-project` 的设计稿（v0.1，2026-11-29）把 AI 原生工程的人侧工作流落成一个 DSH 插件：契约、状态、验收先于 Agent；人只做定义 / 派发 / 判定；状态只在 Task 文件的 `turn`。实现前对 0.2.2-rc.5 实际源码与仓库环境做了评审，发现设计稿有 6 处实现前必须修正的问题（详见 [设计评审](../../../../docs/research/2026-11-29-dsh-ai-project-design-review.md)）：

2. `agent.session.header.cwd` 缺失时回退 `process.cwd()`，在桌面端会把 `/task init` 写进应用目录；
3. 空验收契约也能 `start`，与“契约先于 Agent”的前提矛盾；
4. 重复 frontmatter `id` 没有匹配/写入规则，按 id 拼路径会写错文件；
5. 只做词法路径约束挡不住符号链接逃逸；
6. AGENTS.md 笼统禁止改 `tasks/`，与 Agent 交回时改 `turn` 的状态机冲突。

## Decision

新增 `packages/dsh-ai-project`（纯 ESM JS，无构建步骤），注册全局 `/task` 命令。实现口径：

- **单插件**：`index.js` 只做 config 归一化、`inject: ['commands']`、`ctx.effect(() => ctx.commands.register(...))` 与异常兜底；`src/{frontmatter,project,model,format,verbs}.js` 分层，纯函数与 fs 边界分离。
- **状态只有一个**：持久状态仅 Task 的 `turn`（human/agent/closed）。输出的“待写验收 / 待派发 / 待判定”由「验收条目数 + 执行记录数」只读推导，不写第二份状态。
- **start 双护栏**：验收契约非空；执行记录为 0（已有记录说明 Agent 可能已交回，改走 accept/reject）。`reject` 必须带原因，追加带时间的 `## 评审意见（…）` 后回 `agent`。
- **写边界**：root 与 `tasks/`、每个 Task 文件都取 `realpath` 并复查包含关系；只改 `tasks/*.md`；`stat` 复核 mtime + 临时文件 + `rename`；`new` 用 `wx` 独占创建。
- **不猜 project root**：会话 cwd → 配置 `root`；都缺失直接报错，不回退 `process.cwd()`。相对 `root` 相对会话 cwd 解析。
- **文件走 `ctx.fs`**：项目根、Task 目录、Task 文件都是 `FsTarget`；本地 workspace 由 local provider 服务，remote-dev mount 由 composite fs bridge 路由。插件不含 `.dsh-remote-dev` / `.dsh-ssh` 检测，也不直接 `node:fs`。
- **AGENTS.md 写边界例外**：允许 Agent 完成派发后只把 `turn` 改回 `human` 并追加执行记录，不改契约。
- **AGENTS.md 只建四段**；`init` 只建 `AGENTS.md`、`tasks/`、`src/`、`tests/`，不建额外空目录，已存在不覆盖。
- **输出纪律**：所有结果 ≤8 行；`show` 在预算内展示最多 5 条验收并用 `… 还有 N 条` 收口；固定中文（v0），locale 只服务插件管理器卡片。
- **`/task list [turn]`**：全量列表（含已关闭），按 human → agent → closed 分组、组内按 rank 排序；每行 id/turn/推导状态/标题，可选一个过滤值（`human`/`agent`/`closed`/`all`）；超 8 行用 `… 还有 N 条` 收口。
- **直接命令**：`/task_list [turn]` / `/task_show <id>` 是 `/task list` / `/task show` 的独立命令入口，复用 `runTaskCommand`；不调模型。
- **模型工具**：Host `tools` 服务存在时注册 `task_list`（全量/按 turn 过滤/limit）与 `task_show`（按 id 返回完整 Task 文件）；只在模型调用时进上下文，与 `/task` 共用 `ctx.fs` 世界。
- **v4 source**：派发消息的 `source.kind` 用 `plugin:dsh-ai-project`，不再用 `{kind:'plugin', plugin:...}`——v4 只接受 producer-owned kind，裸 `plugin` 会在本轮开始时报 `format v4 message requires a producer-owned source kind`。
- **start 模型派发**：`dispatchMode` 默认 `subagent`：用 `ctx.subagents.start(subagentProvider, {parent, prompt, signal, label})` 起 one-shot 子 Agent；`await run.result` 后 dispose，把 `<task_result>`（final output + stopReason）用 plugin-sourced message `followup` 回父会话。父会话关闭时只留 Task 文件。以下是 `session` 模式：在当前 workspace 创建/复用 Task 专属会话（`sessionController.create` + 当前 `agentPreset`，remote 会话继承 remote-ssh），把 id/标题/文件路径/验收契约拼成 plugin-sourced user message 用 `agent.followup` 起一轮，并把 `session: session-...` 写回 Task；**不自动切 UI**。`current` 注入当前会话，`off` 只改 turn。派发失败不回滚 turn，命令返回成功 + `⚠ 模型派发失败…`。命令结果文本本身仍不进模型。
- **不声明 peerDependencies**：运行时只依赖注入的 `ctx`（鸭子类型），不 import 官方包；用 `engines.dsh >=0.2.2-rc.5` 表达内核要求，与同仓纯 JS 包一致。
- **配置**：`root`（空 = 会话 cwd）、`tasksDir`（`tasks`）、`nextLimit`（3，1–10）。

## Alternatives

- **每个功能一个插件（旧 `dsh-command-task` 想法）**：否决理由沿用设计稿——profile 会散出同源小包，版本/配置/文档乘 N。
- **插件自己接 remote-dev 设备协议**：否决。那等于在第二个插件里重写 WSL/SSH 传输与路径映射；正确做法是 remote-dev 在 `ctx.fs` 上装 composite bridge，本插件只消费文件服务。
- **新增 `stage` / `status` 字段区分待写验收与待判定**：否决。破坏“`turn` 唯一状态源”，且 Agent 手工维护两份状态更容易漂移。
- **start 时写“派发记录”到执行记录**：否决。能消除“Agent 忘写记录”的窗口，但把系统事件混进 Agent 证据，并让 `show` 的记录数语义变化；v0 接受纪律失败风险（`show` 中可见记录为 0）。
- **id 只做整串前缀**：否决。设计示例的 `add-login` 是后缀段；改为精确 / 整串前缀 / 段前缀 / 后缀段，多命中一律报错。
- **默认用 `process.cwd()` 兜底**：否决（桌面端是应用目录）；宁可在没有工作目录时报错。
- **补 `peerDependencies` 列 cordis/dsh-commands**：否决。本包无运行时 import；补 peer 会让 pnpm 去解析 0.2.2-rc.5 的 peer 树，收益为零。

## Consequences

- **本地与 remote-dev 会话行为一致**：文件操作由会话的 `ctx.fs` 决定；remote 写入依赖 [remote-dev composite fs bridge](2026-11-29-remote-dev-session-world.md)，bridge 未就绪时会明确报文件系统错误。插件不再有本地-only 限制。
- **start 会花 token**：`dispatch: true` 时 `start` 起一轮模型；这是有意的“派发”动作。其余命令仍零 token；命令结果依旧只由 UI 渲染。
- 目录创建通过 `.gitkeep` 物化（`ctx.fs` 没有 mkdir 操作）；`init` 仍只建声明的四项。
- **Agent 交回必须追加执行记录**，否则 `turn: human` + 记录 0 会被误判为待派发；`start` 的“记录 >0 拒绝”只能覆盖已有记录的情况，这是 v0 接受的纪律风险。
- 命令结果文本会进 session log（`command/run` / `command/done`，非模型上下文）；`recordInput` 默认记录标题/拒绝原因，属可接受审计信息。
- 无 UI / gate / oracle / ledger / reopen / 多 Agent 调度；远端读写、gate、看板、Client 三列视图留 v1+。
- 验证：`node --test packages/dsh-ai-project/test/*.test.mjs` 共 75 项通过（临时项目 + 假 ctx）；桌面 UI 安装与命令菜单验收仍需按 [DETAIL](../../../../packages/dsh-ai-project/docs/DETAIL.md) 的清单人工执行。
- 新增 workspace 包需要在 `pnpm-lock.yaml` 登记 `packages/dsh-ai-project: {}`，与 `dsh-source-control` 同形。
