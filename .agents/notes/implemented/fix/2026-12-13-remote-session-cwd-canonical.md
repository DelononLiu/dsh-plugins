# Agent Note: 远端工作区新建会话必须记录 mount 路径（内核 0.3 的 cwd 规范化）

Status: implemented

## Problem

用户实见（DSH Desktop，内核 0.3 线，2026-12-13 15:14）：

```
新建会话失败: session/workspace-attach-failed:
session "session-f424ce96-…" was created but could not attach to workspace "0b753a96-…"
Error: cannot attach session '…' to workspace
'C:\Users\long2015\.dsh-remote-dev\rd-wsl-openeuler\home\long2015\Code\dsh-plugins':
its cwd '/home/long2015/Code/dsh-plugins' does not resolve, so it cannot be validated
```

现场（`C:\Users\long2015\.dsh`）：

- 工作区记录 `0b753a96…` 的 path 是 mount 路径 `C:\Users\long2015\.dsh-remote-dev\rd-wsl-openeuler\home\long2015\Code\dsh-plugins`；
- 失败会话的 header `cwd` 是远端 POSIX 路径 `/home/long2015/Code/dsh-plugins`，日目录也落在 `--home-long2015-Code-dsh-plugins--`；
- 同日 13:55 / 15:14 共 5 个这样的空白会话，全部没能挂进工作区（`workspace.sessionIds` 里没有它们）。

成因在内核 0.3 的会话创建：

```js
async createAgent(sessionId, cwd, composition) {
  await mkdir(cwd, { recursive: true })
  return (await this.ctx.agents.create({
    meta: { cwd: await this.canonical(cwd) },   // ← 新增
    …
  })).agent
}
async canonical(cwd) {
  const fs = this.ctx.get('fs')
  return fs === undefined ? cwd : fs.processPath(await fs.resolve(cwd))
}
```

`processPath` 的契约是「该文件系统执行世界里子进程能打开的规范路径」。remote-dev 的 composite
`ctx.fs` 按契约把 mount target 的 `processPath` 返回**远端 POSIX 路径**（模型/远端工具看到的就是它），
于是 header 记下了本机根本不存在的拼写；`WorkspaceEntity.attachSession` 用宿主 `realpath` 校验 header，
必然 `does not resolve`。`mkdir` 用的是 mount 路径（成功），所以会话真的被创建出来，只是挂不上工作区。

0.2.x 的 `createAgent` 直接记 `cwd`（mount 路径），所以这是内核 0.3 引入的**契约冲突**：同一枚
`processPath` 既被当作「执行世界拼写」，又被当作「工作区身份」。

## Decision

**mount target 的 `processPath` 返回 mount 路径（宿主拼写），不返回远端路径。**

- `SessionHeader.cwd` = `processPath(resolve(workspace.path))` = mount 路径 → 与工作区记录一致，
  `attachSession` / `sessionPaths` 索引 / `namesDirectory` / 客户端 `isMountCwd`（Remote preset 自动选择）
  全部按既有 0.2 行为工作；
- 远端世界不依赖这个拼写：`resolve` 产出的 target 带 `remote-dev:<device>:<path>` 的 `targetKey`，
  所有远端 IO 走 target key；preset 内的 `bash/read/write/edit/grep/glob` 自己把 mount cwd 翻译成远端路径
  （`world-paths.resolveWorldContext`）；
- 「宿主路径 → 远端路径」的唯一出口保持 `processPathFromHostPath`（附件、open-in-app 等反向映射用它）。

代码：`src/fs-bridge.js` 的 `processPath` 补丁改为 `remoteToMount(deviceId, remotePath, options)`；
测试改为断言 mount 拼写（并保留 `fileUrl` / `processPathFromHostPath` 的远端身份断言）。

## Alternatives

- **保留远端拼写，改 `attachSession` / `sessionPaths` / `namesDirectory` 三处做反向映射**：要打三个内核内部面
  （实体原型、注册表索引、会话控制器），版本一升就随内核重写失效；而且 header 里留下的仍是一个宿主打不开的路径，
  终端、工作区文件面板、客户端 `summary.cwd` 比较处处要再翻译一次。
- **让 `resolve(mount)` 返回非 remote target**：远端读写全部退化为空镜像，等于关掉 composite fs。
- **只在内核 `canonical()` 处拦截**：`canonical` 是 `SessionCommandController` 的实例方法，没有公开接缝，
  只能改内核源码（本仓库不维护内核）。
- **把工作区注册成远端 POSIX 路径**：工作区注册表用宿主 `realpath`/`stat` 校验，远端路径在本机不存在，
  注册这一步就过不去。

## Consequences

- 远端会话的 `cwd` 从此统一是 mount 拼写（与 0.2 一致，也与既有 9 个会话一致），会话日目录不再出现
  `--home-…--` 这种宿主打不开的目录名。
- 内核侧凡是用 `processPath` 做**展示**的地方（工作区文件面板的 `absolutePath`、diff 头等）会显示 mount 路径。
  Remote preset 的模型工具不经过它（走 world tools），因此模型看到的仍是远端路径；以后若内核新增
  「执行世界拼写」的独立出口，再在这里接远端路径。
- 已有的 5 个孤儿空白会话（`--home-long2015-Code-dsh-plugins--` 下）不会自愈，需要时手动删；
  它们从未挂进工作区，删除无副作用。
- 后续内核若把 `canonical()` 用到别处（例如工作区身份也走 `processPath`），要去核对
  `processPath` 是否仍被要求「子进程可打开」——这是本条决策唯一的风险面。
