# AGENTS.md

本文件是给 AI agent / 协作者的项目指南：描述本仓库的**稳定事实**（定位、布局、命令、约定）。**不是缺陷/待办记录**——开放问题与未定项见 `docs/architecture.md` §9。发现文档与实现不一致时，以本文 + `docs/architecture.md` 为准，并修复不一致处。

## 仓库定位

DSH（DeepSeek Harness）是内核，本仓库是**插件 monorepo**：能力全部经 `packages/` 下的自研插件扩展（分 UI / 适配层等），社区能力按需 vendored；不再维护发行包 profile 模板、agent preset 源与版本锁（2026-11-29 移除）。

核心价值 = **自定义化**：开箱即用是默认值，可自定义是核心能力，贯穿两层——实例（personal，类型可扩展）、UI（插件组合，不自建布局层；**不做换肤，皮肤中心否决**）。

## 仓库布局

```
packages/   自研插件（当前：dsh-focus-session · dsh-show-me 为 TS 包；dsh-remote-dev · dsh-source-control · dsh-ai-project · dsh-ai-desk 为纯 ESM JS、无构建步骤，test 用 node --test）
vendored/   社区插件清单（npm 安装 + lock 锁版本；见 Vendoring policy）
scripts/    bootstrap（SSH 引导装最小 agent）+ 运维与闸门脚本（dsh-profile.sh 实例启停 · dsh-registry.mjs 实例注册表 · verify-skills.sh · verify-kernel-upgrade.sh · tests/ 自测）
docs/       architecture.md（spec，含开放问题 §9）· community-reference.md（分层社区调研）· research/
.agents/    Agent Notes（一决策一文档，见 .agents/notes/README.md）+ Skills（自研流程/检查 skills + vendored 官方 harness / mattpocock，清单与来源见 .agents/skills/README.md；`scripts/verify-skills.sh` 是 skills 自身的机械闸门：frontmatter / 内联命令块语法 / 尖括号占位符位置（重定向风险） / 相对链接可解析；结论层另需真故障功能测试——`scripts/tests/skills-functional.test.sh`（可断言的现场与判据）+ `scripts/tests/fixtures/skills-fn/`（GROUND-TRUTH 对照，需模型照 skill 实跑，不可 CI））
```

## 命令

```sh
pnpm install      # workspace 安装
pnpm build        # pnpm -r build（各包 tsc）
pnpm typecheck    # pnpm -r typecheck
pnpm test         # pnpm -r test
```

各包脚本以各自 package.json 为准：TS 包 build（tsc -p tsconfig.build.json）/ typecheck（tsc --noEmit）/ test（vitest run）；纯 ESM JS 包（dsh-remote-dev / dsh-source-control / dsh-ai-project / dsh-ai-desk）无 build/typecheck，test 用 `node --test`。
开发期接入：`dsh plugin --profile <实例profile> add <本地包路径>`（linked 安装），改代码后重新 build 或刷新页面。

## 分层与依赖纪律（最高优先级）

```
业务 app（功能应用）        dsh-ai-project（自研工作流：`/task` 命令面 + `/task_list`/`/task_show` 直接命令 + `task_list`/`task_show` 模型工具，人侧定义/派发/判定；状态只在 tasks/*.md 的 turn，经 ctx.fs 读写；命令结果不进模型，start 默认起子 Agent 并把结果回传当前会话（也可创建 Task 专属会话/注入当前会话））· 无 vendored 成员（task-board/ssh/git-graph/skill-explorer 与 dst-agent-teams 均 2026-09-26 移除；协作编排改用官方 agent-team）
UI                         dsh-focus-session（侧栏关注区：置顶/活跃/标签）· dsh-show-me（消息内复杂内容呈现）· dsh-ai-desk（侧栏「工作台」入口 + 项目区：项目 → 任务 → 会话）· 各界面（vendored UI 应用已移除：UI = 官方原生 + 自研消费层；无皮肤）
管理组件                    dsh-console（档案/生命周期/部署编排/inbox + **内置通信面**：发现/心跳·事件总线·鉴权·控制指令，升级回滚为遗留项）
系统                        dsh-user（身份）· 认证网关（社区 clarknu/dsh-gateway，2026-09-26 起不内置实例——独立部署为 backlog）· LLM 记忆（社区 dsh-memento，选定未接入）
适配层（执行面）           dsh-remote-dev（远程开发）——WSL/SSH 统一设备模型 + 设置页「远程开发」+ 右栏远程文件浏览（悬停预览）+ `rd_*` 执行工具（常驻 shell/读写编辑/列表）+ ~/.ssh/config 导入与生效连接诊断 + **Remote SSH 会话模式**（挂载目录 + preset 内标准 bash/read/write/edit/grep/glob）+ **官方 Files 面板与侧栏终端跟随远程工作区** + **composite ctx.fs**（mount 路径/target 读写远端）；**会话执行面已就绪**，剩余为变更监听/内容搜索、选择器集成/后台任务/护栏（内核 ≥0.2.2-rc.5）；旧 WSL/SSH 桥源码已删（2026-10-31 包删除、2026-11-29 桌面 profile 卸载），由 remote-dev 接管
内核                        官方 deepseek-harness（0.1.7-rc.2，2026-09-26 对齐）
```

- **依赖严格向下**：业务 app→UI→管理组件→系统→内核，禁止反向或跨层依赖；UI 层内部允许聚合依赖（meta 包）。
- **整体性**：一套概念模型（身份/主机/实例）贯穿所有层，**禁止逐插件私有模型**。
- **控制面/执行面分离**：console 只编排决策，远程 agent 本地执行，SSH 仅一次性引导。
- **UI 默认与官方一致（抄官方）**：任何 UI 元素以官方对应组件（DOM 结构 / CSS 机制 / 属性值）为唯一基准，默认直接照抄，不手写近似、不自由发挥——官方组件实现即样式契约（见 [.agents/notes/implemented/process/2026-08-22-ui-official-alignment.md](.agents/notes/implemented/process/2026-08-22-ui-official-alignment.md)）。
- **UI 可替换**：UI 层不进入核心契约。
- **自研边界**：自研核心 = dsh-user 身份模型 + dsh-console（管理主体，**内置通信面**），**认证网关采用社区 vendored**（接入件可替换；2026-09-26 起不内置实例）；管理组件自研主体 + 社区通用能力；UI/业务 app 以社区为主。完整矩阵见 `docs/architecture.md` §5。

## 命名空间

- `dsh-*` = 自研家族（packages/，发布 npm）；`dst-*` = vendored 第三方。
- 社区包保留原名（vendored 不重命名，防与上游发布版脱钩）：dsh-web-ui（UI 全家桶来源，npm @linxin666）、dsh-memento（LLM 记忆）；改造走 cordis.patch.yml 补丁层，不 fork。
- 新增名字前查 npm + GitHub 占用（已有名字均已实查，见 `docs/architecture.md` §8）。

## 开发模式

参考官方仓库 `/home/long2015/Code/deepseek-harness`（docs/development.md）：

- **Host/Client 双面构建**：官方用 `tsc -b`（Project References）+ `tsdown --env.DSH_BUILD_FACE host|client` 分面构建；插件同时产出 Node 加载入口（host）与浏览器 bundle（client），exports 提供 `"."` 与 `"./client"`。
- **Typert 契约**：Host 面 `@Remote` 方法生成 Host-for-Client 契约，Client 面消费 `ctx.remote`；跨实例远程调用依赖此机制（注意：WS/EventSource 无法带 Authorization 头，鉴权需兼容 cookie 路径）。
- 本项目当前为**已实现 + 部分接入**：5 插件实现（444 测试全绿，dsh-console 249 项含内置通信面）；另有 1 个**构建期镜像包** `typert-protocol`（官方 `@deepseek-ai/dsh-typert-protocol` 的源码镜像，**不是插件**、不进任何 profile、运行时用内核自带那份——只为构建期 generator 解析 `@Remote` 符号声明而存在，接线在 `tsconfig.host.json`）；dsh-web 真实接入见 `.agents/notes/implemented/process/2026-08-21-dsh-web-integration.md`。
- **测试环境 = 目录隔离 + 固定矩阵**（2026-08 定；2026-09-26 起内核基线 0.1.7-rc.2）：测试环境是**固定映射**（不靠猜，见下），sessions/settings/storages 完全隔离，不污染正式 `~/.dsh`。测试环境跑**独立 CLI**（与正式内核解耦）：`~/dsh-017-cli` = 0.1.7-rc.2（web2/web5 现用；`scripts/dsh-profile.sh` 的默认 `DSH_BIN`）；旧基线 `~/dsh-alpha5-cli`（0.1.2-rc.1）已退役——旧内核启动会被 peer 闸门禁用自研插件，启停/状态/重启用 `scripts/dsh-profile.sh`——实例清单读**注册表** `~/.dsh-home/registry.json`（读写用 `scripts/dsh-registry.mjs`；唯一权威，运行时**不扫描目录**，主键 `<host>/<id>`）：参数 = 实例名，按注册表取 home/profileDir + 读该实例自己 cordis.patch.yml 的 webserver.port（无 webserver = headless）；未登记/目录缺失报错（不设别名/不猜），`import` 子命令显式登记现有实例（幂等）；**start/stop/restart/resolve 必须点名实例（无参禁用，防止误碰开发实例）**，`status` 列出注册表内全部；内核 CLI 按**档案 runtime 版本**优先池内 `<ver>/node_modules/.bin/dsh`（与守护 daemonStart 同一判据；未登记才用默认 `DSH_BIN`——写死单 CLI 会把旧内核顶到新引用上）；restart 继承旧进程的**实例作用域 env**（provider 凭证、channel id），**会话/宿主变量一律剔除**（DSH_SESSION_ID/DSH_SESSION_JSONL/DSH_SHELL/DSH_WEB_URL，调用方 env 与旧进程继承两条路径都过滤）；进程定位 = argv 形态扫（pgrep）+ **端口占用者反查**（`ss -ltnp`）双路，候选 pid 扫到一半退出（ENOENT）跳过继续扫、不报错；身份判据 = home + profile 双匹配，且认**两种启动形态**（`node …/dsh --profile <p>` 与正式实例的 `node …/dsh web`——`dsh web` 不显式设 DSH_HOME，按默认 `~/.dsh` 认）；start/restart **等待就绪** = **本次 spawn 的 pid 存活** 且 **该端口占用者就是这个 pid**（headless 只看 spawn 的 pid）——「某进程活着 + 端口在听 + HTTP 有应答」会被占着端口的**旧进程**骗成假就绪（实测存在"端口已监听但应用仍返回 404"的窗口期，也有"新进程 bind 失败已退出、旧进程仍答 200/401"的误报面）；spawn 退出立即判失败，失败/超时打印该实例日志尾部（`/tmp/dsh-<名>.log`）并非零退出；web 实例自动带 `--no-open`；就绪后打印该实例的**登录链接**，旧标签页据此重开）；自操作防护：目标进程是当前 shell 的**祖先进程**时拒绝 stop/restart（防止自己杀自己；pid 未知时回落"DSH_HOME 相等即拒绝"）——共享 home 的 web/daemon 靠 DSH_HOME 分不出"自己"，故按祖先链判定。下表现有已知实例，老实例（`~/.dsh-<名>`，自带安装）经一次 `dsh-profile.sh import` 登记；新实例（`~/.dsh-home/instance-<名>`，引用 runtime 池）由创建流程登记（见 [console 实例模型](.agents/notes/implemented/architecture/2026-09-13-console-instance-model.md)）：

  | 环境 | DSH_HOME | 启动 | 端口 | 角色 |
  | --- | --- | --- | --- | --- |
  | web | `~/.dsh` | 官方 CLI（**3080 禁令**见下） | 3080 | 正式 GUI + **管理端**（`dsh-console` role: console，内置通信面；另有 browser-skill） |
  | web2 | `~/.dsh-web2` | `DSH_HOME=~/.dsh-web2 dsh --profile web2 --no-open` | 3082 | **开发**（日常开发/UI 基线验证） |
  | web3 | `~/.dsh-web3` | `DSH_HOME=~/.dsh-web3 dsh --profile web3 --no-open` | 3083 | **探索/测试**（变动最快；`DSH_CHANNEL_ID=web3`） |
  | web4 | `~/.dsh-web4` | `DSH_HOME=~/.dsh-web4 dsh --profile web4 --no-open` | 3084 | instance 角色（`DSH_CHANNEL_ID=web4`） |
  | daemon | `~/.dsh`（**与 web 同一 home 的另一个 profile**：`~/.dsh/profiles/daemon`） | `DSH_HOME=~/.dsh dsh --profile daemon`（headless；**管理端启动时自启** = `launch[host-master].autoStart`） | 控制口 3089（无 web） | 总控主机守护 `host-master`（`hostId: 'master'`；多机经 hub/worker **出站拉取**，broker 已退场） |

  实例矩阵权威源 = **管理端 web（3080 profile）**（`dsh-console.launch` 配置，cordis.patch.yml）；console 从 `DSH_CONSOLE_ADDR` 拉实例表。启动脚本见 `scripts/dsh-profile.sh`（`start|stop|restart daemon` 亦可，共享 home 不构成障碍：进程定位按 home + profile 双匹配）。
  登录入口（0.1.7）：官方 `dsh web` 每次启动打印 `?token=`——浏览器访问换 30 天 cookie 会话（官方 client-connection BrowserAuth，无用户/角色）。**认证网关（社区 clarknu/dsh-gateway）已于 2026-09-26 下架，实例只走官方 token 登录**（此前的卡点：官方 BrowserAuth fence 挡 gateway 反代，登录成功也 401）——独立部署 + 官方会话桥为 backlog（见 `.agents/notes/proposed/architecture/2026-09-03-alpha5-auth-official-token-vs-user-login.md`）。**网关不随 dsh 实例启动**（2026-09 定：多实例应共享**单一**网关，实例内置会各自抢端口/职责错位）——独立部署为 backlog，就位前实例仅官方 token 登录（见 `.agents/notes/implemented/architecture/2026-09-05-gateway-standalone-deployment.md`）。8080 HTTP 反代已移除（与 3082 重复）。
- **🔴 3080 是常驻 GUI + 管理端，动它要有意识**（2026-09 修订；此前为"只读不改"禁令）：3080 = `~/.dsh` 的 `web` profile，现装 `dsh-console`（role: console，内置通信面），是**实例矩阵权威源**。**重启 3080 会断开当前 GUI/agent 会话**——`stop|restart web` 与改 `~/.dsh/profiles/web` 配置都按"会掉线"对待，必要时由用户执行。`~/.dsh` 下的 `daemon` profile 同理受管（与 web 平级，headless）。测试实例仍一律走独立 DSH_HOME + 独立端口（3082/3083/3084），不拿 3080 做试验。
- **client 构建**：TS 包声明 dsh.client 时由 `scripts/build-client.mjs`（esbuild）产出 `lib/client.js`（官方 ModuleLoader closure 格式），已接入 dsh-focus-session / dsh-show-me；纯 ESM JS 插件（dsh-source-control / dsh-ai-desk 等）直接提供 `client.js`，无构建步骤。

## 插件包形态（Conventions）

- `"type": "module"`，ESM 全栈。
- `dsh` 字段：client 插件声明 `client.inject`（官方 client 包）+ `client.platform: "web"`；需补丁的声明 `bundle.patch`。
- **peerDependencies 必列** `@deepseek-ai/cordis`（`^4.0.4`）与所有 inject 目标；type-only 引用的内部服务包也放 peerDependencies（发布后 .d.ts 解析需要）。
- **官方包 peer 用并集区间，不写死单版本**：内核与插件是两条发布节奏，写死 `^0.1.7-rc.2` 会在换内核时被 **peer 闸门**（`dsh-app-boot` 的 `unmetRequirements`，`semver.satisfies(…,{includePrerelease:true})`）整行禁用，表现为实例"起来了但管理组件/通信面消失"（`/api/channel/identity` 无应答）。当前写法：`^0.1.7-rc.2 || ^0.2.1-rc.3`——两个基线都实测可跑，中间未验证的版本（如 `0.2.0-rc.2`）故意不放进来。
- 内部依赖用 `workspace:*`；exports 含 `"./package.json"` 子路径。
- 服务端插件：`export const name` + `export function apply(ctx)`；client 入口在 `src/client.ts`。

## 开发流程（worktree 分支）

- **大功能在独立 worktree 分支开发**（互不影响）；worktree 物理目录建在**仓库内 `.worktree/`**（勿建主目录外，保持随仓库移动、集中管理）：
  ```sh
  git worktree add .worktree/feat-xxx feat/xxx   # 独立工作目录 + 功能分支（.worktree/ 已 gitignore）
  # 功能开发/自检/提交后（必须在 worktree 内）：
  git rebase main                                # 先合到最新 main，有冲突在此解决
  # rebase 后在 worktree 重跑该包全量测试
  git merge feat/xxx --no-ff                     # 在干净的 main 上合入
  # main 上再跑测试 → 同步运行时副本 → 清理 worktree/分支
  worktree_dir=.worktree/feat-xxx
  git worktree remove "$worktree_dir"            # 删除 worktree
  ```
- **main 保持稳定基线**：小改动/文档可直接在 main 提交（原子、单功能）；**大功能（跨多文件/多提交）一律走 worktree 分支**，分支命名 `feat/<功能名>`。
- **worktree 功能分支通常整理为 1 个提交再合入 main**：开发过程中的 WIP / 自检修补提交在合并前用 `git rebase -i main` / `git commit --amend` 收成一个原子提交，再 `git merge --no-ff feat/xxx`；只有在确属多个独立逻辑单元时才保留多个提交。
- **合并前必须先 rebase 到最新 main 并复测（硬规则，2026-12-21）**：
  - worktree 内把分支整理成原子提交后，执行 `git rebase main`（需要压提交时用 `git rebase -i main`）；有冲突在 worktree 内解决。即使分支看起来已在当前 main 顶端，也要显式 rebase。
  - rebase 完成后在 worktree 重跑该包全量测试；测试全绿才允许合入。
  - 回到 main 先确认 `git status --short` 为空；main 工作区有别的会话未提交改动时**不要合并、不要 stash / 覆盖**，等它提交或先协调。
  - `git merge --no-ff feat/xxx` 后在 main 再跑测试，再同步运行时副本、`git worktree remove .worktree/feat-xxx`、删除功能分支。
- 功能完成自检（typecheck/测试/文档/Agent Note）后合入，合入 = 一个功能单元（见"提交规则"）。
- 注意：worktree 是独立目录，各自 `pnpm install`（node_modules 不共享）。
- **依赖链串行开发**（2026-08 定）：**有依赖关系的插件不能同时开 worktree**——worktree 隔离使上层看不到下层的未合入改动。依赖链必须串行：先底层（合入 main）再上层（开新 worktree）。依赖链：dsh-user → dsh-console（内置通信面，含 console-ui client 半区）；**dsh-focus-session / dsh-show-me / dsh-ai-desk 独立无依赖**。无依赖关系的插件可并行。
- **三条链与闸门**（2026-09 定）：元原则 = **机械闸门 > 人的自觉 / 模型自洽叙事**——流程文字本身不产生闸门，能机械判定的必须落成命令。正向链 = 拷问（`grilling`，含本项目高危种子清单）→ 规格 → 实施 → **验证**（`dsh-pre-push-checks`；内核升级另加 `scripts/verify-kernel-upgrade.sh`）→ 发布；反向链 = 故障 → **污染判定**（`diagnosing-bugs` Phase 0）→ 干净现场构造反馈环 / 受污染现场走 `dsh-incident-forensics`（A–F + 七条铁律，非破坏性快照落在 `refs/forensics/<ts>`）；**加固链** = 既有组件"毛病很多"时走 `dsh-component-hardening`（目标可判定化 → 只读取证 → 成因归类 → 分批排序 → **先红后绿** → 收口回灌）——方案即批次表，每批可独立合入与回滚。约束分三类：**机械闸门**（命令有输出即失败）/ 结构化约束（格式·清单，可 lint 需人判）/ 纯判断——不把纯判断伪装成闸门。三条链**共用同一份高危种子清单**：拷问产出的高危面就是排错优先怀疑的对象，事故与加固结论回灌同一清单（同一提交内更新），不各自漂移。方法论与收紧见 [.agents/notes/implemented/process/2026-09-13-aicoding-methodology.md](.agents/notes/implemented/process/2026-09-13-aicoding-methodology.md)。

## 派发编辑型 subagent（编辑护栏）

派发会**修改文件**的 subagent 时，须把下列护栏写进其提示词，防止空操作与整块误改写：

- **先 read 后 edit**：动手前读目标文件，判断"要做的改动是否已存在/已达成"；已达成则直接报告完成，**禁止为保险/重放重复提交空 edit**。
- **只提交有真实 diff 的 edit**：old_string 用刚读到的短锚点（几行），不整段几百行重写；发送前自查 old/new 不得相同——相同即空操作，会被报 `Error: old_string and new_string must differ`。
- **改多处拆多次小 edit**；完成验证用 read/typecheck，不用重复 edit 当"确认"。

## 提交规则（Commit Rules）

- **一个提交 = 一个逻辑单元**：一个功能 / 修复 / 文档 / 重构。按功能拆分提交，**禁止把无关改动混合进同一提交**；补丁式碎提交（临时修改、调试残留）不得进入 main。
- **语义化前缀**：`feat:` 新功能 · `fix:` 修复 · `docs:` 文档 · `chore:` 构建/杂项 · `refactor:` 重构 · `test:` 测试 · `style:` 格式。
- **main 分支纪律（按功能提交）**：
  - 功能开发在**分支**进行，自检通过后合入 main；main 上每个提交必须是**可独立成立的功能单元**（原子、可单独回滚、不依赖未提交的兄弟改动）。
  - 一次合并 = 一个功能，不留半成品/中间态在 main。
  - 文档与实现同步变更、Agent Note 与实现**同一提交**（见"编辑这些指令"）。
- **提交前自检**：`pnpm typecheck` 通过（除已知占位期）、无调试残留、文档同步、非平凡变更已附 Agent Note。
- **UI 自验不做默认流程**：改 UI 后不自动跑浏览器自验（bsk/截图）；**用户明确要求"自验 UI"时才做**——代码正确性靠 typecheck/build/测试，视觉/交互验证按用户指令触发。
- **提交信息格式**：`<prefix>: <中文或英文摘要>`，必要时正文说明为什么（不是做了什么）。

## 编辑这些指令

- **AGENTS.md 只记录稳定事实**；未定项/缺陷/待办放 `docs/architecture.md` §9，不写进本文件。
- 文档（architecture.md / README / AGENTS.md）与实现同步更新，禁止一处改了另一处不同步。
- **非平凡变更必须新增/更新 Agent Note**（.agents/notes/，格式与规则见 `.agents/notes/README.md`）：改变行为、架构、共享契约、流程、格式的变更都要附 note；纯机械编辑豁免。决策后不再改 note 为另一个决策，用新 note 取代并交叉链接。

## Vendoring policy

- **统一 npm 安装**（2026-08 改）：vendored 插件走 `dependencies`（npm 发布版）+ `dsh.lock.json` 锁版本 + 改造走 `cordis.patch.yml` 补丁层——**不再用 submodule**（dsh-memento / dst-agent-teams 原为轻量单包 submodule，npm 有发布版即用 npm，submodule 已移除）。
- submodule 仅保留给**无 npm 发布版或需深度改造审查**的例外（当前无）。
- 改造走 `cordis.patch.yml` 补丁层，**不 fork**。
- License 红线：Apache-2.0/MIT 可直接 vendored；AGPL 只可参考设计不可引入；CC BY-NC-SA 商用需剔除（如 dsh-web-ui 的 Maid Atelier 皮肤）。
- 具体清单与例外见 `docs/architecture.md` §5 与 `docs/community-reference.md`。
