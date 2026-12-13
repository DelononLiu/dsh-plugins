# Agent Note: 设备行不能卡住「选择工作区目录」的首次列表

Status: implemented

## Problem

0.3 上补回 directory-flow 洞之后，in-app「选择工作区目录」对话框能打开，但一直停在
**加载中…**。该对话框的第一次 `list(undefined)` 走的是 remote-dev 在
`patchDirectoryPicker` 里包过的 `capability().list`：

```js
const listing = await capability.list(path, signal)      // 本地 home，快
const rows = await deviceRows(store, deps)               // ← 每台设备一次 printenv HOME
return { ...listing, entries: [...rows, ...listing.entries] }
```

`deviceRows` 对每台**启用**的设备串行跑一次远端命令拿 HOME，超时是 `listTimeoutMs`
（默认 15s）。两台设备 = 最多 30s 的空白加载；只要有一台设备半开连接 / `wsl.exe` 挂住 /
SSH 握手不完成，`runDevice` 就可能比超时更久地不返回，对话框就一直转。设备不可达是本插件的
常态（笔记本换了网络、目标机休眠），所以列表被远端拖住属于设计缺陷，不是环境问题。

## Decision

**home 列表的设备行不再等远端探测**（`src/picker.js`）：

- `withinBudget(deviceRows(...), 2500ms, sparseDeviceRows)`：2.5s 内拿到探测结果就用；
  超时或抛错就退回 `sparseDeviceRows`——按设备 `defaultPath`（空则 `/`）直接镜像目录，
  不发远端命令。行照样能点进去（点进设备的行为本来就是按目录实时列），只是少了「默认进 HOME」这层体贴；
- 整个行合并包 try/catch，任何异常都返回基础 listing，绝不因为设备行把对话框卡死；
- 探测结果仍按设备缓存（`deviceHomeCache`），命中缓存时没有额外往返。

## Alternatives

- **把 `listTimeoutMs` 调小**：只是把 30s 变成 6s，SSH 半开时仍是长时间空白，且影响真正的目录列举。
- **并发探测并 allSettled**：并发把最坏情况压到一次超时（15s），仍大于用户能接受的空白；而且
  设备多时并发起多条 SSH 连接。
- **首次不显示设备行、后台补**：要改 `capability` 契约（list 一次性返回），等于让 Client 再做一次请求。

## Consequences

- 打不开对话框的第一屏在 2.5s 内一定出结果（设备行 + 本地 home）；设备慢只会让「默认进 HOME」
  退化成「进 defaultPath」。
- 每次打开对话框最多多等 2.5s（仅当有设备探测未命中缓存）。若某台设备长期离线，这一页每次都会
  花满预算——后续可把「最近失败」记进设备档案做熔断，本 note 不做。
- 与 [directory-flow 洞](2026-12-13-workspace-directory-flow-holes.md) 是同一条用户路径的前后两段。
