# Agent Note: 挂载根下的非设备段不能被当成设备 id（`.git` 探测炸掉整轮）

Status: implemented

## Problem

用户实见（Remote 模式的会话 `asc-devkit-9.0.0`，2026-12-14）：只说了一句「你好啊」，
整轮直接 `处理失败 invalid device id for a mount: .git`。

调用链：

1. kernel 的指令/仓库探测会从会话 cwd **逐级向上**找 `AGENTS.md` / `.git`；
2. 会话 cwd 是 mount 路径（`…/.dsh-remote-dev/rd-…/home/…`），一路向上必然走到
   **mount 树根** `…/.dsh-remote-dev`，于是它探测 `…/.dsh-remote-dev/.git`；
3. `deviceIdOfMount()` 只取「根后的第一段」并**不做形状校验**，把 `.git` 当成了设备 id；
4. 下游 `mountToRemote()` → `deviceMountRoot('.git')` 命中 `DEVICE_DIR` 校验 → 抛
   `invalid device id for a mount: .git`，把整轮打断。

凡是项目里没有 `.git`（或探测走到树根）的远程工作区都会中招；这不是「用户操作问题」，
而是把「mount 树根下的任意目录」误读成「设备目录」。

## Decision

- `deviceIdOfMount()` 用 `DEVICE_DIR` 校验第一段：不符合设备 id 形状的一律返回 `undefined`
  （含义：不在 mount 世界里，按本地路径处理）；
- `mountToRemote()` 对非法 id 返回 `undefined` 而不是抛错（它的契约本来就允许 undefined，
  `remoteForPath` 的第一个分支也据此退回本地）。

Windows 上这条探测路径随后落回本地 fs（`C:\…\.dsh-remote-dev\.git` 不存在 → 正常「没有这个文件」），
不会再把整轮打断。

## Alternatives

- **在 kernel 侧跳过 mount 树根**：探测逻辑不认 remote-dev，改内核不现实，且别的插件也会向上走。
- **只在校验处 catch 掉**：错误会在 `mountToRemote` → `remoteForPath` 的调用点被静默吞成
  undefined，但 `deviceIdOfMount` 仍会返回非法 id 给别的调用方（picker/workspace-files/terminal
  都直接用它），地雷留着。
- **把 `.dsh-remote-dev` 建成 git 仓库/放 marker 阻止向上探测**：脏且不可控。

## Consequences

- mount 树根与树根下的非设备目录（`.git`、`AGENTS.md`、用户手放的杂物）都按本地路径处理：
  树根仍是真实目录，浏览/探测不会报错。
- 174→175 项测试（新增 mount 级回归：`deviceIdOfMount(…/.git)` 与 `mountToRemote('.git', …)`
  都返回 undefined，而 `…/rd-box/…` 仍解析成 `rd-box`）。
- fs-bridge 层**没有**加对应断言：POSIX 宿主上「绝对路径」本来就可能是远端路径，这条语义
  只在 win32 上区分得开，写成跨平台测试会假失败。
