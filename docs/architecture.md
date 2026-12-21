# dsh 团队发行包 · 架构设计

> 状态：已收敛（2026-08，讨论确认）
> 定位：DSH（DeepSeek Harness）是内核，本仓库产出**插件**（`packages/`），能力经插件组合扩展。
>
> **2026-11-29 整理**：仓库收敛为**插件 monorepo**。`profiles/` 模板、`presets/`、`agent-inst1/` 与版本锁（`dsh.lock.json`）已删除，依赖它们的 `pnpm kernel:check`（`scripts/check-kernel-version.mjs`）与 `scripts/release/bump.mjs` 一并移除。本文中涉及发行包模板、版本锁、以及已移出本仓库的 console/user 等包的段落保留为**历史存档**，不再代表现行实现；现行约定以 [AGENTS.md](../AGENTS.md) 与 `packages/*` 为准。
>
> **2026-12-20**：`dsh-quick-nav` 已删除（本文中其相关段落为历史存档）；新增 `dsh-ai-desk`（左侧栏「工作台」入口与占位页；项目区按项目 → 任务 → 会话显示，数据落 `$DSH_HOME/ai-desk/state.json`）；`dsh-source-control` 的左侧栏「源代码管理」入口已移除，右侧边栏标签页与输入框分支按钮保留。

---

## 1. 分层架构（内核 → 系统 → 管理组件 → UI → 业务 app）

依赖方向严格向下：每层只消费下层能力，不跨层。

```
┌─ 业务 app（vendored 功能应用）───────────────────────┐
│  （当前无 vendored 成员：协作编排改用官方 agent-team； │
│   全家桶功能应用已于 2026-09-26 移除）                 │
├─ UI（可替换）────────────────────────────────────────┤
│   dsh-focus-session：侧栏会话关注区（置顶/活跃/标签）    │
│   dsh-show-me：消息内复杂内容呈现（围栏 → 图）          │
│   dsh-quick-nav：顶栏实例导航（**保留但不加载**：不再    │
│   出现在任何 profile；2026-10 定）                     │
│   dsh-console client 半区 · 消费管理组件与系统数据，     │
│   不定义模型                                          │
├─ 管理组件（自研核心）─────────────────────────────────┤
│   dsh-console：主机/实例档案 · 生命周期 · 部署编排 ·    │
│   inbox/投递（v1 承载，未来可独立为业务 app）· 总览 ·   │
│   **内置通信面**（发现/心跳 · 事件总线 · 鉴权 · typert   │
│   远程调用 · 控制指令=远程管理，自研）；控制面：决策与   │
│   编排，执行在远程 agent                                │
├─ 系统 ────────────────────────────────────────────────┤
│   dsh-user（身份模型：用户/归属/授权基础，自研）          │
│   认证网关（社区 vendored：登录/会话/鉴权执行）          │
│   LLM 记忆（社区 vendored：dsh-memento——ctx.memory     │
│   seam + SQLite + 门控注入）                            │
│   基础设施能力，无业务含义                             │
├─ 内核（官方 rc 锁定）─────────────────────────────────┤
│   deepseek-harness + 官方内置（dsh-base / dsh-web-app） │
└───────────────────────────────────────────────────────┘
```

### 分层判据

- **系统**：基础设施能力（身份），被上层消费，自身无业务含义。
- **管理组件**：面向"系统/资源运维"的能力（主机、实例、部署、健康）+ **内置实例通信面**（发现/心跳、事件总线、鉴权、控制指令）——IT 管理面。
- **UI**：界面层（布局、组件组合、导航、标签），消费管理组件与系统数据。
- **业务 app**：承载独立业务逻辑/服务（编排、状态机、调度、持久化）的应用——**当前无成员：vendored 协作应用（dst-agent-teams）与全家桶功能应用（task-board/ssh/git-graph 等）已于 2026-09-26 移除，协作编排改用官方 agent-team（实验态）**；**跨层依赖严格向下，UI 层内部允许聚合依赖**（meta 包）。

### 插件协作模式（服务定义 / 提供者 / 消费者）

插件间协作采用 DSH 生态标准模式（官方 capability seam），**不引入独立"契约"概念**：

- **dsh-console 通信面（原 dsh-channel，2026-10 并入本包）= 实例服务提供者**：定义实例类型（id/name/addr/status/health）+ 暴露发现/心跳/状态服务（@Remote，host 面）——实例是通信层发现的对象，放通信面名正言顺。（并入决策见 [merge-channel-into-console](../.agents/notes/implemented/architecture/2026-10-01-merge-channel-into-console.md)。）
- **dsh-console = 实例管理服务提供者**：定义管理档案类型（在 channel 的实例类型上扩展 owner/type/host/version）+ 暴露生命周期/部署服务。
- **console 日志（2026-09 实现）**：控制台/守护日志落盘改**结构化 JSONL 带级别**（`Logger.record`，与纯文本镜像双轨），`readLog` 返回 `records[]`；「日志」页签重做为结构化查看器（来源/级别过滤/搜索/只看错误/跟随·暂停/逐行错误标红与命中高亮、复制可见行）。设计见 [console-structured-log](../.agents/notes/implemented/architecture/2026-09-06-console-structured-log.md)。
- **dsh-quick-nav = 消费者（保留但不加载）**：`import type` 引用提供者的类型（编译期，运行时零依赖）+ 经 Typert `ctx.remote` 调用服务（client 面）；dsh-quick-nav → dsh-console（导航只需实例身份/状态，type-only 依赖降到该包）；**console-ui 已并入 dsh-console 包**（client 半区），其管理界面消费同一 console 服务面。
- 依赖方向向下；"一套概念模型"由提供者唯一定义类型保证。

### UI 布局

UI 不自建布局层：区域结构用**官方原生三列**（sidebar | center | rightbar），**功能优先（不采用皮肤中心，不做换肤）**。自研只加两个消费层——会话关注区（dsh-focus-session）与消息内复杂内容呈现（dsh-show-me）：

| 区域 | 职责 | 插件 |
| --- | --- | --- |
| 顶部区域 | 全局导航与状态（实例跳转/在线）、全局操作入口 | dsh-quick-nav（**保留但不加载**，实例跳转收敛到 console 面板） |
| 侧边栏（列表上方） | 手动钉住的会话（置顶区，可排序/取消；**同一置顶区也可混排 dsh-ai-desk 的任务置顶行**，任务 pin 存 ai-desk state，focus 只读）+ 最近活跃会话（活跃区）；两个区的行菜单**前置官方 rename/fork**（动作落官方数据面）再接自研项（编辑标签、添加到置顶区/从置顶区移除；置顶由本插件承担，归档在官方行里做）；另经官方 slot 在官方会话行的「⋯」菜单追加**添加到置顶区/从置顶区移除**入口——官方图钉只把会话在其所在列表内置前（分组视图 = 所属工作区分组内），本入口钉入跨工作区的置顶区 | dsh-focus-session |
| 侧边栏 | 工作区/会话树管理 | 官方原生 |
| 侧边栏底部 | 功能区快捷入口（控制台 + 设置） | console 入口 + 设置 |
| 侧边栏底部·用户徽标 | 当前用户（人形图标 + 用户名 + 角色 + 经网关时登出），**设置下方**，只消费身份模型 | dsh-user client 半区（/api/user/me） |

**皮肤中心（dsh-web-ui 的 skin-center v2）不引入**：用户明确"不喜欢换皮肤，功能优先"。

**插件组合**走 cordis.patch.yml（DSH 原生）；区域结构不做显隐/顺序/宽度配置，UI 自定义只剩插件组合。

### 设计原则

- **整体性**：一套概念模型（身份/主机/实例）贯穿所有层，不允许逐插件私有模型。
- **控制面/执行面分离**：console 只编排决策，远程 agent 本地执行，SSH 仅用于一次性引导。
- **UI 可替换**：UI 层纯消费层，社区插件随时可换，不进入核心契约。
- **自定义化为核心**：开箱即用是默认值，可自定义是核心能力，贯穿两层——实例（personal 类型可扩展）、UI（插件组合自定义；**不做换肤，皮肤否决**）、发行包（profile 模板 + cordis.patch.yml 覆盖层）。
- **命名空间**：`dsh-*` = 自研家族；`dst-*` = vendored 第三方（明确标记，非家族）。

---

## 2. 核心概念模型

### 用户（身份，系统层）

- 多用户：同一部署可承载多个用户身份。
- 身份是所有层的根：实例归属、通道鉴权、投递目标、部署授权都基于它。
- **用户模型机制**（2026-08 定）：`ctx.user.current()` → `User { id, name, roles }`；身份来源**可插拔**（`IdentityResolver` 接口——网关签发、dsh-user 验签，JWT 标准化方向，可替换 APISIX 类网关）：
  - 网关注入：dsh-gateway 认证后注入身份头（`X-DSH-User-Id` / `X-DSH-User-Roles`），dsh-user 解析；
  - 网关 cookie 验签：clarknu/dsh-gateway 私有 cookie（`dsh_gw_sid`，HMAC-SHA256 + secretFile 读 gateway state.json，**不改 vendor**）；仅接受经可信网关（`x-forwarded-proto: https`）的请求（防重放/CSRF）；
  - 静态配置：cordis.patch.yml 配置用户列表（id/name/roles）。
  - **用户显示**：client 半区侧边栏左下角徽标（人形图标 + 用户名 + 角色 + 经网关时登出按钮，跳 gateway /logout），只消费身份模型、网关可替换。
- **角色三档**（v1）：`admin`（全权）/ `member`（自有实例全权 + shared 按授权）/ `guest`（被授权实例只读）。
- **归属**：实例档案 owner = userId；shared 实例授权记录（owner 授权其他用户可访问/只读）在实例档案。
- **shared 跨实例访问路径**（2026-08 定，SSH 公钥式）：每个实例持有身份密钥对（私钥留本地，v1 每实例一对）；owner 在目标实例配置授权用户/实例的**公钥列表**（authorized_keys 式）；访问者用私钥签名请求 → 目标实例验证公钥 + 授权列表 → 放行（只读/可访问按授权）。不做证书链/CA（v2 再考虑用户级密钥与信任体系）。
- **授权落点**：dsh-user 提供 `instanceAccess(instanceId)` 授权查询，console 执行控制指令时校验（操作分级：查看 member+ / 控制 owner·admin / 部署·主机管理 admin）。

### 主机（部署单元，管理组件档案）

- 物理/远程机器；局域网内（小团队场景）。
- 属性：地址、在线状态（聚合自其下实例心跳）、已部署的发行包版本。
- 一台主机可跑**多个实例**（不限定）。

### 实例（运行单元，管理组件档案）

- **一个实例 = 主机上一个 profile 进程**（本地或远程）。
- 所有实例都是 **personal**（归属某个用户）；**没有 team 实例**。
- 可创建**特殊 personal 实例**，类型为可扩展枚举：
  - `normal`：个人调试/测试，仅本人可见可管
  - `shared`：owner 授权后其他用户可访问（团队协作载体）
  - `host`：承载 console 服务 / 常驻 agent 的实例
  - 后续可扩展：`ci`、`sandbox` 等
- 档案字段：id / name / owner / type / host / addr / status / health / 版本。

### inbox（系统事件消息，v1 于管理组件）

- **实例级**：每实例一份 inbox（console 持久化，按 owner 隔离）；跨实例事件经 channel 同步。
- **聚焦系统级消息**：升级完成 / 任务结果 / 健康异常 / 部署事件——非用户聊天（user 类投递 v2/业务 app 再做）。
- 消息结构：`{id, sender, owner, type, title, body, ts, read}`；投递复用事件总线语义（at-least-once + 幂等）。
- **与 channel 关系**：跨实例事件经 channel 的 **task 平面**（幂等投递）进入本实例 inbox。
- UI：console-ui 消息区（未读角标 + 列表）。

### 最小 agent（远程主机代理）

- 形态：**发行包的 headless host 实例**（无 web UI 的最小组件集），即远程主机的常驻代表。
- 职责：接收 console 指令（部署/创建/启停/升级），本地执行，回传状态；凭据不出主机。
- **通道鉴权**（2026-08 定）：agent↔console 用**实例令牌**（bootstrap 时生成注入 agent，32 hex 随机）——agent 注册/心跳/指令请求携带，console 校验 + 操作级鉴权（角色/授权）；**实例令牌与用户会话分离**（机↔机 vs 人↔机，参考 dsh-relay 双凭证）；浏览器端走 dsh-gateway 会话（cookie 路径，WS/EventSource 无法带 Authorization 头的解法）。
- agent 即 DSH 实例：随时可升级为完整实例直接进去调试，扩展能力不加新协议。

---

## 3. 部署链路（已确认：混合方案）

```
SSH（仅一次性引导）──► 装最小 agent ──► 之后全走 agent/channel
```

### 引导（bootstrap，一次性）

1. console 通过 SSH 在远程主机跑一条引导脚本（局域网内零成本）。
2. 引导内容：部署发行包最小集（agent 组件集）→ 起 headless host 实例（agent）。
3. agent 上线，向 console **主动注册**主机档案 + 实例档案（**不做局域网自动发现**，地址由主机登记时配置/注册获得）。

### 日常管理（control，全走 channel）

- console → agent：`deploy` / `create-instance` / `stop` / `start` / `upgrade` 等结构化指令（typert RPC）。
- 派发模式二选一，指令集相同：多机 hub 经落盘台账（worker 出站长轮询取走，未注册目标显式失败）；
  同机 local 直连守护控制端口（无 addr 时进程内回环）。**local 模式同样支持 `upgrade`**——守护侧
  `handleDaemonControl 'upgrade'` 起独立升级事务，version 走 `payload.version`。
- agent 本地执行（克隆模板 → 新 profile → 起进程 → 注册档案），回传结构化回执。
- 心跳经 channel 上报；主机在线状态 = 其下实例心跳聚合。
- 升级 = 推新版本发行包 → 逐实例滚动重启 → 心跳恢复确认。
- **patch 层升级适配**（2026-08 定，半自动）：升级前校验 patch 层的 target id 是否在新 rc 存在——**校验失败默认回滚**（安全），管理员**显式确认后可跳过失效 patch 继续**（升级 + 报告待适配项）。**回滚保留 3 份**（默认，可配）。

### 传输与调用分层（2026-08 定；2026-09 broker 退场：typert 在 channel 之上，传输 = 直连 + hub/worker 出站拉取）

```
浏览器 UI（console 面板 / quick-nav）
    │  ctx.remote 调用（@Remote / @RemoteScope 业务方法）
    ▼
typert（服务调用层：类型契约 / InvokeRemoteRequest 帧 / Zod 校验）──依赖──►
    ▼
dsh-console 通信面（传输底座：实例发现/心跳/事件总线/实例令牌鉴权/帧路由）
    │  物理承载（可插拔 transport）
    ├── transport: 直连（同进程 / HTTP-WS 直连远程实例）
    └── transport: broker（出站代理，daemon 安全模型）
```

- **依赖方向**：`typert → dsh-console 通信面`（上层调用下层）——**typert 的调用帧由通信面传输**；通信面是 typert 的传输底座，物理传输 = 同机**直连**（loopback 插件路由）+ 多机 **hub 台账 / worker 出站长轮询**。**broker 已退场**（2026-09，见 [console 实例模型](../.agents/notes/implemented/architecture/2026-09-13-console-instance-model.md)）：不做可选后端、不留扩展点（daemon 不开放入站端口的安全模型由"只出站拉取"承接）。
- **职责边界**：typert 只做方法级调用契约（不实现传输）；通信面做寻址（实例表 id/addr/status）、鉴权（实例令牌）、事件（三平面承载 typert `$on` 事件面）（物理投递由 hub 台账 + worker 轮询完成；broker/HMAC wire 协议随 broker 一并退场）。
- **对齐官方**：官方为 `typert（协议）→ Connection 层（ctx.connection.rpc.intercept('/api')，HTTP/WS 传输）`；我们把官方 Connection 的职责放到 dsh-console 的通信面，不发明新分层。
- **待实现**：通信面提供 typert transport 契约（`rpc.send(frame, target)` / `intercept(endpoint, handler)`，对齐官方 `connection.rpc.intercept` 签名）；跨实例调用鉴权复用实例令牌；typert forwardable events ↔ 通信面三平面映射。当前跨实例走 hub 台账 + worker 出站拉取（+ 同机直连）；broker 路径已删。
- **多机走向（proposed）**：跨主机以 **broker-free、console 单入站口 + worker 出站拉取**为主路径（唯一入站面是 console 的插件路由；daemon 长轮询取指令、上报结果与事件；不建对等面，broker 降为可选后端）——方案与分阶段拆解见 [multihost-channel-pull](../.agents/notes/proposed/architecture/2026-09-11-multihost-channel-pull.md)。边界事实：官方 `/api` RPC 面被 BrowserAuth fence（实测 401）；该 fence 是 `dsh-client-connection` 注册在官方 webserver 上的一条 `/api` prefix 路由，不是全局中间件，`webServer.register` 的 exact 路由先命中因而免 fence（实测免凭据 200）；内核 `webserver.host` 只接受 `127.0.0.1 | 0.0.0.0`。

### 部署状态机

```
主机登记 → SSH 引导装 agent → agent 上线注册 → 按需创建实例
        → 升级（版本矩阵整体推进） → 下线/移除
```

### console 单点（已接受）

- console 自身跑在一个 host 实例上；v1 接受单控制面，不做接管机制（设计上留扩展余量）。

---

## 4. 版本矩阵（发行包的版本锁）——已移除（2026-11-29）

> 现状：模板与版本锁已删除；内核版本不再由仓库锁定，各包在 `engines` / `peerDependencies` 声明兼容范围。以下为历史设计。

发行包 = 内核 rc.x + 自研插件 x.y + 社区插件 a.b 的**锁定组合**。

- 建立 release 表：每个 rc 对应一套自研插件版本 + 一套社区插件锁定版本。
- 升级路径：跟随 DSH rc 整体 bump，不散装升级。
- 部署/升级 = 版本矩阵整体推进，console 协调所有主机/实例。
- 分发形态（已确认）：**完整 profile 模板**（git clone 现成 profile 目录直接用），模板即实例种子。
- 落地形式（已删除）：`profiles/master/dsh.lock.json`（版本锁 schema 已定稿：schemaVersion/id/name/version/kernel/bundles/vendored，见 §9）。边界语义：`kernel` = CLI 入口（@deepseek-ai/dsh）版本；`bundles` = profile 组件（含官方内置 base/web-app 与自研插件）；`vendored` = 社区插件锁定。
- **新版本发现（2026-10-01 落地，只报告不升级）**：开发侧 `scripts/check-kernel-version.mjs`（`pnpm kernel:check`；`--check` = 闸门：有新版本或仓库内漂移 → 退出 1，检测失败退出 2 而不冒充"没有新版本"）；管理端 console「版本」页签展示官方 npm dist-tags 与本机 runtime 池最高版本的差异（`checkKernelUpdate` @Remote，TTL 缓存，失败只报错）。发现的版本要进池仍需**人工导入**（导入 = 认领本机已有的官方安装、版本号须完全对上，不代为下载——自动装+导入见 §9）；实例页「升级」对话框从池内选目标版本（默认最新）。两者打通见 §9。
- **实例版本 = 运行时自报（2026-10-04 修正）**：**版本是运行时属性，不是磁盘布局属性**。实例在自己的进程内解析正在跑的内核版本（`packages/dsh-console/src/kernel-version.ts`：`@deepseek-ai/dsh/package.json` 模块解析 → `process.argv[1]`（先解析软链，兼容 `node_modules/.bin/dsh`）→ `process.execPath` 推 npm 前缀，三级依序，都拿不到留空不编造），经通信面暴露（`GET /api/channel/identity`；worker 注册载荷亦携带），落进 `InstanceIdentity.version`；管理端探测该端点取得自报值。**磁盘 runtime 池软链（`currentRuntimeVersion`）只作离线兜底**（实例离线、探测拿不到时读 profile 软链，落 `runtimeVersion`）。UI 顺序 = `version ?? runtimeVersion ?? '—'`。旧表述"只有引用池的新布局实例才有版本"作废——全局/自带安装的实例没有池软链，只按磁盘猜会恒空（真机实测：3082 跑全局安装 dsh，池软链不存在 → 版本恒 `—`）。

### Profile 矩阵（四个模板，2026-11-29 已删除）

| profile | 用途 | bundles 内容 |
| --- | --- | --- |
| **master** | 开发 + 正式 | 官方基线 + 自研核心（user/console/focus-session）+ vendored 全家桶 |
| **dev** | 管理端 console 组合（日常开发） | 官方基线（自研 user/console/focus-session 经 patch insert；其余按需 `dsh plugin --profile dev add <被测>` 临时装入） |
| **explorer** | 多插件集成探索（变动最快） | 官方基线 + 核心组合（user/console/focus-session）——测试时临时增删 |
| **minimal** | 官方默认（最小可跑） | 官方基线（base + web-app），无自研/社区插件 |

原则：**web 是正式基线（~/.dsh），测试环境用独立 DSH_HOME 目录隔离**（非共享 home 的 profile 隔离，sessions/settings/storages 完全独立）；自研插件经 cordis.patch.yml insert（不进 bundles）；webserver 端口独立配置（避开正式 3080）。版本矩阵锁（dsh.lock.json）各自维护。

**测试环境固定矩阵**（2026-08 定，不靠猜——脚本 `scripts/dsh-profile.sh` 一键启停/restart/status；实例清单权威源 = **注册表** `~/.dsh-home/registry.json`，读写用 `scripts/dsh-registry.mjs`，运行时**不扫描目录**，`import` 子命令显式登记现有实例）：

| 环境 | DSH_HOME | profile | 端口 | 角色 |
| --- | --- | --- | --- | --- |
| web | `~/.dsh` | web | 3080 | 正式 GUI + **管理端**（console role: console，内置通信面；3080 常驻，重启会断开 GUI 会话） |
| web2 | `~/.dsh-web2` | web2 | 3082 | **开发**（日常开发/UI 基线验证） |
| web3 | `~/.dsh-web3` | web3 | 3083 | **探索/测试**（变动最快；`DSH_CHANNEL_ID=web3`） |
| web4 | `~/.dsh-web4` | web4 | 3084 | instance（`DSH_CHANNEL_ID=web4`） |
| daemon | `~/.dsh`（与 web **同 home 的另一个 profile**） | daemon | 控制口 3089（无 web） | 总控主机守护 `host-master`（`hostId: 'master'`；管理端启动时自启；多机经 hub/worker 出站拉取，broker 已退场） |

profile 目录名 = 实例名（各实例在自家 home 的 `profiles/<实例名>`，`dsh --profile <名>` 即 boot 之）；web2/3/4 内容同源 web 全家桶，目录各归各实例，可逐实例补丁/升级。实例模板（`profiles/master|dev|explorer|minimal`，2026-11-29 已删除）曾是**另一层命名**（模板 = 创建时快照）——现在实例只保留各自 home 下的 profile 目录。

实例矩阵权威源 = 管理端 web（3080 的 `dsh-console.launch` 配置）；quick-nav/console 从 `DSH_CONSOLE_ADDR` 拉实例表（实例清单权威源 = 注册表 `~/.dsh-home/registry.json`）。

**实例进程定位 / 就绪判定**（`scripts/dsh-profile.sh`，杜绝"假重启"）：定位 = argv 形态扫（pgrep）+ **端口占用者反查**（`ss -ltnp`）双路，候选 pid 扫到一半退出（ENOENT）跳过继续扫、不报错；身份 = home + profile 双匹配，官方 `dsh web` 不显式设 DSH_HOME、按默认 `~/.dsh` 认；就绪 = **本次 spawn 的 pid 存活** 且 **该端口占用者就是这个 pid**（headless 只看 spawn 的 pid）——「某进程活着 + 端口在听 + HTTP 有应答」会被占着端口的**旧进程**骗成假就绪；spawn 退出/超时打印 `/tmp/dsh-<名>.log` 尾部并非零退出。见 AGENTS.md「测试环境」段与 [假重启修复 note](../.agents/notes/implemented/fix/2026-10-04-dsh-profile-ready-bind-spawned-pid.md)。

---

## 5. 分层 × 插件矩阵

**原则**：系统层（身份/通信）全自研（护城河，社区仅作设计参考）；管理组件自研主体 + 通用能力采用社区；UI/业务 app 以社区为主（vendored），自研只做差异化插件（nav/focus-session/show-me）。

### 自研插件（packages/）

| 插件 | 层 | 职责 | 状态 |
| --- | --- | --- | --- |
| dsh-user | 系统·身份 | 身份模型（用户/归属/授权基础）；**身份来源可插拔（IdentityResolver 接口）**；client 半区侧边栏用户徽标（/api/user/me） | ✅ 已实现（29 测试；gateway cookie 验签 + 侧边栏徽标/登出，见 §9） |
| ~~dsh-channel~~ | ~~系统·通信~~ | ~~发现/心跳、事件总线（at-least-once/幂等/TTL/三平面）、鉴权、控制指令；实例服务提供者（实例类型 + 发现/状态服务）；多机回路（hub 注册/台账派发 + worker 出站拉取）~~ | 🗑 2026-10 并入 dsh-console，见 [note](../.agents/notes/implemented/architecture/2026-10-01-merge-channel-into-console.md) |
| dsh-console | 管理组件 | **纯服务端**：主机/实例档案、生命周期、部署编排、inbox/投递、总览数据；**内置通信面**（原 dsh-channel：发现/心跳、事件总线、鉴权、控制指令、多机 hub/worker 回路）；**实例服务提供者**（扩展类型 + 发现/状态/生命周期/部署服务） | ✅ 已实现（**249 测试**（含原 channel 通信面）；HTTP 端点 instances/control/identity + registry/池/删除恢复的 @Remote 面；daemon/instance/agent 四角色 + 多机 hub 接入；升级回滚见 §9） |
| dsh-console-ui | UI（并入 dsh-console） | 总览/管理界面——**client 半区并入 dsh-console 包**（ConsoleBadge + 实例控制面板，sidebar.footer.action 入口，仅管理端显示）；实例行版本 **自报优先**（实例经通信面自报的运行内核版本），缺失才回退磁盘 runtime 池软链（离线兜底） | ✅ 已并入（非独立包） |
| dsh-quick-nav | UI | 顶栏实例快捷导航（跳转/在线状态），实例档案读端 | ⏸ **保留但不加载**（不进任何 profile；单测保真） |
| dsh-focus-session | UI | **会话关注层**：侧栏「置顶」区（钉住/拖拽排序/行尾取消钉）+「活跃」区（最近活跃会话，`updatedAt` 序，上限 5）+ 会话标题**胶囊标签**（人工标签）+ 经官方 slot（`sidebar.workspaces.session.menu.item` order 500）在官方会话行「⋯」菜单里提供**添加到置顶区 / 从置顶区移除**入口（地球字形：点 = 钉入/移出本插件的置顶区），不在行 hover 动作区加图标；两个区的行菜单前置官方 `rename`(200)/`fork`(300)（同 id/顺序/图标/文案，动作落官方 `ctx.uiWorkspace` 与官方改名调用路径）再接自研项（编辑标签、添加到置顶区/从置顶区移除；官方 pin/archive 不进关注区菜单——置顶由本插件承担，归档在官方行里做）；两个区的菜单项是 `menu.ts` 手写 DOM 克隆、非官方 `MenuItemButton`（后者只用在官方会话行 slot）；标签弹框照官方 Modal 契约；拥有钉住/标签 settings 数据。**两套置顶的区别**：官方行级图钉把会话 id 写进 `dsh-workspace` registry 的注册表级 `pinnedSessionIds`，效果是把会话排到**它所在列表的前列**（分组视图 = 它所属工作区分组内，平铺视图 = 整表前），会话不离开原工作区、不形成跨工作区聚合；本插件的 `pinned` 是侧栏列表上方**跨工作区的独立置顶区**。两者数据独立、语义不同、并存。两个区的「当前会话」选中态 = **观察官方侧栏 DOM 反推**（读 `[data-row-key^="session:"][aria-selected="true"]` 行的 id——内核未经公开 client 服务暴露当前选择，ui-workspace 的 selection store 是私有的）；视觉照官方选中 token `--dsw-alias-interactive-bg-hover`，ARIA 用 `aria-current` 而非 `aria-selected`（我们的行是 `role=button`，后者在 button 上无效；官方行是 treeitem） | ✅ 已实现（136 测试） |
| ~~dsh-focus-tabs~~ | UI | ~~顶部会话标签行（Alt+P 固定、Alt+1..9 切换、编号标题、状态圆点）；只读消费 dsh-focus-session 的钉住数据~~ | 🗑 2026-10 删除，见 [note](../.agents/notes/implemented/architecture/2026-10-01-drop-desk-and-focus-tabs.md) |
| dsh-show-me | UI | **复杂内容呈现层（show-me）**：约定围栏 ```show-me + 提示词段（内容复杂到读不下去时改用"一张图"交付）→ 客户端观察会话 DOM（照官方 `CodeBlock` 形状：`md-code-block` + `infostring` 类名子串 + 祖先 `data-streaming`）→ **消息内就地渲染成图片**（自绘 SVG → `data:image/svg+xml` → `<img>` 惰性图片；图/源码/复制切换）；只作用于 **AI 输出**（用户消息走官方 `MessageText`，不做 markdown）；旧围栏名 `plan-show` 作 legacy 别名继续渲染；验收硬规则：**无证据 = 未验证**。无独立界面（侧栏入口与面板已删除） | ✅ 已实现（32 测试 + dev 实例（web2/3082）真机自验；命名与对外叙事见 [note](../.agents/notes/implemented/process/2026-10-01-dsh-show-me-naming.md)，场景/分期/调研见 [note](../.agents/notes/proposed/feature/2026-09-13-dsh-plan-show-scenarios-and-directions.md)，DOM 钩子契约见 [note](../.agents/notes/implemented/feature/2026-09-13-plan-show-inline-dom-hooks.md)） |
| dsh-ai-project | 业务 app·工作流 | **`/task` 命令面**：`list` / `next` / `init` / `new` / `show` / `start` / `accept` / `reject`，另有直接命令 `/task_list` / `/task_show`；状态只在 `tasks/*.md` 的 `turn`（待写验收/待派发/待判定为只读推导），验收契约非空才可派发、`reject` 必须带原因；命令结果只读写项目文件、不进模型、不起进程；`start` 按 `dispatchMode` 默认启动 one-shot 子 Agent 并把结果回传当前会话，也可创建/启动 Task 专属会话（不切 UI）、注入当前会话或只改 turn；另有 `task_list`/`task_show` 两个模型工具按需读取队列，以及右侧栏 Task Operations UI（只读 Host 路由 + 复用 `/task` 命令）；通过 `ctx.fs` 读写，本地与 remote-dev 会话一致；v0 无 UI / gate / ledger | ✅ 已实现（98 测试）；设计评审见 [review](../docs/research/2026-11-29-dsh-ai-project-design-review.md)，决策见 [note](../.agents/notes/implemented/feature/2026-11-29-dsh-ai-project.md) |
| ~~dsh-desk~~ | UI（平台） | ~~布局/插件组合自定义平台（不包含皮肤——皮肤中心已否决），meta-package，"我的"=personal 哲学；工具入口组装器~~ | 🗑 2026-10 删除，见 [note](../.agents/notes/implemented/architecture/2026-10-01-drop-desk-and-focus-tabs.md) |

> dsh-quick-nav 保留源码但不进任何 profile（实例跳转收敛到 console 面板）；按插件协作模式，dsh-console 的内置通信面提供实例服务，nav 是纯读端消费者。

### 适配层（执行面，已导入未启用）

| 插件 | 层 | 职责 | 状态 |
| --- | --- | --- | --- |
| ~~dsh-wsl-bridge / dsh-ssh-bridge~~ | ~~适配层·执行面~~ | ~~WSL / SSH 执行面桥：常驻 bash、远程文件工具、挂载点与会话自动切换~~ | 🗑 **2026-10-31 源码删除**（`3486390`）、**2026-11-29 从桌面 profile 卸载**；远程执行面由 dsh-remote-dev 接管 |

| dsh-remote-dev | 适配层·远程开发 | **WSL/SSH 统一设备模型**（协议是设备的一个字段）：设备档案（`$DSH_HOME/remote-dev/devices.json`，不含密钥）+ 设置页「远程开发」（增删改/启用、连接测试、~/.ssh/config 导入、生效连接 `ssh -G` 诊断、浏览入口）+ 右栏远程文件浏览器（悬停预览）+ `rd_*` 执行工具（常驻 shell/读写编辑/列表）+ **Remote SSH 会话模式**（`~/.dsh-remote-dev/<deviceId>/…` 挂载 + preset 内标准 `bash`/`read`/`write`/`edit`/`grep`/`glob` + 宿主出口 `host_exec`，设备由挂载 cwd 决定）+ **官方工作区文件面板与侧栏终端跟随远端**（包装 `workspaceFiles` 与 `spawnTerminal`）+ **composite `ctx.fs`**（mount 路径/target 读写远端，其余委托本地）+ 回环路由 `/api/dsh-remote-dev`；SSH 传输与帧协议源自 ssh 桥 | 🧪 **0.6.0**（167 测试，真机 OpenSSH 验证；0.5.1 修内核 ≥0.3 会话 cwd 规范化 [note](../.agents/notes/implemented/fix/2026-12-13-remote-session-cwd-canonical.md)，0.5.2 补 0.3 的 directory-flow 洞让「添加工作区」回来 [note](../.agents/notes/implemented/fix/2026-12-13-workspace-directory-flow-holes.md)，0.5.3 设备行不再阻塞首次列表 [note](../.agents/notes/implemented/fix/2026-12-13-device-rows-must-not-block-listing.md)）；会话执行面已就绪，剩余：变更监听/内容搜索、选择器/workspace 深度集成、后台任务、危险命令护栏（要求内核 ≥0.2.2-rc.5）；设计见 [note](../.agents/notes/implemented/feature/2026-11-29-remote-dev-plugin.md)，session world 见 [note](../.agents/notes/implemented/feature/2026-11-29-remote-dev-session-world.md) |

> 2026-10-31 从仓库外**原样导入**（纯 ESM JS，无构建步骤、无 tsconfig），不进任何 profile；启用前置条件是内核基线先迁到 ≥0.2.1-rc.2。决策、排除物与代价见 [note](../.agents/notes/implemented/architecture/2026-10-31-import-execution-bridges.md)。

> `dsh-remote-dev` 不是对两个桥的 fork：它用同一个**远程设备**概念重新组织配置与浏览，先落地“看得见”的部分；执行面迁移按顺序在其上补（持久 shell → fs seam → 挂载/会话自动应用）；`ctx.fs` 已按 mount 路由，`subprocess` 仍未 world 化；旧桥已删除。

### 社区直接采用（vendored，相似度极高不重复造）

| 插件 | 层 | 用途 | 说明 |
| --- | --- | --- | --- |
| ~~dsh-web-ui 全家桶（@linxin666 scope）~~ | ~~UI + 业务 app~~ | ~~task-board / git-graph / ssh / skill-explorer~~ | **2026-09-26 全部移除**：UI 一律官方原生 + 自研关注层，不再引入 vendored UI 应用（见 [trim-vendored](../.agents/notes/implemented/architecture/2026-09-26-trim-vendored-ui-and-gateway.md)）；社区调研结论保留在 `docs/community-reference.md` |
| ~~better-sidebar（omdsh-dev）~~ | ~~UI~~ | ~~侧边栏框架（文件/编辑器/终端/Git 面板），registerTab/registerFileViewer 扩展点~~ | **2026-09-26 移除**：侧边栏一律用官方原生，不再引入该框架（见 [drop-better-sidebar](../.agents/notes/implemented/architecture/2026-09-26-drop-better-sidebar-official-sidebar.md)）；社区调研结论仍留在 `docs/community-reference.md` |
| ~~dst-agent-teams（@nanmicoder）~~ | ~~业务 app~~ | ~~多 Agent 协作编排~~ | **2026-09-26 移除**：协作编排改用**官方** agent-team（实验态，内核自带）；不再 vendored |
| ~~dsh-gateway（clarknu）~~ | ~~系统·认证网关~~ | ~~登录/认证（scrypt、fail-closed、限速、吊销、多站点）~~ | **2026-09-26 下架**：实例只走官方 token 登录；独立部署（单一共享网关 + 官方会话桥）仍为 backlog，见 §9。既有不兼容：0.1.7 上其 `scope.settings.register` 已失效 |
| dsh-memento（PerryLink） | 系统·LLM 记忆 | ctx.memory seam + 本地 SQLite + memory 工具 + 门控/审计注入 | ✅ 已选定（2026-08，npm v0.4.4 活跃）；纯本地；npm 安装 + lock 锁版本；**消费方 = agent 会话/上层插件经 ctx.memory 运行时使用（非 type-only 协作）**；官方无 memory，社区填补 |
| ~~dsh-prometheus~~ | ~~管理组件~~ | ~~有界 Prometheus 指标 + Grafana 总览数据面~~ | **2026-09-26 评估后不引入**：上游 npm 0.1.0 的 8 个官方 peer 精确钉 `0.1.0-rc.6` → 0.1.7 的 peer 闸门会拒装；console 总览继续用手工数据，指标面将来重评（社区调研结论保留在 `docs/community-reference.md`） |

> **已移除/已实现**：dsh-topbar-manager（顶栏治理）删除——nav 直接注入顶栏，不设统一注册表；dsh-update-checker（升级/备份/回滚）删除——作为 dsh-console 遗留项（console 生命周期未来补）；dsh-agent-relay（HMAC 事件总线骨架）submodule 移除——仅作 channel 设计蓝本，事件总线已由 channel 自研实现；dsh-daemon 已实现——**融入 dsh-console 的 daemon 角色**（守护进程：本机实例 spawn/kill/追踪/重启三分支/busy 锁，控制面在 console）。

### 设计参考（不引入，只借鉴）

| 插件 | 层 | 借鉴点 |
| --- | --- | --- |
| dsh-weave（Iroh P2P） | 系统·通信 | channel 发现/心跳/事件投递的设计蓝本（stage=design-preview） |
| SunNull/dsh-relay（Wire-Trunk） | 系统·通信 | 主动拨出 + 认证补在入口 + 实例/用户凭证分离 |
| deepseek-harness-remote | 系统·通信 | typert 远程调用面收缩（ApiProxy-only）+ 版本协商 |
| dsh-remote-link | 系统·通信 | QR+HMAC 配对、cookie 会话（WS 无法带 Authorization 的解法） |
| dsh-agent-message | 系统·通信 | 控制指令投递模式/回执状态机/离线恢复 |
| dsh-passwords / dsh-local-hanaccount | 系统·身份 | 多租户（v1 不做）、静态配置 workspace scoping |
| dsh-remote-tunnel | 管理组件 | 主机档案 + 生命周期 + 审计 CLI 结构 |
| dsh-plugin-doctor | 管理组件 | 发行包质量门禁（版本锁校验 + 冒烟） |
| dsh-better-session-title / dsh-hotkeys | UI | nav+tabs 功能对照 / 快捷键实现层 |
| dsh-skin-switcher | UI | 双皮肤引擎协调（启动迁移） |

### 排除边界（避免误引）

- dsh-AuthInOne / dsh-oauth：LLM provider 登录域，非用户身份
- ZinkLu/dsh-channel / 各 IM 渠道插件：消息渠道，非跨实例通信
- HuanLinOTO/dsh-plugin-ya-workspace-sidebar：**AGPL-3.0**，不可 vendored（license 红线）

---

## 6. 社区参考（已核实）

> 完整分层调研见 **[docs/community-reference.md](community-reference.md)**（按新架构六条线扫描，含每层可借鉴点与 License 红线）。核心结论：
> - **身份（dsh-user）**：dsh-passwords（多租户主/子用户+配额）、dsh-local-hanaccount（静态配置模式）、dsh-webui-auth / dsh-gateway（网关注入模式）——双模式均有社区对标
> - **通信（dsh-channel）**：dsh-weave（Iroh P2P 发现/心跳，设计蓝本）、dsh-remote-link（QR+HMAC 配对鉴权）、dsh-agent-relay（事件总线骨架）、SunNull/dsh-relay（Wire-Trunk 传输底座）
> - **管理（dsh-console）**：dsh-remote-tunnel（部署编排）、dsh-update-checker（升级回滚蓝本）、dsh-forge mailbridge（inbox 对应物）
> - **UI**：dsh-web-ui（vendored 全家桶，含 License 陷阱；皮肤中心已否决）、dsh-plugin-pack-web（版本锁 schema 参考）
> - **远程/agent**：dsh-ssh（主机档案+执行面板）、dsh-daemon（headless host 常驻）

| 参考 | 项目 | 说明 | License |
| --- | --- | --- | --- |
| dsh-web-ui | [zhu1090093659/dsh-web-ui](https://github.com/zhu1090093659/dsh-web-ui) | DSH Web GUI 插件+皮肤全家桶，含聚合包 dsh-web-ui-all、皮肤中心 v2 | Apache-2.0（4 子包 BSD-3-Clause、1 皮肤 CC BY-NC-SA） |
| dst-agent-teams | [NanmiCoder/dsh-agent-teams](https://github.com/NanmiCoder/dsh-agent-teams) | 船长式多 Agent 编排（持久成员/任务 DAG/直接消息/活动面板） | MIT |
| 插件包参考 | [baihejiangnan/dsh-plugin-pack-web](https://github.com/baihejiangnan/dsh-plugin-pack-web) | 30 插件一键复刻包，Plugin Pack Schema v1（版本锁格式参考） | MIT |

---

## 7. 已确认决策记录（ADR 摘要）

| # | 决策 | 结论 |
| --- | --- | --- |
| 1 | 定位 | DSH 是内核，本仓库产出团队发行包 |
| 2 | 分发形态 | (c) 完整 profile 模板，git clone 直接用 |
| 3 | 实例归属 | 无 team 实例，全部 personal；特殊类型 shared/host 可扩展 |
| 4 | 远程主机 | 支持；一台主机可跑多个实例 |
| 5 | 远程部署 | dsh-console 承担（控制面）；SSH 仅一次性引导，日常全走 agent/channel |
| 6 | 最小 agent | 发行包 headless host 实例（凭据不出主机） |
| 7 | console 单点 | 接受，v1 单控制面 |
| 8 | host-manager | 历史遗留作废，dsh-console 重新设计 |
| 9 | UI 层 | 社区或社区改造；dst-* 标记 vendored |
| 10 | 网络环境 | 小团队局域网，SSH 引导与 agent 通信均简单 |

---

## 8. 命名冲突调查（2026-08，npm + GitHub 实查）

| 计划名 | npm 占用 | GitHub 占用 | 判定 |
| --- | --- | --- | --- |
| dsh-user | 无（官方 dsh-user-questions/-approval 为审批 seam，语义不同） | 无 | ✅ 可用 |
| dsh-channel | 无 | ⚠️ ZinkLu/dsh-channel（IM 消息渠道：Telegram/微信/飞书） | ⚠️ 名字被占，语义不同（消息渠道 vs 跨实例通信）；**2026-10 包已并入 dsh-console**，此名不再由本仓库占用（见 [note](../.agents/notes/implemented/architecture/2026-10-01-merge-channel-into-console.md)） |
| dsh-hub | ❌ @marecgents/dsh-hub（Tauri 桌面壳）、dsh-hub-oauth-gateway | ❌ 多个（均为插件市场/目录语义） | ❌ 必须改名 |
| dsh-quick-nav | 无 | 有 dsh-quick-navbar（不同名） | ✅ 可用 |
| dsh-session-tabs | 无 | 有 dsh-session-manager / dsh-side-session（不同名） | ✅ 可用 |
| 发行包定位 | — | dsh-web-ui-all（个人全家桶）、dsh-plugin-pack-web（个人复刻包） | ✅ 团队发行包无同类 |
| dsh-show-me | 无（裸名 `show-me`/`showme` 是别的包，不涉 `dsh-` 前缀） | 无 | ✅ 可用（2026-10 实查；同名的只有 humanlayer 的 `show-me` skill，非包名） |

**最终命名决定（2026-08 拍板）**：
- dsh-channel：**保留原名**（dsh- 前缀为自研家族标记，社区撞名不影响）；2026-10 整包并入 dsh-console，名字随之停用（见 [note](../.agents/notes/implemented/architecture/2026-10-01-merge-channel-into-console.md)）
- dsh-hub → **`dsh-console`**（总览/管理/编排控制台；dsh-cockpit 已被 npm 占用，排除）
- dsh-session-tabs → **`dsh-tabs`**（短、与 dsh-quick-nav 风格统一；npm/GitHub 均无占用）
- dsh-tabs → **`dsh-focus-tabs`** + 新建 **`dsh-focus-session`**（会话关注层拆分：顶部标签行 vs 侧栏关注区；npm 无占用，社区 `dsh-focus-chat` 为同前缀但语义不同——社区指「聚焦阅读视图」）；dsh-focus-tabs 已于 2026-10 删除，见 [note](../.agents/notes/implemented/architecture/2026-10-01-drop-desk-and-focus-tabs.md)
- dsh-web-ui2 → **`dsh-desk`**（个人化工作台语义，呼应"实例皆 personal"哲学；dsh-ui 被 2021 空壳包占用、dsh-toolkits 与 dsh-plugins 集合概念混淆、dsh-web-ui2 为将就续作名、dsh-fleet-ui 社区已有 dsh-fleet 系列、dsh-distributed-ui 过于学术；npm/GitHub 均无占用）；dsh-desk 已于 2026-10 删除，见 [note](../.agents/notes/implemented/architecture/2026-10-01-drop-desk-and-focus-tabs.md)
- 社区全家桶：**dsh-web-ui（@linxin666 npm）**（npm 安装 + lock 锁版本，保留原名，改造走 cordis.patch.yml 补丁层，不 fork）
- dsh-plan-show → **`dsh-show-me`**（2026-10；名字陈述的层面从"某一类产物（plan）"改为"这件事（show me）"，围栏/工具/端点随之改名，旧围栏名 `plan-show` 保留为 legacy 别名；否决清单与占用实查见 [note](../.agents/notes/implemented/process/2026-10-01-dsh-show-me-naming.md)）

---

## 9. 开放问题（下一阶段设计）

> 标注"有答案"的项，答案来自社区调研（docs/community-reference.md），补定时先读对应条目。

- [x] ~~身份模型的具体机制~~（已定 2026-08 → **2026-08 实现**）：`ctx.user.current()` → User{id,name,roles}；身份来源可插拔（`IdentityResolver` 接口：网关注入头 / gateway cookie 验签 / 静态配置）；角色 admin/member/guest；授权查询 instanceAccess + console 校验；侧边栏用户徽标（client 半区 /api/user/me + 登出）
- [x] ~~认证网关选型~~（已定 2026-08）：**dsh-gateway（clarknu）** 为主选（成熟/多站点/fail-closed/热生效），dsh-webui-auth 安全手法作补强参考；vendored 实测二选一
- [x] ~~通道鉴权细节~~（已定 2026-08）：agent↔console 用**实例令牌**（bootstrap 注入，32 hex）+ 操作级鉴权；令牌与用户会话分离；浏览器端走网关 cookie（WS 无法带 Authorization 的解法）
- [x] ~~事件总线传输与投递语义~~（已定 2026-08）：**at-least-once + UUID 幂等去重 + 7 天 TTL + 指数退避**；事件三平面分类 control（request/ack）/ task（幂等）/ session（仅显式共享）——参考 dsh-weave（dsh-agent-relay 曾作蓝本，submodule 已移除——channel 已自研实现）
- [x] ~~权限模型细节~~（已定 2026-08）：角色 admin/member/guest；shared 实例 owner 授权（可访问/只读）；操作分级（查看 member+ / 控制 owner·admin / 部署·主机管理 admin）——参考 dsh-passwords
- [x] ~~版本矩阵落地格式~~（已定 2026-08；**2026-11-29 随模板删除作废**）：dsh.lock.json 定稿 schema（schemaVersion/id/name/version/kernel/bundles/vendored）——参考 Plugin Pack Schema v1
- [x] ~~局域网内的发现方式~~（**否决** 2026-08）：不做局域网自动发现（mDNS 广播）——实例发现 = **agent 主动注册 + console 已知地址列表**（主机登记时手配地址）
- [x] ~~实例档案共享契约载体~~（已定 2026-08，最终表述）：**不提"契约"概念**——插件协作模式：dsh-console 通信面提供实例服务（类型+发现/状态），dsh-console 管理面提供管理服务（扩展类型+生命周期），nav 消费 dsh-console、console-ui 消费 console（`import type` + `ctx.remote`）
- [x] ~~升级回滚策略~~（已定 2026-08）：升级前快照（bundles+lock+patch）→ patch 校验（失败默认回滚/管理员确认可跳过）→ 滚动重启 → 心跳确认 → 失败自动回滚，**保留 3 份**——参考 dsh-update-checker
- [x] ~~总览 UI 归属~~（已定 2026-08 → **2026-08 并入 console**）：原"console 纯服务端、总览界面独立为 dsh-console-ui"——**已并入 dsh-console 包**（client 半区：ConsoleBadge + 实例控制面板，sidebar.footer.action 入口，仅管理端显示）；无独立 dsh-console-ui 包
- [x] ~~agent 最小组件集清单~~（已定 2026-08；2026-10 随 channel 并入更新）：**dsh-base + dsh-console + dsh-user**（console 以 `role: 'agent'` 只挂通信面；无管理面/无 UI——agent 只执行，控制面/执行面分离）
- [x] ~~vendored 机制落地~~（已定 2026-08 → **2026-08 改统一 npm**）：原"dst-agent-teams submodule 本地安装；dsh-web-ui submodule 锁源码 + npm 安装"——**已改为统一 npm 安装 + lock 锁版本**（dsh-memento / dst-agent-teams npm 均有发布版，submodule 已移除；见 Vendoring policy）
- [x] ~~皮肤中心 v2 接入方式~~（**否决** 2026-08）：用户明确不喜欢换肤、功能优先——不引入皮肤中心，UI 自定义维度=插件组合
- [x] ~~全家桶工具入口组装边界~~（**已实现** 2026-08，见 [sidebar-slot-assembly-boundary](../.agents/notes/proposed/architecture/2026-08-23-sidebar-slot-assembly-boundary.md)）：task-board/ssh/skill-explorer 不走官方 sidebar 插槽而是 DOM 注入，dsh-desk 组装器（re-parent + CSS 覆盖）已实现摆位；③ 组装配置化（footSpacing/tools 显隐进设置页）、⑤ 通用性（运行时发现 `data-dsh-part` entry）、② CSS 回退静默、④ rail 折叠态视觉验收（web2 实测正常）、**① slots 型插件显隐（git-graph 开关：`assembler.slots.gitGraph`，CSS 覆盖 chip+dialog，实时生效）** 全部落地。（better-sidebar 为整体工作台框架、不纳入组装，已于 2026-09-26 整包移除，侧边栏改用官方原生。）**2026-10 失效**：vendored 全家桶与 dsh-desk 组装器均已删除，见 [note](../.agents/notes/implemented/architecture/2026-10-01-drop-desk-and-focus-tabs.md)。

- [ ] **typert 接入（传输与调用分层落地）**（2026-08 定分层，见 §3「传输与调用分层」；**第一二期已落地**，见 [typert-integration](../.agents/notes/implemented/architecture/2026-08-23-typert-integration.md)）：`typert → dsh-console 通信面`（typert 调用帧经通信面传输，broker 为通信面可选后端）。内核 0.1.1-rc.2 内置 typert 运行时；构建期 generator 需源码（vendored typert-protocol）。**第一期**：通信面 @Remote（list/get/brokerStatus）+ 构建管线 + quick-nav `ctx.remote.channel.list()`。**第二期**：console @Remote（listInstances/controlInstance）+ ConsoleBadge 改 ctx.remote；**broker 下沉通信面**（console 无 broker 接口，经 `ctx.remote.channel.brokerStatus()`）。**剩余（第三期）**：① 跨实例 @RemoteScope 控制指令（console→instance/daemon）② transport 选择策略（直连 vs broker）③ typert forwardable events ↔ 通信面三平面映射。
- [ ] **多机（broker-free，2026-09-11 提案）**（见 [multihost-channel-pull](../.agents/notes/proposed/architecture/2026-09-11-multihost-channel-pull.md)）：目标形态 = 总控主机唯一 web 实例（dsh-console，内置通信面）为全集群控制面，每台工作主机一个 headless daemon 管本机 web 实例，实例间经通信面通信。现状阻碍（实测/读码）：① 直连 RPC 打官方 `/api/{ns}/{method}` → BrowserAuth fence 401，插件自注册路由免 fence（3082 `/api/console/instances`、3083 `/api/quick-nav/instances` 实测 200）；② 跨进程载体只有 daemon 手写的 `127.0.0.1:controlPort`（管理组件内、无凭据校验）与 broker，而 broker 无实现（`packages/dsh-agent-relay` 缺失、19121 无监听）→ `sendControl` 在无 relay 时空转、relay 不可达时 catch 吞错，`deployInstance`/`upgradeInstances` 静默；③ 通信面无自己的 server、事件总线无远端投递、每事件 TTL 未生效且去重与 inbox 仅在内存；④ 身份只能来自 `relay.agent`/`DSH_CHANNEL_ID`；⑤ console 的 `/api/console/instances`、`/api/console/control` 无凭据校验（免凭据 POST 可达 handler，实测 400 非法指令），当前仅回环可及；⑥ 注册面默认信任（未配 tokens 即放行、注册无条件覆写 launch 的 addr）；⑦ daemon 运行时实例清单不持久化 → 孤儿进程。方案要点：**console 单入站口 + worker 出站拉取**（注册/保活、长轮询取指令、回执、事件上行）、console 落盘指令台账、归属唯一权威、令牌在 v1 内闭环（含默认 deny）、在线判定改用正向存活证据、事件经 hub 中继（seq 游标 + 持久去重）、地址语义分列 `localAddr`/`browserAddr`；**不建对等面**，实例不暴露控制面（生命周期全经本机 daemon）。**v1 = P1a 控制闭环 + P1b 部署/升级/状态/日志 + P2 事件面**；P3 为引导可执行、令牌轮换吊销、用户级会话鉴权。**P1a 已落地（2026-09-11）**：通信面增 `mode/id/console/token`（local/hub/worker）、hub 路由 `register`/`commands`/`result`（实例令牌鉴权、默认 deny、归属冲突拒绝）、落盘指令台账（租约重投 + 重启恢复）、worker 出站注册与长轮询；console 接入注册落档案 + inbox、控制经台账派发（未注册显式失败）、`deployInstance` 先派发后登记、hub 探测跳过跨机与已注册目标；同机 local 模式保留直连（daemon `controlPort`）。遗留见 note「P1a 遗留」。
- [ ] **多 dsh 协同（主端集群控制 → 自主协同干活）**（2026-09 用户愿景，见 [multi-dsh-collaboration](../.agents/notes/proposed/architecture/2026-09-03-multi-dsh-collaboration.md)）：登录一个主端，便捷部署/启动其他主机 dsh、主端统一插件升级、（最好）打开他机工作区、最终多 dsh 自主协同。已确认方向：星型（console 协调）+ 干活型/动脑型都要 + 邀请制授权。**v1**：部署新主机 UI（SSH bootstrap 已有脚本 → console 补 UI）+ 统一升级（捡起挂起的升级回滚，**引擎已落地** 2026-09-04，见 unified-upgrade-engine note）+ 便捷跳转（console 面板每实例「跳转」）。**v2**：远程工作区（跨实例会话共享，最难，官方无概念；v1 用跳转替代）。**v3**：自主协同（console 调度员拆任务分派，需能力发现/可用性/任务委托协议）。
- [ ] **认证网关独立部署**（2026-09 用户定：网关应只有**一个**、不随 dsh 实例启动，见 [gateway-standalone-deployment](../.agents/notes/implemented/architecture/2026-09-05-gateway-standalone-deployment.md)）：已从实例 profile 移除（web2 去 patch insert + 去依赖，重启验证）；待落地：单一共享网关进程（独立 DSH_HOME/进程）+ 各实例 dsh-user `gatewayCookie`/网关注入改指该网关 + 官方 BrowserAuth fence 会话桥（见 [alpha5-auth-official-token-vs-user-login](../.agents/notes/proposed/architecture/2026-09-03-alpha5-auth-official-token-vs-user-login.md)）。
- [x] ~~**dsh-focus-tabs 对 dsh-focus-session 的部署依赖**~~（2026-09 记录）：**2026-10 失效**——dsh-focus-tabs 已整包删除，钉住/标签数据归 dsh-focus-session 唯一管理面，见 [note](../.agents/notes/implemented/architecture/2026-10-01-drop-desk-and-focus-tabs.md)。
- [ ] **会话体量快捷提示（侧栏会话行悬浮）**（2026-09-13 用户记录，**归属 dsh-focus-session**）：鼠标悬浮会话行时显示该会话体量——自身事件数 + fork 继承前缀、磁盘字节、内存量级——让"这个会话已经很重"在动手之前可见。动机见下一条缺陷（大会话一次分支吃掉默认 2GB 堆的 60%）。待定：取数来源（projcache/查询服务 vs 直接读 session 目录）、是否分列"自身/继承"、阈值分级配色。
- [ ] **缺陷：分支大会话把宿主撑爆（内核 OOM，2026-09-13 实测）**：点「在新对话中分支」会让宿主进程 V8 堆 OOM abort——用户侧表现就是"web 一直在重启断掉"。实测（隔离实例 web5，未触碰 3080）：对「更新」会话（fork 链第 5 层，自身 74,723 事件、链上合计 28.6 万、内核物化 2,687,488 条）一次 fork = **+1264MB 常驻活堆**（`sessionQuery.observeSession` +604MB，`agents.create({seed})` 再 +660MB）、21 秒；第二次再 +656MB → 1,971MB → `FATAL ERROR: Ineffective mark-compacts near heap limit`（默认堆上限 ≈2GB）。对照：2.6MB 小会话一次 fork 仅 +74MB。占用**不回收**且逐次叠加；崩在半路时子会话不落盘（返回的 childId 在磁盘无文件）。根因在官方内核 `dsh-api-session-controller.fork()`：整份事件前缀被物化两次（observe 源 + seed 子）并在活跃 store 里长期持有，无流式/懒加载/体积护栏——**插件层修不了**，需内核补丁或上游。复现配方：把 `~/.dsh/profiles/web` 复制成独立实例（独立端口）→ `--patch` 注入一个 `inject: ['sessionController']` 的探针插件 → 在 apply 里 `await ctx.get('sessionController').fork({ sessionId })`，前后各 `gc()` 一次对比 `heapUsed`。

- [ ] **检测到的新版本进不了池（内核新版本检测的边界，2026-10-01）**：检测已能报出官方最新（如 `0.2.0-rc.2`），但把它变成可部署版本仍要人工——`importRuntimeVersion` 的来源是**本机已装 CLI 目录**（默认 `~/dsh-alpha5-cli`，现为已退役基线），池也不支持从 npm 直接拉。待落地：池导入支持 npm 来源（`npm pack`/指定 registry 拉官方 runtime），并在版本页签把「检测到的最新」接到导入入口。**在此之前不要**把 npm latest 预填成升级目标版本（`.dsh-release.json` 会记录一个本机不存在的版本）。

- [x] ~~dsh-ai-project 远端工作区~~（2026-11-29，见 [note](../.agents/notes/implemented/feature/2026-11-29-dsh-ai-project.md)）：ai-project 已改走 `ctx.fs`，remote-dev composite fs bridge 提供远程路径；插件内不再有挂载检测/拒绝。

- [ ] **console 跨守护实例日志读取**（2026-09 定 v1 边界，见 [console-structured-log](../.agents/notes/implemented/architecture/2026-09-06-console-structured-log.md)）：日志结构化落地后，「日志」查看器实例项仍不可用——console→守护转发 readLog 为同步 v1 fallback（空），且守护 `logs/<id>.log` 是实例 stdout 自由文本。待落地：转发改 async @Remote + 实例 stdout 收集入 JSONL。

- [x] ~~dsh-desk 布局配置消费方~~（**已实现** 2026-08，见 [dsh-desk-layout-consumer](../.agents/notes/archived/architecture/2026-08-23-dsh-desk-layout-consumer.md)）：**2026-10 失效**——dsh-desk 整包删除，布局配置消费方不复存在，见 [note](../.agents/notes/implemented/architecture/2026-10-01-drop-desk-and-focus-tabs.md)。

### 实现状态总表（2026-08 核）

**✅ 已完成**

| 项 | 证据 |
| --- | --- |
| dsh-user 身份模型（current/instanceAccess/isOwner + IdentityResolver 适配层 + 侧边栏用户徽标/登出） | 29 测试 + web2 实测 |
| dsh-gateway 集成（clarknu，HTTPS 3443：admin/user 登录 + 会话 + 登出） | 曾以插件随 web2 启动验证过；2026-09 起从实例移除（网关不随 dsh 实例启动，独立部署 backlog，见 §9） |
| dsh-console（档案/生命周期/inbox/四角色 daemon·instance·console·agent + 3 HTTP 端点 + 内置通信面：发现/心跳/事件总线 at-least-once/鉴权/控制指令） | 232 测试（含原 channel 38 项） |
| console UI（并入 dsh-console client 半区：ConsoleBadge + 控制面板） | sidebar.footer.action，仅管理端 |
| dsh-quick-nav 顶栏导航（**保留但不加载**，不进任何 profile） | 单测保真 |
| dsh-focus-session 侧栏置顶区 + 活跃区 + 会话胶囊标签 + 官方会话行「⋯」菜单里的添加到置顶区/从置顶区移除入口（钉/排序/取消钉 + 最近活跃时间序 + 行菜单前置官方 rename/fork 再接编辑标签与添加到置顶区/从置顶区移除 + 标签弹框 + 会话行菜单里的跨工作区钉入 + 当前会话选中态读官方侧栏 DOM 反推；菜单/弹框照官方 Menu/Modal 契约；任务置顶行在绑定会话运行中时显示项目区同款转圈） | 136 测试 |
| dsh-ai-project `/task` 命令面 + `/task_list`/`/task_show` 直接命令 + `task_list`/`task_show` 模型工具（list/init/new/show/start/accept/reject + start 的 subagent/session/current 派发 + 子 Agent 结果回传 + 五态只读推导 + `ctx.fs` 本地/远程一致 + 8 行输出） | 98 测试（node --test，临时项目 + 假 ctx + 本地 fs 适配器） |
| dsh-show-me 复杂内容呈现层（约定围栏 + 提示词段 + 消息内图片化 + 验收硬规则"无证据=未验证" + legacy 围栏别名） | 32 测试 + dev 实例（web2/3082）自验 |
| 测试环境固定矩阵（web2/3/4/daemon 端口角色）+ dsh-profile.sh 读实例注册表、进程定位/就绪判定（端口占用者反查 + 就绪绑本次 spawn 的 pid） | scripts/ 已实测（registry.test.mjs 7 项 + profile-registry.test.sh 20 项 + dsh-profile.test.mjs 3 项） |
| 内核新版本检测（开发侧脚本闸门 + 管理端 console 只读展示；顺带修升级对话框硬编码目标版本） | scripts/tests/kernel-version.test.mjs 14 项 + packages/dsh-console/tests/kernel-update.spec.ts 17 项；见 [kernel-version-detection](../.agents/notes/implemented/feature/2026-10-01-kernel-version-detection.md) |
| vendoring 统一 npm（submodule 归零） | AGENTS.md policy |

**❌ 未完成（开放项，见上）**

| 项 | 状态 | 差距 |
| --- | --- | --- |

| **typert 接入**（传输分层已定；**第一二期完成** 2026-08——channel/console @Remote + 构建管线 + broker 下沉 channel） | 部分（剩第三期） | 第三期：① 跨实例 @RemoteScope 控制指令（console→instance/daemon）② transport 选择策略（直连 vs broker）③ typert forwardable events ↔ channel 三平面映射 |

| **dsh-memento** | 待接入 | 选定未接入（v1 无消费方；npm 最新 0.5.18，peer 已声明 0.1.7-rc.2 兼容）。dst-agent-teams 已于 2026-09-26 移除（改用官方 agent-team） |
| **升级回滚** | **统一升级引擎 v1 落地**（2026-09-04，见 [unified-upgrade-engine](../.agents/notes/implemented/architecture/2026-09-04-unified-upgrade-engine.md)） | 升级页 UI 接通：console 批次编排（upgradeInstances）→ daemon 事务（快照保留 3 份 → 对齐发行包源 → 滚动重启 → 健康探测 → 失败自动回滚）→ 结果落盘 `.dsh-upgrade-result.json`（事件仅进程内；跨进程 UI 完成态以实例在线状态为准）；v1 以守护本机发行包源为实（多版本 releases/ 与 patch 适配校验、跨进程 task 平面 relay = 二期/backlog）；**发行包源按模板布局解析**（`templatesBase()`，兼容 `templateHome` = 模板目录/含 `profiles/` 的 home 两种布局；整包判据 = package.json + cordis.patch.yml 都在） |
| **多用户隔离实例**（2026-09-04 转正需求，团队共用服务器每人隔离实例） | 方案已出，实现未开始（见 [multi-user-isolated-instances-v1](../.agents/notes/proposed/architecture/2026-09-04-multi-user-isolated-instances-v1.md)） | 会话桥评估结论：v1 走「实例直达链接」捷径（launch token 受控派发，无需门户登录）；待实现 provisionUserInstance（复用 deployInstance）/ 每实例独立 token=个人 Key / 直达链接目录页 |
