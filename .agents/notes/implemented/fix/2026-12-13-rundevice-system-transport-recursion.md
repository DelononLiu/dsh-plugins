# Agent Note: 系统传输不能再调回 runDevice（WSL 设备的无限递归 = 宿主 OOM）

Status: implemented

## Problem

用户实见（DSH Desktop 0.3.0-rc.1，2026-12-13）：点「工作区 → 添加工作区…」后
「选择工作区目录」一直停在**加载中**，任务管理器里 DeepSeek Harness 进程组内存
**几秒内冲到 4.3GB**，随后宿主进程 abort：

```
FATAL ERROR: Ineffective mark-compacts near heap limit  Allocation failed - JavaScript heap out of memory
dsh desktop host exited with 134
client api: directoryPicker/list failed: Failed to fetch      ← 前端看到的只是宿主已死
```

当天 6 份 crash log，堆全部顶在 ~4.05GB，存活 27s–388s 不等。

现场取证（`$DSH_HOME/remote-dev/picker.log`，0.5.4 起的 trace）：

```
15:39:59 list start path=null → branch host entries=68
15:53:07 list start path=null → branch host entries=68
15:53:53 list start path=null → branch host entries=68
```

每次都在「拿到本地 home 的 68 个条目」之后**立刻断掉**：既没有 `device rows=`，
也没有 `list ok` / `list failed`。也就是说宿主死在这一行：

```js
rows = await withinBudget(deviceRows(store, deps), 2500, () => sparseDeviceRows(...))
```

连 2.5s 的预算定时器都来不及触发，说明不是「慢」，而是**同步/微任务级的失控分配**。

根因在 `src/transport/system.js`：

```js
exec(command, request) {
  return runner.runDevice(device, command, {...})   // ← 回到 runDevice
}
```

`runDevice` 又是「解析传输 → 调 transport.exec」：

```js
const transport = await options.transportFor(device)
if (transport?.exec) return await transport.exec(command, ...)
```

WSL 设备（`protocol !== 'ssh'`）**永远**解析成 system 传输，于是
`runDevice → system.exec → runDevice → …` 无限自我递归，每层分配 promise/闭包，
几秒内把 4GB 堆打爆。SSH 设备走 ssh2（`kind: 'ssh2'`）不受影响——所以
`rd_*` 工具一直是好的（它们只碰 SSH 设备），直到选择器第一次**对所有启用设备各探一次**
`printenv HOME`，撞上 WSL 设备。

## Decision

1. `createSystemTransport().exec()` 直接用 `runner.runArgv(buildDeviceArgv(device, command), …)`
   跑 argv（runner 没有 `runArgv` 时才退回旧行为）；
2. `runDevice` 再加一道防线：解析出的传输 `kind === 'system'` 时**不再调用它的 exec**，
   直接落到 argv 路径。

两条合起来，系统传输永远不可能经由 `runDevice` 回到自己。

## Alternatives

- **只在 `deviceRows` 里跳过 WSL 设备**：症状会消失，但任何后续 WSL 设备调用（终端、
  文件、`rd_bash` 到 WSL 设备）依然会打爆宿主，等于把地雷留在原地。
- **给 `runDevice` 加递归计数/阈值**：能报错但会把正常的一次系统调用也误伤，且仍是坏结构。
- **不解析传输、直接 argv**：等于删掉 ssh2 快路径，放弃 ProxyJump 等能力。

## Consequences

- WSL 设备的**所有** `runDevice` 调用第一次真正可用（此前是无限递归）：设备行探测、
  `rd_*` 工具指向 WSL 设备、终端与文件面板都会走通。
- 两个回归测试（169 项全绿）：`runDevice` 不把 system 传输投回自己；system 传输自己跑 argv。
- 这次事故的错误表现极具误导性（前端 `Failed to fetch`、向导一直转圈、日志只说 OOM），
  排查靠的是 0.5.4 加的 picker trace：**先确认卡在哪一步，再谈内存**。同类问题的默认动作
  应当是「在有疑问的链路两端各打一行 trace」，而不是继续猜。
