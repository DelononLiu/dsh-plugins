# AI 原生工程（dsh-ai-project）

把 AI 原生代码工程的**人侧工作流**做成一个命令面：`/task`。任务队列是项目里的文件，状态只看 `turn` 字段；命令结果只读写文件、不执行外部命令，输入框直接渲染、不进入模型历史。例外是 `start`：`dispatchMode: subagent`（默认）时它启动一个 one-shot 子 Agent，完成后把结果回传到当前会话；`session` 在当前 workspace 创建/启动 Task 专属普通会话（不切 UI）；`current` 注入当前会话；`off` 只改 turn。

## 功能

- **概览**：`/task` 输出「待你 / 执行中 / 已关闭」计数，以及最多 3 个可操作 Task（按优先级、创建日期、id 排序）；命令行首 `▸` 标出可操作对象。
- **全量列表**：`/task list [human|agent|closed|all]` 列出全部 Task（含已关闭），按 human → agent → closed 分组、组内按优先级/创建日期/id 排序；每行 `id + turn + 推导状态 + 标题`，可选一个 turn 过滤值。
- **下一件事**：`/task next` 只回答“我现在干什么”，并给出一行可执行的下一步提示。
- **直接命令**：`/task_list [turn]` 与 `/task_show <id>` 分别是 `/task list` / `/task show` 的独立命令入口；handler 复用同一 `runTaskCommand`，结果仍只由 UI 渲染。
- **Worker/Evidence（v2）**：`start` 优先用 `ctx.subagents.startContinuable` 建长期 Worker；Agent 用 `task_context` 取固定上下文，用 `task_submit` 跑 verify、写 evidence、提交到 br-review；`return` 通过 `sendMessage` 打回同一 Worker。v2 的 verify 用 Host `ctx.shell`；remote 会话的远程 verify 仍是后续项。
- **模型工具**：组合里存在 Host `tools` 服务时，额外注册 `task_list`（全量/按 turn 过滤、limit）与 `task_show`（按 id 返回完整 Task 文件）。工具只在模型调用时进入上下文；与 `/task` 共用同一个 `ctx.fs` 项目世界。
- **初始化**：`/task init [项目名]` 建最小骨架——`AGENTS.md`、`tasks/`、`src/`、`tests/`；缺什么补什么，已存在的绝不覆盖，并汇报哪些已存在。不创建 `oracles/`、`ledger/`、`docs/` 之类额外空目录。
- **建壳**：`/task new <标题>` 生成 `task-YYYYMMDD-<slug>.md`（中文标题退化为 `task-YYYYMMDD-HHmm`，重名追加 `-2`），`turn: human`，契约各节留空待填。
- **查看**：`/task show <id>` 显示标题、turn、优先级、验收条数、产出条数、执行记录条数，以及前 5 条验收。全文不超过 8 行。
- **迁移**：`/task migrate` 幂等补齐旧 Task 的 `number`/`stage`；`/task new` 会自动迁移后再分配 `T####` 编号。
- **检查**：`/task check <id>` 机械检查 Schema v2 字段、stage/type、验收、verify 格式、依赖存在与环；只读，不修改 Task。
- **Stage 机**：`draft → spec-review → ready → executing → evidence → br-review → merged → closed`；`submit`/`approve`/`return`/`start`/`close` 只允许合法边，人工 gate 记录到「门禁记录」；`sops/<name>/<version>.json` 绑定，保护路径 `specs/sops/skills` 用启动时 hash 校验。
- **派发**：`/task start <id>` 只接受 `human → agent`，且要求验收契约非空、执行记录为 0（已有记录的 Task 视为待判定，不会被再次派发）。`dispatchMode: subagent`（默认）时，用 `ctx.subagents.start(subagentProvider, {parent, prompt, signal, label})` 启动 one-shot 子 Agent，把 id/标题/文件路径/验收契约作为 prompt；子 Agent 完成后，插件 await 其 `result`、dispose，并把 `<task_result>` 以 plugin-sourced message `followup` 回当前会话（父会话若已关闭则只保留 Task 文件状态）。`session` 模式在当前 workspace 创建/复用 Task 专属普通会话（不切 UI）；`current` 注入当前会话；`off` 只改 turn。派发失败不回滚 turn，命令返回成功并附 `⚠ 模型派发失败…`。
- **判定**：`/task accept <id>` 只接受 `human → closed`；`/task reject <id> <原因>` 追加一段带时间的 `## 评审意见（…）`，并把 `turn` 改回 `agent`。
- **Task Operations UI**：Client 半边注册右侧栏 Tasks Tab 与 composer 入口；列表按 stage 分组，详情为单 Task cockpit（stage rail/契约/验收/动作）；动作复用 Host `/task` 命令，Host 路由只读；不做看板。
- **id 匹配**：完整 id、整串前缀、任一段前缀、`-<段>` 后缀、粘贴的 `tasks/<id>.md` 路径均可；多命中一律报错并列出候选，绝不猜。

## 使用

1. 在本地工作区新建会话，`/task init` 生成骨架。
2. `/task new <标题>`，编辑 `tasks/<id>.md` 的「目标 / 验收契约 / 约束 / 产出物」。
3. 补完验收后 `/task start <id>`，把 `tasks/<id>.md` 与执行要求告诉 Agent。
4. Agent 完成后：把 frontmatter 的 `turn` 从 `agent` 改回 `human`，并在 `## 执行记录` 追加一条记录（改完不要再动契约）。
5. `/task` 看到「待判定」，用 `/task show <id>` 核对证据，然后 `/task accept <id>` 或 `/task reject <id> <原因>`。
6. 被拒绝的 Task 回到 `agent`；Agent 修完后重复第 4 步。

### 状态从哪来

`turn` 是唯一持久状态：`human` / `agent` / `closed`。界面上的五个标签是只读推导，不写回文件：

| 文件事实 | 显示 |
| --- | --- |
| `turn: human` 且验收为空 | 待写验收 |
| `turn: human` 且有验收、执行记录 0 | 待派发 |
| `turn: human` 且有执行记录 | 待判定 |
| `turn: agent` | 已派发 |
| `turn: closed` | 已关闭 |

因此 **Agent 交回时必须追加执行记录**；只改 `turn` 不写记录，会被误判为“待派发”，且 `start` 可能再次接受它。`/task init` 生成的 AGENTS.md 已把这条写成边界。

## 数据契约

```
<projectRoot>/
├── AGENTS.md        # 由 /task init 生成；只写边界
├── tasks/           # 人写；一个 Task 一个 md，扁平
├── src/             # Agent 主写
└── tests/           # Agent 自测
```

Task 文件：

```markdown
---
id: task-20261129-add-login
title: 增加账号密码登录接口
turn: human
priority: P2
created_at: 2026-11-29
session: session-...   # 可选：Task 专属会话（start 在 session 模式写入）
related: [req-045]
---

## 目标
…

## 验收契约
1. POST /api/login 接受 username / password（判定：api-test: login_ok）

## 约束
…

## 产出物
…

## 执行记录
<!-- Agent 完成工作后追加记录，并把 frontmatter 的 turn 改回 human -->
```

- 必填：`id`、`title`、`turn`、`created_at`。
- 可选：`priority`（P0–P3，仅影响排序）、`related`（自由字符串）。
- 旧字段 `status` 只读映射（pending/ready→human、running→agent、review→human、done→closed），`show` 会提示补 `turn`；插件不会静默改写。
- 未知字段原样保留；`setField` 只替换目标行，不重写整个 frontmatter。
- 只解析 YAML 子集：标量、单双引号、行内列表；块标量/锚点/多行值不支持，未知行原样保留。
- 非 UTF-8、含 NUL、超过 1 MiB、或 realpath 逃出项目根的 `.md` 会被跳过，概览里计一行“跳过 N 个无法解析的文件”。
- `id` 重复的 Task 不能按 id 操作（会报错列文件）；概览会警告。

## 配置

bundle 行（`cordis.patch.yml`）：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `root` | `''` | 空 = 跟随会话工作目录（`agent.session.header.cwd`）。绝对路径把该 profile 固定到一个项目；相对路径相对会话工作目录解析。 |
| `tasksDir` | `tasks` | Task 目录，必须在项目根内。 |
| `nextLimit` | `3` | `/task` 展示的候选数（1–10）。 |
| `dispatchMode` | `subagent` | `subagent`：one-shot 子 Agent，完成后结果回传当前会话；`session`：创建/复用 Task 专属普通会话并启动（不切 UI）；`current`：注入当前会话；`off`：只改 turn。 |
| `subagentProvider` | `spawn` | `subagent` 模式使用的 `ctx.subagents` provider。 |

## 边界与限制

- **目录用 `.gitkeep` 物化**：`ctx.fs` 没有 mkdir 操作，`init` 在缺失的 `tasks/`、`src/`、`tests/` 下写一个被忽略的 `.gitkeep`；Task 扫描只看 `.md`。
- **文件跟随会话的 `ctx.fs`。** 插件不再用 `node:fs` 直写宿主，也不识别 `.dsh-remote-dev` / `.dsh-ssh`：本地工作区由 local provider 服务，remote-dev 挂载由 remote-dev 的 composite fs bridge 路由到设备。这样 `/task` 在本地与远程会话行为一致；若组合里没有可用的 `ctx.fs`（或远程 fs bridge 未就绪），会明确报文件系统错误，而不是写空镜像。
- 会话没有工作目录且未配置 `root` 时直接报错；**不会**回退 `process.cwd()`（桌面端那是应用目录）。
- 不做 gate / oracle / ledger / 看板 / Client UI；v0 不执行任何外部命令。`start` 在 `subagent` 模式下只委派一个子 Agent，不做多任务编排。
- 模型可见动作：`start` 的派发（`subagent`/`session`/`current`）、子 Agent 完成后的 `<task_result>` 回传（会花 token、起一轮）、以及模型主动调用的 `task_list`/`task_show` 工具。命令结果文本本身仍不进模型。
- `session` 模式创建的是**当前 workspace 的普通会话**；如果当前会话没有关联 workspace，start 会失败并给出警告，不会创建一个侧栏看不到的孤儿会话。
- `subagent` 模式不传 `invocation.signal`，命令返回后子 Agent 继续跑；父会话关闭时结果只留在 Task 文件，不会被重发。
- 命令输出固定中文（v0）；插件管理器的标题/描述走 `locale/{en,zh}.json`。
- 写操作是“stat 复核 + 临时文件 + rename”，可发现明显的外部改动，但不是锁；并发写仍可能互相覆盖。
- 所有输出硬上限 8 行；`show` 在行数预算内展示验收条目并用 `… 还有 N 条` 收口。
- `recordInput` 采用内核默认：`/task new` 的标题、`/task reject` 的原因会记入 session log（可审计，不进模型）。

## 排错

| 现象 | 原因 / 处理 |
| --- | --- |
| `没有 tasks/。先跑 /task init` | 项目根正确，但还没初始化。`/task init`。 |
| `无法确定项目根…` | 会话没有 cwd 且配置 `root` 为空；在 bundle 行里设绝对 `root`。 |
| `文件已被改动，重试` | 扫描后文件被外部修改；重新执行命令。 |
| `id 不唯一…` | 两个文件声明了同一 `id`；修正 frontmatter，或按报错里的文件名处理。 |
| `验收契约为空，不能派发` | 先补 `## 验收契约` 的编号条目，再 `start`。 |
| `已有执行记录…` | Task 看起来已交回待判定；用 `accept` / `reject`，不要重复派发。 |
