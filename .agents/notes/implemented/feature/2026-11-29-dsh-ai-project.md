# Agent Note: dsh-ai-project v0（`/task` 人侧工作流命令面）

Status: implemented

## Problem

`dsh-ai-project` 的设计稿（v0.1，2026-11-29）把 AI 原生工程的人侧工作流落成一个 DSH 插件：契约、状态、验收先于 Agent；人只做定义 / 派发 / 判定；状态只在 Task 文件的 `turn`。实现前对 0.2.2-rc.5 实际源码与仓库环境做了评审，发现设计稿有 6 处实现前必须修正的问题（详见 [设计评审](../../../../docs/research/2026-11-29-dsh-ai-project-design-review.md)）：

1. remote-dev / 旧 SSH 桥的挂载工作区里，Host 写入只落本地空镜像，插件会“成功创建”远端看不到的 Task；
2. `agent.session.header.cwd` 缺失时回退 `process.cwd()`，在桌面端会把 `/task init` 写进应用目录；
3. 空验收契约也能 `claim`，与“契约先于 Agent”的前提矛盾；
4. 重复 frontmatter `id` 没有匹配/写入规则，按 id 拼路径会写错文件；
5. 只做词法路径约束挡不住符号链接逃逸；
6. AGENTS.md 笼统禁止改 `tasks/`，与 Agent 交回时改 `turn` 的状态机冲突。

## Decision

新增 `packages/dsh-ai-project`（纯 ESM JS，无构建步骤），注册全局 `/task` 命令。实现口径：

- **单插件**：`index.js` 只做 config 归一化、`inject: ['commands']`、`ctx.effect(() => ctx.commands.register(...))` 与异常兜底；`src/{frontmatter,project,model,format,verbs}.js` 分层，纯函数与 fs 边界分离。
- **状态只有一个**：持久状态仅 Task 的 `turn`（human/agent/closed）。输出的“待写验收 / 待派发 / 待判定”由「验收条目数 + 执行记录数」只读推导，不写第二份状态。
- **claim 双护栏**：验收契约非空；执行记录为 0（已有记录说明 Agent 可能已交回，改走 accept/reject）。`reject` 必须带原因，追加带时间的 `## 评审意见（…）` 后回 `agent`。
- **写边界**：root 与 `tasks/`、每个 Task 文件都取 `realpath` 并复查包含关系；只改 `tasks/*.md`；`stat` 复核 mtime + 临时文件 + `rename`；`new` 用 `wx` 独占创建。
- **不猜 project root**：会话 cwd → 配置 `root`；都缺失直接报错，不回退 `process.cwd()`。相对 `root` 相对会话 cwd 解析。
- **明确拒绝远端镜像**：向上查找 `.dsh-remote-dev.json`、检查 `.dsh-remote-dev` / `.dsh-ssh` 路径段；命中即报错并给 local-root 出路。v0 不重写 remote-dev 传输，留 v1 由 remote-dev 暴露服务。
- **AGENTS.md 写边界例外**：允许 Agent 完成派发后只把 `turn` 改回 `human` 并追加执行记录，不改契约。
- **AGENTS.md 只建四段**；`init` 只建 `AGENTS.md`、`tasks/`、`src/`、`tests/`，不建额外空目录，已存在不覆盖。
- **输出纪律**：所有结果 ≤8 行；`show` 在预算内展示最多 5 条验收并用 `… 还有 N 条` 收口；固定中文（v0），locale 只服务插件管理器卡片。
- **不声明 peerDependencies**：运行时只依赖注入的 `ctx`（鸭子类型），不 import 官方包；用 `engines.dsh >=0.2.2-rc.5` 表达内核要求，与同仓纯 JS 包一致。
- **配置**：`root`（空 = 会话 cwd）、`tasksDir`（`tasks`）、`nextLimit`（3，1–10）。

## Alternatives

- **每个功能一个插件（旧 `dsh-command-task` 想法）**：否决理由沿用设计稿——profile 会散出同源小包，版本/配置/文档乘 N。
- **v0 直接接 remote-dev 设备协议**：否决。那等于在第二个插件里重写 WSL/SSH 传输与路径映射；正确做法是 remote-dev 暴露服务、本插件消费，放 v1。
- **新增 `stage` / `status` 字段区分待写验收与待判定**：否决。破坏“`turn` 唯一状态源”，且 Agent 手工维护两份状态更容易漂移。
- **claim 时写“派发记录”到执行记录**：否决。能消除“Agent 忘写记录”的窗口，但把系统事件混进 Agent 证据，并让 `show` 的记录数语义变化；v0 接受纪律失败风险（`show` 中可见记录为 0）。
- **id 只做整串前缀**：否决。设计示例的 `add-login` 是后缀段；改为精确 / 整串前缀 / 段前缀 / 后缀段，多命中一律报错。
- **默认用 `process.cwd()` 兜底**：否决（桌面端是应用目录）；宁可在没有工作目录时报错。
- **补 `peerDependencies` 列 cordis/dsh-commands**：否决。本包无运行时 import；补 peer 会让 pnpm 去解析 0.2.2-rc.5 的 peer 树，收益为零。

## Consequences

- **只在宿主可直接访问的本地工作区可用**。当前常用开发方式是 WSL remote-dev 挂载（本会话工作目录就是 `…/.dsh-remote-dev/…`），在该类会话里 `/task` 会明确报错而不是写空镜像；要使用 v0，需本地工作区，或把 `root` 指向宿主可访问的真实路径（WSL 的 `\\wsl.localhost\…` 是逃生口，但仍是直写路径而非设备协议）。
- **Agent 交回必须追加执行记录**，否则 `turn: human` + 记录 0 会被误判为待派发；`claim` 的“记录 >0 拒绝”只能覆盖已有记录的情况，这是 v0 接受的纪律风险。
- 命令结果文本会进 session log（`command/run` / `command/done`，非模型上下文）；`recordInput` 默认记录标题/拒绝原因，属可接受审计信息。
- 无 UI / gate / oracle / ledger / reopen / 多 Agent 调度；远端读写、gate、看板、Client 三列视图留 v1+。
- 验证：`node --test packages/dsh-ai-project/test/*.test.mjs` 共 55 项通过（临时项目 + 假 ctx）；桌面 UI 安装与命令菜单验收仍需按 [DETAIL](../../../../packages/dsh-ai-project/docs/DETAIL.md) 的清单人工执行。
- 新增 workspace 包需要在 `pnpm-lock.yaml` 登记 `packages/dsh-ai-project: {}`，与 `dsh-source-control` 同形。
