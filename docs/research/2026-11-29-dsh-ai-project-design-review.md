# 设计评审：dsh-ai-project v0

> 后续更名（2026-11-29）：实现把 `claim` 动词改为 `start`，不保留别名；本文保留评审/提案时的原词。

> 评审对象：`dsh-ai-project` 设计稿 v0.1（2026-11-29，工作区外文档）
> 评审日期：2026-11-29
> 评审依据：桌面端 `DeepSeek Harness 0.2.2-rc.5` 的 `app.asar` 实际源码（`dsh-commands` / `dsh-plugin-manager` / `dsh-plugin-detail` / `dsh-app-boot` / `dsh-session`）+ 本仓库 `AGENTS.md` 与现有插件约定。

## 结论

**理念与数据契约成立，可以实施；但设计稿有 6 处实现前必须修正的问题**，其中 3 处会让插件在真实环境里“看起来成功、实际无效”：

1. 在 **remote-dev / 旧 SSH 桥的挂载工作区**里，宿主 `fs` 写入只会落进本地空镜像，远端项目看不到 Task；
2. `agent.session.header.cwd` 缺失时回退 `process.cwd()`，在桌面端可能把 `/task init` 写进应用安装目录；
3. Agent 交回时被 `AGENTS.md` 的“不能碰 tasks/”挡住，状态机却要求它改 `turn`。

其余为口径冲突与安全加固（重复 id、符号链接逃逸、无验收契约可派发、`show` 行数上限矛盾等）。以下逐条给出证据、影响与修正决定，`§5` 是与设计稿的差异总表。

---

## 0. 已核实的事实（0.2.2-rc.5）

| 事项 | 核实结果 |
| --- | --- |
| 命令解析 | `parseCommand` 要求 `/` 在字节 0，名称 `^[a-z][a-z0-9_-]*$`；`rawInput` 保留命令名后的原始空白，插件自行分词。与设计一致。 |
| Handler 契约 | `({ commandId, agent, rawInput, attachments, signal }) => CommandResult`；`{ kind:'success'|'error', text }` 由 UI 直接渲染，不进模型历史。`success.text` 可为空，`error.text` 必须非空。 |
| 注册 | `ctx.commands.register(definition)` 返回 disposer；`definitionId` 可选；`recordInput` 默认 true；`input.hint` 可选且必须非空。 |
| 注入 | 插件可 `export const inject = ['commands']`；`ctx.effect(() => register(...))` 可随插件卸载注销（官方 `command-compact` 同款）。 |
| 会话工作目录 | `agent.session.header.cwd` 存在且为**可选**的绝对路径；内核官方工具同样以它为首选。 |
| 插件展示元数据 | `readPluginMeta` 只读 locale 的 `meta.title` / `meta.description`；`meta.detail` 由 `readPackageDocument` 读取，路径相对包根、`/` 分隔；`en.json` 是 anchor（需要它发现同目录语言文件）；图标走 `exports["./icon"]` 或 manifest `icon`，≤256 KiB。 |
| Bundle patch | `dsh.bundle.patch` 在包被选入 `dsh.profile.bundles` 后，先于 profile patch 应用；插件管理器安装时默认 `selectBundle(name, true)`。 |
| 版本闸门 | `engines.dsh` 用 `semver.satisfies(..., { includePrerelease: true })` 判定，`>=0.2.2-rc.5` 可用；无 own `engines.dsh` 时才回退 peers。 |
| 桌面安装 | 桌面 profile 由 Electron 管理，只能从 Plugins UI 装；本地目录安装是链接。 |

---

## 1. 必须修正（阻断）

### B1 远程挂载工作区：写入落进空镜像（严重）

**证据**

- `dsh-remote-dev` 的挂载点（`~/.dsh-remote-dev/<deviceId>/…`）是**宿主侧的镜像路径**；其文档明确写“本地镜像目录故意保持为空，真正的读写都走远端”。
- 本会话的工作目录正是 `C:\Users\long2015\.dsh-remote-dev\rd-wsl-openeuler\home\long2015\Code\dsh-plugins`，而 `/mnt/c/Users/long2015/.dsh-remote-dev/rd-wsl-openeuler` 实测为 0 字节空树。
- 命令 handler 跑在 Host（Electron/Node），`fs` 不受 Agent 远程执行面影响；它不会经过 remote-dev 的 `rd_*` 工具或 `workspaceFiles` 包装。

**影响**：`/task init`、`/task new` 会“成功”创建文件，但文件在本地镜像里；人打开远端项目看不到，Agent 也读不到。这是比报错更糟的静默失效。

**修正（v0）**

- 解析 root 后向上查找 `.dsh-remote-dev.json` 标记；命中即返回 `{kind:'error'}`，说明“当前是 remote-dev 挂载，宿主写入不会进远端项目”，并给出两条出路：换宿主可直接访问的本地工作区，或用配置 `root` 指向宿主可访问的路径（WSL 可用 `\\wsl.localhost\<发行版>\…`）。
- 兼容检测旧 SSH 桥镜像段（`.dsh-ssh`）。
- 显式配置 `root` 的 UNC/本地路径不受影响。
- 真正的远端支持（经 remote-dev 设备协议读写）留 v1，且应由 remote-dev 暴露服务，而不是本插件重写传输。

### B2 `process.cwd()` 兜底会把初始化写进应用目录

**证据**：设计 §3.3 规定 cwd 缺失时退回 `process.cwd()`。桌面 Host 的进程 cwd 不是会话工作区，通常是应用安装目录或启动目录；`/task init` 会在那里建 `AGENTS.md`、`tasks/`、`src/`、`tests/`。

**影响**：写入只读安装目录会失败；有权限时会污染应用目录，且用户完全不知道写到了哪。

**修正（v0）**：cwd 缺失且未配置 `root` 时直接报错：“无法确定项目根：会话没有工作目录；请在插件配置 root 指定绝对路径”。**不**回退 `process.cwd()`。

### B3 没有验收契约也能 `/task claim`

**证据**：设计 §6 表格只约束 `human → agent`，没有要求 `## 验收契约` 非空；而 §6.1 的 `/task next` 文案与整个“契约先于 Agent”的前提都要求先写验收。

**影响**：一键把空壳任务派给 Agent，等于把“先定义后执行”降级回聊天。

**修正（v0）**：`claim` 要求验收条目 ≥1；否则 `{kind:'error'}`：“验收契约为空，不能派发；先补「验收契约」再 /task claim <id>”。

### B4 重复 `id` 未定义行为

**证据**：设计以 frontmatter `id` 为任务身份，但扫描是“一个文件一个 Task”；两个文件声明同一 `id` 时，设计没有规定匹配与写入行为。若实现用 `id` 拼路径，会写错文件或覆盖另一个 Task。

**修正（v0）**：
- 扫描时统计重复 `id`；概览追加一行警告。
- `show/claim/accept/reject` 命中重复 `id` 一律报错并列出文件，不猜。
- 写入使用扫描得到的真实文件路径（`task.path`），不用 `id` 拼路径；临时文件名也不含 `id`。
- `new` 生成 id 时同时避让“已声明 id”和“现有文件名”。

### B5 只做词法路径约束挡不住符号链接逃逸

**证据**：设计 §9 的“root confinement”通常实现为 `path.resolve` + 前缀判断；`tasks/x.md -> /etc/passwd` 或 `tasks/` 本身是指向外部的链接都能绕过。

**修正（v0）**：
- root 取 `realpath`；`tasks/` 取 `realpath` 后仍须在 root 内。
- 每个 Task 文件取 `realpath`，不在 root 内则跳过并计入“无法解析”。
- 写入目标必须同时位于 `realpath(tasks/)` 内；临时文件 + `rename` 原子替换。
- 拒绝绝对路径 / `..` / 与 root 同级的 `tasksDir`。

### B6 `AGENTS.md` 禁止改 `tasks/`，与 Agent 交回冲突

**证据**：设计 §5.4 要求 AGENTS.md 写“不能碰哪些”；§5.3 又要求 Agent 干完把 `turn` 改回 `human` 并追加执行记录。若 AGENTS.md 笼统写“tasks/ 不能碰”，守规矩的 Agent 不会交回，任务永远停在 `agent`。

**修正（v0）**：`/task init` 生成的 AGENTS.md 把例外写清楚：

> `tasks/`：契约与状态由人通过 `/task` 修改；Agent 完成被派发的 Task 后，**只**把 frontmatter 的 `turn` 从 `agent` 改回 `human`，并在该 Task 的 `## 执行记录` 追加记录，不改其余内容。

这是**边界**（允许哪些写），不是流程教程，符合“AGENTS.md 只写边界”的定位。

---

## 2. 需要统一口径（重要）

| # | 问题 | 决定 |
| --- | --- | --- |
| M1 | `turn` 只有三态，无法区分“待定义/待派发/待判定”，但输出需要 | 状态仍是**只读推导**：`human` + 验收为空 = 待写验收；`human` + 有验收 + 执行记录 0 = 待派发；`human` + 执行记录 >0 = 待判定；`agent` = 已派发；`closed` = 已关闭。不新增任何持久字段。并加护栏：`claim` 在有执行记录时拒绝，避免把“已交回待判定”的任务再次派发。 |
| M2 | 设计写“唯一前缀匹配”，例子却是 `042`、`add-login`；后者是 id 的后缀段，不是整串前缀 | 匹配规则改为：整串 id 精确（忽略大小写）→ 整串前缀 → 任一段前缀 → `-<arg>` 后缀段。`add-login`、`login`、`20261129` 可命中；多命中一律报错列候选。文档写明，不承诺 `042` 这类无来源编号。 |
| M3 | §5.1 说“不创建空目录”，§6 又让 init 建 `src/` `tests/` | init 只建**声明的四项**（AGENTS.md、tasks/、src/、tests/）。“不创建空目录”解释为不额外造 `oracles/`、`ledger/`、`docs/` 等脚手架；在 DETAIL 写明。 |
| M4 | §6 表格说 `show` ≤5 行，§6.1 示例却是 8 行 | 统一为全局上限 8 行；`show` = 3 行头 + 最多 5 条验收（超出收口），警告行也计入 8 行预算。 |
| M5 | 命令输出语言未定义，locale 只覆盖插件管理器的 meta | v0 命令输出固定中文（与设计示例一致）；`locale/{en,zh}.json` 只服务插件管理器展示。DETAIL 写明。 |
| M6 | AGENTS.md 要求 peerDependencies 必列 cordis 与 inject 目标，但纯 ESM JS 包（dsh-remote-dev / dsh-source-control）都没列 | 本包运行时**不 import 任何官方包**（只用注入的 `ctx` 鸭子类型），因此不声明 peer；用 `engines.dsh` 表达内核要求。与同仓纯 JS 包一致，避免 pnpm 去解析 0.2.2-rc.5 的 peer 树。 |
| M7 | 隐私：`recordInput` 默认把标题/拒绝原因写进 session log | 保留默认（设计已接受，用于审计）；DETAIL 明说。 |
| M8 | 配置 `root` 相对路径的基准未定义 | 绝对路径原样；相对路径相对会话 cwd 解析；无 cwd 时要求绝对路径（见 B2）。 |
| M9 | Windows 上大小写、盘符、rename 覆盖语义 | 比较一律先 `realpath`；写入用 `rename` 覆盖（Windows MoveFileEx 语义）；错误转成 `{kind:'error'}`。CI 只覆盖 Linux/WSL 行为，Windows 路径在桌面验证清单里单列。 |
| M10 | 新增 workspace 包不改 `pnpm-lock.yaml` 会让 `pnpm install --frozen-lockfile` 失败 | 在 lockfile 里登记 `packages/dsh-ai-project: {}`（无依赖 importer），与 `dsh-source-control` 同形。 |

---

## 3. 设计稿内部矛盾清单

1. §3.1 写 `ctx.inject(['commands'], c => c.commands.register(...))`，§4 写 `name + apply(ctx, config) + ctx.inject(...)`。v0 采用官方 `export const inject = ['commands']` + `ctx.effect(() => register(...))`，两者等价且更贴合官方样板。
2. §3.3 的 `process.cwd()` 兜底与 §9 的“只写 tasks/*.md”安全目标冲突（见 B2）。
3. §5.4 “不写流程”与 B6 的交回例外需要显式区分“边界”与“流程”；已在模板措辞上处理。
4. §5.3 状态机图里 `accept` 从 human 指向 closed，同时 agent 箭头交回 human；文字“只有人能从 human 关单”与 `reject`（human→agent）不矛盾，但图未画 reject 的目标，实施按文字。
5. §6 “任何输出不超过 8 行”与表格“show ≤5 行”冲突（见 M4）。
6. §6 的 `/task new <标题>` 与 §6.1 示例 `/task new 测试任务` 一致；但 §5.2 模板含 `priority: P2`，而 `new` 只收标题——实施不写 priority（可选字段，缺省不伪造）。
7. §7 说“写之前先 stat 一次”；`new` 的目标不存在，实施改用 `wx` 独占创建，其余写操作保留 mtime 复核。
8. §11 说桌面 profile 不能用 CLI 安装；这不影响仓库内用 node 直接测试 handler，但意味着**验收清单必须在桌面 UI 里人工跑一遍**，不能由 CI 替代。

---

## 4. 明确接受的风险（v0 不修）

- **mtime 检查是 best-effort**：stat 与 rename 之间仍有 TOCTOU 窗口；v0 不引入锁文件（锁也是第二份状态）。
- **frontmatter 只支持 YAML 子集**：标量、引号、行内列表；块标量、锚点、多行值不支持；未知行原样保留，不重写整个块。
- **Agent 忘记追加执行记录**：`turn: human` + 记录 0 会被视为“待派发”；这是纪律失败，`show` 里“执行记录 0 条”可见，`claim` 的重复派发护栏只能覆盖“有记录”的情况。v0 不写额外的派发标记（那会污染执行记录，也接近第二状态）。
- **不做 UI / gate / oracle / ledger / 多 Agent 调度 / 远端写入**：与设计非目标一致。
- **命令结果文本会进 session log（非模型上下文）**：`command/done` 的 `text` 持久化；这是内核行为，v0 接受。

---

## 5. 与设计稿的差异总表（实施口径）

| 项 | 设计稿 | v0 实施 | 原因 |
| --- | --- | --- | --- |
| root 兜底 | 会话 cwd，缺失回退 `process.cwd()` | 会话 cwd → 配置 `root`；都缺失则报错 | B2 |
| 远程工作区 | 未提及 | 检测 remote-dev / 旧 SSH 挂载并报错；`root` 可覆盖 | B1 |
| claim 前置 | 只校验 `human → agent` | 追加：验收 ≥1；执行记录 >0 时拒绝 | B3 / M1 |
| 重复 id | 未定义 | 概览警告；按 id 操作报错列文件；写入按真实路径 | B4 |
| 路径安全 | resolve + `..` 检查 | realpath + 目录/文件双重包含检查；跳过逃逸符号链接 | B5 |
| AGENTS.md | 笼统“不能碰 tasks/” | 明确 Agent 只改 `turn` + 追加执行记录 | B6 |
| id 匹配 | “唯一前缀” | 精确 / 整串前缀 / 段前缀 / 后缀段 | M2 |
| 状态展示 | 示例含“待写验收/待判定” | 五态只读推导 + `claim` 护栏 | M1 |
| init 目录 | “四项”与“不建空目录”并提 | 只建四项；不建额外脚手架 | M3 |
| 输出行数 | 表格 5 行 / 全局 8 行 | 全局 8 行，show 3+≤5 | M4 |
| peerDependencies | AGENTS.md 要求必列 | 不列（无运行时 import），用 `engines.dsh` | M6 |
| 模板 | 执行记录注释“只追加” | 注释明确“追加 + 改 turn 回 human” | B6 |

---

## 6. 验证计划

**机械验证（本仓库可跑）**

- `node --test packages/dsh-ai-project/test/*.test.mjs`：frontmatter 保真、状态推导、排序/next、ID 生成、init、new/claim/accept/reject、mtime 陈旧写、重复 id、路径逃逸、符号链接、远程挂载拒绝、8 行上限、未知动词、无 cwd 报错。
- `pnpm -r test` / `node --test` 全仓回归（纯 JS 包无构建）。
- `pnpm-lock.yaml` importer 登记后 `pnpm install --frozen-lockfile --offline` 可解析（若本机 store 支持）。

**桌面人工清单（需要用户执行，CI 不可替代）**

1. Plugins 页出现 `dsh-ai-project`，中英文标题/描述/图标正常。
2. 新会话 `/` 菜单出现 `task` 及描述。
3. 本地工作区 `/task` → 引导；`/task init` → 四项出现；再跑一次只报“已存在”。
4. `/task new 测试任务` → 文件生成，`turn: human`；`/task show` 显示待写验收。
5. 补验收 → `/task claim` → `turn: agent`；让 Agent 改回 `turn: human` 并追加记录 → `/task` 显示待判定；`/task accept` → `closed`。
6. 在 remote-dev 挂载工作区执行 `/task` → 明确报错，不产生任何文件。
7. 全程对话流只有命令结果卡片，无模型回复，token 计数不变。

---

## 7. 留待 v1+

- remote-dev 设备协议读写（由 remote-dev 暴露服务，本插件只消费）。
- `/task gate`、`oracles/` 只读保护、`reopen`、`ledger.jsonl`、文本看板、Client 三列视图。
- 命令输出 i18n（需要内核给命令结果一个语言上下文，目前只有插件管理器 meta 有 locale）。
