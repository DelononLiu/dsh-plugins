# 单脑多肢：节点与世界模型（设计构想）

> 状态：构想 / 部分已落地
> 记录时间：2026-10-31
> 适用：`dsh-ssh-bridge`、`dsh-wsl-bridge-fork`，以及后续的 `dsh-nodes` / `dsh-worlds`

---

## 0. 一句话

**一个大脑（本地 DSH），多副手脚（远程执行环境）；思考留在本地，执行伸到任意机器。**
要让这个模型可用，缺的不是更多连接方式，而是**本体感觉**——让模型知道"我现在在哪、刚才用哪只手干了什么"。

---

## 1. 背景：这个设想从哪来

起点是一个很具体的问题：

- 在 Windows 上用 DSH 打开 WSL 工作区，**会话仍"感知"自己是 Windows**（cwd 是 `\\wsl.localhost\...`、有 `pwsh`、`read/write` 是 Windows 实现）。
- 要让 WSL 会话像"原生装在 WSL 里一样"，必须让它的工具世界变成 Linux —— 在 DSH 里这只能通过 **agent preset（组合）** 实现。
- 由此推广出问题：如果世界可以是 WSL，为什么不能是 SSH、adb、telnet、容器？
- 再推广：如果一个会话要同时操作多台机器（编译机 / 运行机 / 设备），怎么在一个会话里完成？

本文记录这条思考链得出的模型、边界与落地路线。

---

## 2. DSH 架构速览（理解世界的前提）

DSH 是 **微内核 + 插件化 + 端口-适配器（Hexagonal）+ 声明式组合**，运行时靠 Cordis 的作用域化依赖注入。

```
Electron 壳
└─ Client 程序：web app + client 插件（slot 机制）
└─ Host 进程（Cordis 容器）
   ├─ Loader：读三层组合 → 动态挂载插件行
   ├─ Session/Agent 运行时：每个会话一个作用域
   ├─ 服务端口（seam）：fs · subprocess · shell · tools · systemPrompt · webServer · terminalController
   ├─ 适配器：local · e2b · wsl · ssh · directory-picker…
   └─ 存储：session log · workspace registry · settings
```

### 2.1 三层声明式组合

| 层 | 文件 | 作用 |
|---|---|---|
| bundle | `@deepseek-ai/dsh-web-app` 的 `cordis.patch.yml` | 出厂默认 |
| profile | `~/.dsh/profiles/<name>/package.json` + `cordis.patch.yml` | 用户级：启用/禁用/覆盖插件行 |
| agent preset | preset 行的 `config.plugins` 列表 | **会话级组合**（含 isolate 作用域） |

三层都是 YAML 行补丁：`- id / name / config / disabled / insert`。

### 2.2 关键事实（本次调研确认）

| 事实 | 依据 |
|---|---|
| `fs` 是服务端口 | `packages/fs/fs/src/index.ts:88` `super(ctx, 'fs')` |
| PTY 内置（node-pty 1.2.0） | `packages/subprocess/subprocess-local/package.json` |
| 工作区路径必须真实目录（`stat` 校验） | `packages/workspace/workspace/src/index.ts:159`、`:580` |
| preset 可在 **isolate 作用域**发布服务（两个会话可各用不同实现） | `packages/preset/agent-presets/src/mount.ts`（"a preset service must sit behind an `isolate` realm…"） |
| subagent **继承父会话 preset**，不能各选世界 | `packages/subagent/subagent/src/child-agent.ts:178` |
| DSH 官方已有"远程执行世界"范例 = E2B | `packages/e2b/README.md`：`e2b`(沙箱) + `fs-e2b`(替换 `ctx.fs`) + `subprocess-e2b`(替换 `ctx.subprocess`) |
| preset 无 hidden/extends 机制 | rc.5 schema 无对应字段；组合是整份清单 |

### 2.3 "世界"的正确定义

```
世界 = fs 实现 + subprocess 实现 (+ 人格)
```

替换这两个 seam，上层 `read/write/bash/grep/glob/终端/jobs` **一行都不用改**（E2B 已验证）。
反例：`wsl-world` 那种"重新注册同名工具"的做法是权宜之计，会让工具集重复、无法复用。

---

## 3. 两种角色：主世界 vs 节点

| | 主世界（World） | 节点（Node） |
|---|---|---|
| 是什么 | 会话所在的执行面 | 会话可以伸手操作的目标 |
| 怎么实现 | 替换 `fs` + `subprocess`（或 preset 换工具） | 加一组 `node_*` 工具 |
| 数量 | **一会话一个** | 任意多个 |
| 模型感知 | "我在这个环境里" | "我调用了一个目标" |
| 典型 | WSL 会话、SSH 会话、E2B 沙箱 | buildA 编译机、runB 运行机、adb 设备 |

### 3.1 为什么单会话跨机只能用节点

- 一个 agent 只能站在一个世界（preset 创建时锁定）
- subagent 继承父 preset，不能各自换世界
- 所以"BuildA 编译 → RunB 运行"这种跨机任务，**只有节点模型能做到**

### 3.2 三种架构对照

| 架构 | 谁在远端 | 跨机 | 原生感 | 代表 |
|---|---|---|---|---|
| ① 世界替换 | `fs`/`subprocess` | ❌ 一会话一世界 | ✅ | E2B、WSL preset |
| ② 节点/工具族 | 被调用的命令 | ✅ | ❌（模型知道在调度） | dsh-remote `rw_*`、本文节点模型 |
| ③ agent 搬家 | 整个 harness | ❌ 一实例一机 | ✅ | Claude Code / Cursor Remote-SSH |

> 判据：单机深工作 → ①/③；多机编排 → ②。

---

## 4. 核心设计：单脑多肢

```
大脑（本地，唯一）                手脚（多个，任意）
├── 模型调用                      ├── WSL 发行版
├── 上下文 / 记忆 / 计划           ├── SSH 机器 A / B / C
├── 会话历史 / 审阅               ├── adb 设备
└── 决策                          └── 容器 / 云沙箱 / telnet 设备
```

### 4.1 本体感觉（这个模型的先天缺陷）

生物不用看就知道手在哪；**agent 没有这个能力**。后果：

- 忘记刚才用哪只手干了什么（"我在 A 编译过"没有强表征）
- 手多时容易伸错目标（路径/名字相似）
- 失败归因难（连接断？路径错？命令失败？）

**对策（三层，从便宜到彻底）：**

1. **结构化返回**：每次工具结果都带身份头
   ```
   [node=buildA · cwd=/work/demo · user=dev · exit=0]
   ```
2. **每步注入状态块**（仿 DSH `time-context` 的 pre-step 注入）
   ```
   ## World state
   current world: 本机 (Windows)
   nodes:
     buildA  ssh  connected 18ms  caps: shell,rw  /work/demo  last: make -j (exit 0)
     runB    ssh  connected 31ms  caps: shell,rw  /opt/demo   last: —
   artifacts:
     buildA:/work/demo/dist/app  ← 刚编译
   ```
3. **统一命名空间**（可选，最贵）：路径自带位置
   ```
   /nodes/buildA/work/demo/src/main.c
   ```
   不做完整 VFS，只作为**参数约定**：`node_*` 工具接受 `/nodes/<id>/...` 形式，由 adapter 解析。

---

## 5. 节点从哪里来

```
发现源（候选）           注册表（白名单）          使用面
~/.ssh/config      →    ~/.dsh-worlds/nodes.json  →  node_list / node_exec
adb devices              （显式启用）                （中期：设置页）
wsl -l -q
```

### 5.1 安全原则

- **发现 ≠ 启用**：自动连接 ssh config 里所有主机 = 安全事故
- 注册表是**白名单**；候选只读展示，必须显式 `node_add`
- 每节点带 `capabilities`，工具按能力裁剪（无 shell 的节点不提供 `node_exec` 的 shell 语义）

### 5.2 注册表

位置：**不要**放 `cordis.patch.yml`（那是组合配置，改了要重启、且混层级）。
放运行时可写的数据文件：

```json
// ~/.dsh-worlds/nodes.json
{
  "nodes": {
    "buildA": {
      "adapter": "ssh",
      "target": "build-a",
      "role": "编译机",
      "caps": ["shell", "rw", "pty"],
      "enabled": true,
      "addedAt": "2026-10-31T..."
    }
  }
}
```

### 5.3 节点 id 规则（契约，慎改）

| 形式 | 用途 |
|---|---|
| `build-a` | ssh config 别名（**首选**，用户自己命名） |
| `user@host:port` | 无别名时的规范形式 |
| `adb:serial` | adb 节点 |
| `wsl:<distro>` | WSL 节点 |

id 会进入模型记忆与工具调用，**一旦定下就是契约**。

### 5.4 跳板（route）

跳板是 **transport 的事，不是 world 的事**：

```yaml
nodes:
  prod-db: { adapter: ssh, target: db.internal, route: [bastion1, bastion2] }
# → ssh -J bastion1,bastion2 -T db.internal
```

任何拓扑节点都可以被选为"世界"；route 可组合，模型完全看不见。

---

## 6. 工具面（最小集）

| 工具 | 签名 | 说明 |
|---|---|---|
| `node_list` | `()` | 节点清单 + 连通状态 + 角色 + 能力 |
| `node_exec` | `(node, command, workdir?)` | 在某节点执行；持久 shell；返回带身份头 |
| `node_copy` | `(from, fromPath, to, toPath)` | 跨节点搬运（ssh 管道 `tar -c \| tar -x`，或本地中转） |
| `node_read/node_write`（可选） | | 等 `node_exec cat` 不够用时再加 |
| `node_discover` | `()` | 只读候选列表，不自动启用 |
| `node_add / node_rm` | | 白名单管理 |

**原则**：节点能力不塞进 `read/write` 这些原生名字（否则又变成"复制工具集"的老路）。

---

## 7. 已落地 / 计划

### 7.1 已落地

| 组件 | 版本 | 能力 |
|---|---|---|
| `dsh-wsl-bridge-fork` | 0.5.0-fork.4 | WSL 世界：preset 自动套用、目录浏览（WSL 发行版根）、侧栏终端进发行版；保留宿主级 `wsl_*` 工具 |
| `dsh-ssh-bridge` | 0.1.0 | SSH 世界：mount point 工作区、`ssh_bash/read/write/edit/path/env/mount`、SSH 组合 |

### 7.2 计划（节点模型）

| 阶段 | 内容 | 成本 |
|---|---|---|
| **1** | `nodes.json` + `node_list`（先手写几条） | 半天 |
| **2** | `node_exec` + `node_copy`（复用 ssh transport） | 1~2 天 |
| **3** | `node_discover`（ssh config / adb / wsl，只读） | 1 天 |
| **4** | `node_add / node_rm`（工具级管理） | 1 天 |
| **5** | 设置页（节点列表/连通/延迟/开关） | 数天，真需要再做 |
| **6** | 世界提升（fs/subprocess seam，按会话 isolate） | 数周，最优解 |

**先做 1、2** —— 先让"用"跑通，别先建设施。

---

## 8. 已知缺陷与对策

| 缺陷 | 说明 | 对策 |
|---|---|---|
| **沙箱绕过** | 节点执行不受 `workspace-write` 约束 | 文档明示；节点侧只读账号；调用前确认 |
| **一致性** | 跨节点无共享状态/无事务；copy 中断=半成品 | 只承诺"显式 copy"，不假装同步；失败给明确状态 |
| **归因难** | 连接断/路径错/命令失败长得像 | 错误分类：`connect-failed`/`auth-failed`/`path-missing`/`remote-exit`，都带 node 名 |
| **认知漂移** | 长任务中忘记"我在哪/产物在哪" | 每步状态块 + 返回头 + `node_list` |
| **工具前缀膨胀** | `wsl_*`/`ssh_*`/`adb_*` 各一套 | 收敛为 `node_*` 单一词汇 |
| **版本脆弱** | 插件依赖 DSH 内部 seam，升级易破 | 固定契约、补测试；关注 DSH 变更 |
| **世界×能力组合爆炸** | 每个世界一份 preset | 世界用 fs/subprocess seam（不占组合维度） |
| **工作区/世界概念重叠** | 工作区必须是真实目录 → 节点伪造挂载点 → 宿主侧功能见空目录 | 接受；文档写清；host 侧功能仍指向本地 |

---

## 9. 明确不做（避免滑进去）

| 不做 | 原因 |
|---|---|
| 完整 VFS（`/nodes/<id>/...` 的 fs provider） | 先期成本高；先用参数约定验证价值 |
| `telnetfs` | telnet 无文件协议，shell 模拟 fs 太脆；真需要先用 `node_exec` |
| 世界指针（`world_enter` 切换） | 模型易搞混"我在哪"，收益不明确 |
| 自动全量连接 ssh config | 安全事故 |
| 多世界同时编辑同一份代码 | 一致性问题无解 |
| 把世界与能力做成矩阵 preset | 组合爆炸；世界应走 seam |

---

## 10. 与 VS Code Remote / Claude Code 的边界

| | VS Code Remote | Claude Code 云端 | 本模型 |
|---|---|---|---|
| 谁在远端 | 人（编辑器/LSP/调试） | agent（整套 harness） | 只有被调用的命令 |
| 跨机 | ❌ | ❌ | ✅ |
| 原生感 | ✅ | ✅ | ❌（模型知道在调度节点） |
| 依赖 | extension host | 远端装 agent | 只要 sshd |

**结论**：不替代 VS Code Remote，是互补 —— 人做精细编辑/调试，agent 做批量/构建/跨机编排。
真替代还需要：远程 LSP、diff/审阅界面、端口转发。

---

## 11. 待决问题

1. **世界提升走哪条路**：`fs`/`subprocess` seam（干净、实验性） vs preset 换工具（已验证、重复）
2. **节点状态存哪**：session projection（可恢复） vs 插件内存（简单、重启丢）
3. **每步状态块的注入频率**：每步 / 每轮 / 仅变更时（token 成本 vs 准确性）
4. **`node_copy` 传输策略**：两端直连管道（快、要求宿主能同时连）vs 本地中转（通用、慢）
5. **WSL 是否并入 `node_*`**：并入统一词汇 vs 保留 `wsl_*` 向后兼容
6. **多节点并发**：串行（简单）vs 并行（快、状态复杂）

---

## 12. 术语表

| 术语 | 含义 |
|---|---|
| **世界（World）** | 会话所在的执行面 = `fs` + `subprocess` 实现 |
| **节点（Node）** | 可通过工具操作的执行目标 |
| **主脑 / 手脚** | 一个本地 agent + N 个执行环境 |
| **本体感觉** | agent 对"我在哪、手在哪"的自我感知（需外部注入） |
| **seam / 端口** | 可替换的服务接口（`ctx.fs`、`ctx.subprocess`） |
| **preset 组合** | 会话级的插件清单，决定该会话的工具世界 |
| **isolate 作用域** | 让同一服务名在不同会话有不同实现的机制 |
| **mount point** | 用本地空目录冒充远程树，以满足工作区必须是真实目录的约束 |
