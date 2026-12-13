# Agent Note: `host_exec`——远程世界会话里的宿主侧出口

Status: implemented

## Problem

`remote-ssh` preset 把 `bash/read/write/edit/grep/glob` 全部换成远端绑定，这是它的目的：
会话跑在设备上。但**宿主本机从此没有任何工具**。实际场景里经常需要它：

- 会话在 WSL/SSH 设备上干活，却要顺手在 Windows 上开个本地应用、跑本机工具链
  （`pnpm`/`git`/`code`）、看宿主文件系统；
- 宿主侧排查（当前机器的进程、注册表、事件日志）根本不在远端世界里。

在此之前只有 `rd_*` 工具（设备维度），方向正好相反：`rd_*` 是「宿主侧插件操作设备」，
没有「设备侧会话操作宿主」的通道。

## Decision

新增 preset-scope 工具 **`host_exec`**（`src/host-exec.js` + `src/world-tools.js`）：

- `spawn(command, { shell: true, cwd, env, windowsHide: true })`，Windows 走 `cmd /c`、
  POSIX 走 `/bin/sh`，所以 `dir` / `powershell` / `npm.cmd` / 管道重定向都能用；
- `workdir` 必须是**宿主绝对路径**（相对路径直接报错），缺省是宿主 home——因为会话工作区
  只是远端树的空镜像，默认落在那里没有意义；
- `timeoutMs` 缺省沿用 preset 的 `timeoutMs`（120s），超时先 `kill` 再 `SIGKILL`；
- 输出合并上限 **256 KiB**（超出部分继续 drain 但丢弃）并置 `truncated`，返回与其它工具一致的
  envelope（`text` + `exitCode/timedOut/truncated/aborted`），`presentCall` 用 terminal 卡片；
- preset 的 persona 里明说：`host_exec` 是唯一跑在宿主上的工具，远端树对它不可见。

## Alternatives

- **复用内核的 `bash` 工具**：preset 已经用同名把宿主 `bash` 遮蔽，registry 没有「按名字取
  宿主作用域那份」的公开接缝；硬拿会很脆。
- **走 `ctx.bash` / `subprocess` 宿主服务**：能继承内核的沙箱与审批，但那些服务在 preset
  scope 里不保证可见，且这套工具是**有意**越过远端世界的一次性出口；先按最朴素的 spawn 实现，
  把「是否要接审批」留成后续（见下）。
- **不做**：让用户再开一个本地会话做宿主侧的事——上下文断开、且无法在同一个任务里连贯操作。

## Consequences

- 远端会话第一次有了宿主侧能力；模型侧靠 persona + 工具描述区分「远端」与「宿主」两个世界。
- **不经内核审批**：`host_exec` 直接 spawn，不受 `approval` 策略约束，也不受 `workspace-write`
  沙箱约束（沙箱作用于 fs 工具）。这是明确的取舍——它是给操作者自己用的逃生口；如果后续要收紧，
  最自然的做法是接 `ctx.userApproval`（每次调用一次确认），或给它单独的 `hostExec: false` 配置开关。
- 输出会被截断（256 KiB）而不是落盘 spill：宿主侧命令的典型输出很小，溢出时宁可少给也不引
  额外依赖。
- 已在本机验证：`echo host_exec ok && cd` → `C:\Users\long2015`；`powershell -Command $PSVersionTable` → `5`。
- 174 项测试（新增 `test/host-exec.test.mjs` 4 项 + world 注册 1 项）。
