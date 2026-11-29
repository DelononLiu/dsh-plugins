# 评审稿：remote-dev 的 session world（默认远程 + 本地通道）

> 后续更名（2026-11-29）：实现把 `claim` 动词改为 `start`，不保留别名；本文保留评审/提案时的原词。

> 状态：**待讨论，未改代码**
> 归档（2026-11-29）：**已实现**——`packages/dsh-remote-dev/src/fs-bridge.js`（merge `b70e1c3`，ai-project 已改走 ctx.fs）；本稿保留为设计记录。
> 结论先行：不建议靠 `ctx.isolate` 给每个 agent 造一套服务（DSH 的 preset 是 standing/shared，不是每会话容器）；更贴合当前内核的做法是给 **`ctx.fs` 装一个 composite bridge**：mount 路径 → 远端设备，其它路径 → 原来的本地 fs。这样所有 `ctx.fs` 消费者（包括 ai-project）自动进入会话的远程世界，协议仍在 remote-dev 的 device/transport 层。
> 本地执行通道 `host_run` 另做（能力已确认，暂不实现）；它和 session world 正交。

## 1. 目标

打开一个远程工作区后：

```
session
├─ tools       → 远端（现有 remote preset 的 bash/read/write/edit/grep/glob）
├─ fs          → 远端（新增 composite fs bridge；mount 路径与 target 路由）
├─ workspaceFiles / terminal → 远端（现有 bridge）
└─ host_run    → 宿主本地（显式工具，另行设计）
```

- 默认世界完整地在远端；本地只是显式逃生门。
- 协议（SSH/WSL/other）只在 remote-dev 的 device/transport 层。
- 上层（ai-project 等）只依赖 `ctx.fs` / 工具，不出现 `.dsh-remote-dev`、`ssh`、`wsl`。
- 本地会话完全不受影响（路径不在 mount 下 → 原 fs 原样委托）。

## 2. 为什么是 composite fs，而不是 agent-scoped 服务

DSH 的 agent preset 不是“每会话一份插件实例”：

> each session composes its model-facing plugin set from one preset `cordis.yml`, mounted ONCE per preset under a standing scope and joined by every agent that names it.

- preset 插件实例是共享的；`agent.ctx` 通过 scope parent 加入，不是一个可以随意 `isolate('fs')` 的独立服务容器。
- `ctx.fs` 是**一个** `FileSystem` 服务实例；工具调用时把 `exec.agent.session.header.cwd` 作为 `cwd` 传给 `fs.resolve`。
- 因此最自然的 seam 是：**在 `resolve` 时用 cwd/path 判断世界，把世界编码进 `FsTarget.targetKey`；后续 target 方法按 targetKey 路由**。这不需要每个 agent 一个 fs 实例。
- 仓库里已有两个先例：
  - `dsh-remote-dev/src/workspace-files.js` 已经用 `patchPrototypeMethod` 按 mount 路径路由 `workspaceFiles`；
  - 官方 `fs-e2b` 已经提供过远端 `FileSystem` 实现（只是它整体替换本地 fs，不做混合）。

所以推荐：`dsh-remote-dev` 在全局 `index.js` 装 **fs bridge**，对 `ctx.fs` 的服务原型方法做 mount 路径路由；其余委托原实现。

## 3. Composite fs bridge 设计

### 3.1 Target 编码

```ts
type TargetKey =
  | string                      // 原 local provider 的 targetKey（绝对路径）
  | `remote-dev:${deviceId}:${remotePosixPath}`
```

- `resolve(path, { cwd, signal })`：
  1. 把 `path` 解析成宿主视角的绝对路径（相对 `cwd`）；
  2. 若落在某个 mount root 下 → 解出 `deviceId` + `remotePath`，返回 `{ targetKey: remote-dev:..., displayPath: <宿主 mount 路径> }`；
  3. 若 `path` 是 POSIX 绝对路径且 `cwd` 在 mount 下 → 视为该设备的远端路径；
  4. 否则调用原 `resolve`（本地）。
- `displayPath` 保留宿主 mount 路径（UI 与 session cwd 一致）；`processPath(target)` 对 remote 返回远端 POSIX 路径。
- `contains(parent, child)`：
  - 两个 remote 且同 device → `posix.relative` 判断；
  - 两个 local → 原实现；
  - 混合 → false。

### 3.2 方法路由

| 方法 | remote 行为 | local 行为 |
| --- | --- | --- |
| `stat` | 远端 stat（size/mtime → version） | 原实现 |
| `lstat` | 远端 no-follow stat（识别 symlink） | 原实现 |
| `readText` | `buildReadScript` + base64 解码 + UTF-8/binary 校验 | 原实现 |
| `streamText` | v0 先整读后分块；后续改远端 chunk | 原实现 |
| `readBytes` | 远端 base64 解码，受 `maxBytes` | 原实现 |
| `listDir` | `buildListScript` → 子 target 编码 | 原实现 |
| `writeText` | 远端 stat 复核 version + 临时文件 + rename（`fsops.writeText`） | 原实现 |
| `editText` | 远端读 + 匹配 + 写回（version guard） | 原实现 |
| `fileUrl` | `file://` + 远端路径编码（LSP 用；远端 LSP 才能消费） | 原实现 |
| `processPath` | 远端 POSIX 路径 | 原实现 |
| `processPathFromHostPath` | mount 路径 → 远端 POSIX；否则原实现 | 原实现 |
| `sandboxMode` | 保持原 getter；remote 写入由 remote-dev 自己做 container/allowRoots 约束 | 原实现 |

**Version**：远程 `stat` 用 `size:mtime`；`writeText` 的 `replaceIfVersion` 先远端 stat 对比。真正需要内容级 fresh 的调用（ai-project 的 mtime 复核）可以用 `readText` + sha256，或后续给远端 stat 增加 sha256。v0 先 size:mtime，够用。

### 3.3 安装方式

- `index.js`（全局 remote-dev 插件）注入 `fs`（可选，缺失则跳过 bridge），在 `apply` 里：
  ```js
  const restores = installFsBridge(logger, ctx.fs, { store, runner, config })
  ctx.effect(() => () => restores.forEach(fn => fn()), 'remote-dev: fs bridge')
  ```
- 复用 `patchPrototypeMethod`，和 `workspaceFiles` / `terminal` 同一模式；卸载可还原。
- 只包装 mount 路径；没有 mount 的会话行为逐字节不变。
- 远端能力复用现有 `fsops` / `scripts`（read/list/stat/write/edit），不新增协议。
- 协议仍是 device.transport；加其他设备只加 transport。

### 3.4 与 tools / workspaceFiles 的关系

- tools：remote preset 已经替换成本地实现的远端工具；fs bridge 不改它们。
- workspaceFiles/terminal：现有 bridge 继续；以后可以改为直接消费 composite fs，减少重复脚本。
- host_run：显式本地工具，用 `child_process`，不经过 composite fs；它拿宿主路径，不拿 mount 路径。

## 3.5 世界选择：模式是结果，不是自由开关

**已定语义（2026-11-29）**：

- 用户**只选工作区**，不单独选“模式”。选远程工作区 → 自动进入 Remote 模式；用户感知就是“打开远程目录，它就是远程世界”。
- **世界（world）是工作区的属性**，在打开目录时确定：
  - 打开远程目录 → `{ kind: 'remote', deviceId, remotePath }`；session cwd 是 mount 路径；
  - 打开本地目录 → `{ kind: 'local' }`；cwd 是本地路径。
- **模式 / preset 是世界的投影，不是独立开关**：
  - 远程工作区 → 自动且只使用 Remote preset；
  - 本地工作区 → 不提供 Remote preset 选项（禁用，不是选中后运行时报错）；
  - 远程工作区切到 local-only preset 同样应禁用/拒绝，避免“工具本地、fs 远端”两套语义。
- **`config.device` 兜底移除**：远程世界只能来自 mount 工作区；不再支持“无 mount 的会话钉到某设备”。
- 不需要在 session header 新增 `world` 字段：world 由 `cwd + devices config` 推导；`agentPreset` 已记录模式。推导函数只有一个（`resolveWorld(session)`），preset 注册、fs bridge、workspaceFiles 都消费它，三处不会各自判断。
- UI 入口是“打开远程工作区/添加远程工作区”（已有），不是会话内模式下拉；会话创建后 preset 由 world 决定并锁定兼容集合。
- **落地状态**：`config.device` 移除已在分支 `feat/world-binding`（`87a3adb`）实现，remote-dev 153 测试全绿，未合入 main；客户端“本地目录禁用 Remote 选项”仍需 client 侧过滤（见 §3.5.2）。

### 3.5.1 `resolveWorld` 草案（已按上述语义）

### 3.5.2 客户端禁用 Remote 选项（待做）

- 后端能保证“本地 cwd 调用 Remote 工具直接报错”，但 preset 选择器是 client 侧（`ui-agent-preset`）的 roster。要在 UI 上真正禁用，需要：
  1. remote-dev client 半区按当前 workspace 是否是 mount 过滤/禁用 `remote-ssh` 选项；或
  2. 给 preset 增加 `requiresWorld` 元数据，由 `ui-agent-preset` 统一过滤（更干净，但要改内核/client 包）。
- 在 1/2 完成前，后端报错是安全网，不是最终 UX。

```js
resolveWorld(session):
  cwd = session.header.cwd
  deviceId = deviceIdOfMount(cwd)
  if (deviceId) return { kind: 'remote', deviceId, remotePath: mountToRemote(cwd) }
  return { kind: 'local' }   // 不再用 config.device 兜底
```

- Remote preset 的 `apply` 在 mount 时校验 `resolveWorld(session)` 为 remote，否则不注册工具并报一条明确诊断。
- fs bridge 的 `resolve` 用同一个函数判断；两边不可能分叉。
- 打开本地目录时，UI 不提供 Remote 选项；如果通过配置强行注入，启动诊断直接报错。
- 打开远程工作区时，preset 自动选 Remote；会话内的 preset 切换器只列出兼容该 world 的 preset（或对不兼容项禁用）。

## 4. ai-project 的迁移（fs bridge 之后）

1. `index.js` / `verbs` 注入 `fs`，`Project` 层从 `node:fs` 改为 `ctx.fs`：
   - `resolveRoot`：`ctx.fs.resolve(root/cwd)` + `stat` 确认目录；
   - `scanTasks`：`ctx.fs.listDir` + `readText`；
   - 写：`ctx.fs.writeText(target, text, { kind: 'replaceIfVersion', version })`；
   - 路径 containment：`ctx.fs.contains`；
   - 不再有 `realpath`、临时文件、`assertLocalRoot`、`.dsh-remote-dev` 检测。
2. 本地会话：fs bridge 不命中，原 local fs 行为不变；ai-project 等价。
3. 远程会话：mount 路径命中 bridge，`/task` 直接读写远端 `tasks/*.md`，不再拒绝。
4. `host_run` 仍可独立做；ai-project 不需要它。

## 5. 安全与边界

- fs bridge 不新增宿主能力：宿主本来就能通过 `ctx.fs` 读写本地；bridge 只是把 mount 路径的读写改到远端设备（remote-dev 已有的连接与凭据）。
- remote 写入的 containment 由 remote-dev 负责（设备 workspace root / allowRoots / POSIX 路径校验）；不依赖宿主 sandbox。
- `sandboxMode` 仍报告宿主 fs 的模式；如果宿主 fs 是 read-only，remote 写入不会被它拦——需要在 remote 侧做同样的策略，或让 bridge 报告“混合世界”的能力事实（v1 细化）。
- `fileUrl`/`processPath` 对 remote 返回远端路径；本地 LSP 不能消费远端文件，这是预期限制，不假装可用。
- 不改变默认工具集；不自动把本地命令当远端，反之亦然。

## 6. 分阶段

**Phase A：只读 fs bridge**
- `resolve` / `stat` / `lstat` / `readText` / `readBytes` / `listDir` / `contains` / `processPath` / `fileUrl` 的 remote 路由 + local 委托。
- 验收：远程会话里 `/task` 的 `show`、`next`、概览能读远端 `tasks/`；本地会话回归不变。

**Phase B：写 fs bridge**
- `writeText` / `editText` + version guard + 原子替换。
- 验收：`/task new/claim/accept/reject` 在远程会话全通；mtime/陈旧写行为保持。

**Phase C：清理 ai-project**
- 删除 `node:fs`、marker 检测、拒绝；`inject: ['fs']`。
- 验收：远程会话 `/task` 与本地一致；无 `.dsh-remote-dev` 字符串。

**Phase D：host_run**
- 独立工具，按 host-run 提案实现；不依赖 fs bridge。

**Phase E（可选）**：shell/LSP/attachments 的 world 化；workspaceFiles 改为消费 composite fs。

## 7. 测试

- **bridge 单元**（fake local fs + fake remote runner）：
  - mount path 解析到 device/remote path；非 mount 委托；
  - targetKey 路由；`contains` 同设备/跨设备/本地；
  - stat/read/list 的 remote 结果映射；
  - write version 不匹配 → stale；成功写 → 新 version；
  - abort/timeout/二进制/大文件错误映射。
- **bridge 集成**（真实设备/临时 WSL）：读、列、写、edit、原子替换、symlink no-follow。
- **ai-project 回归**：现有 55 测试替换 fs 适配后全绿；新增远程 root 用例（用 fake remote fs，不依赖真设备）。
- **remote-dev 现有 153 测试**全绿；本地会话 fs 行为逐字节不变（对照测试）。
- 桌面真机：远程会话 `/task` 全流程、`workspaceFiles`、终端、远端 `bash` 不受影响。

## 8. 请拍板

1. **实现路径**：同意 composite fs bridge（推荐），还是坚持 agent-scoped `ctx.isolate` 方案？
2. **Phase A/B 范围**：先做只读 + ai-project 的 `show/next` 验证，还是一次做到写？
3. **version**：v0 用 `size:mtime` 够吗，还是远端 stat 直接算 sha256（更贵但更准）？
4. **sandbox**：remote 写入是否需要独立策略（只允许设备 workspace root / 配置 allowRoots）？
5. **host_run**：确认本次不实现，只保留设计；等 fs bridge 落地后再做？
6. **世界选择**：已定（用户只选工作区、自动 Remote、本地目录禁用 Remote、移除 `config.device`）；剩余确认：会话内 preset 切换器是否也按 world 锁兼容集合？
7. **下一步**：批准后我先在 worktree 做 Phase A 的 bridge + fake 测试，交 diff；还是先补一份更细的 `FileSystem` 方法级设计？
