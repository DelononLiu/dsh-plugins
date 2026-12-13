# Agent Note: 0.3 的工作区「添加工作区」靠 directory-flow 洞，禁用 adaptive 行走丢的是 UI

Status: implemented

## Problem

用户实见（DSH Desktop，内核 0.3 线，2026-12-13）：工作区选择器只剩已有工作区列表，
**「添加工作区…」整项消失**，因此远程设备树再也进不去（"之前可以的"）。

现场与成因都在内核 0.3 的目录选择重构里：

- 0.2：profile patch 关掉 adaptive 行（`directory-picker` = `-auto`），remote-dev 用
  `loader.create()` 自己挂 `-browse` 后端 + `ui-directory-picker-browse` 客户端行，设备树由
  `patchDirectoryPicker` 注入 `capability().list`。
- 0.3：`ui-workspace` 把「添加工作区」拆成 **三个 directory-flow 洞**
  （`conversation.hero.workspace.directoryFlow` / `sidebar.workspaces.directoryFlow` /
  `workspace.picker.directoryFlow`），**洞由 `-auto` 的浏览器半边填充**；picker 里的
  「添加工作区…」只在洞被占时渲染（`flowAvailable = useDirectoryFlow(...)`）。
- 0.3 自带的迁移说明写得很明白：`disabled: true` 掉 adaptive 行再插一条具体 backend 行，
  「serves only Host-only `ctx.directoryPicker`, with **no browser surface**」。于是：
  宿主侧 picker 在（remote-dev 的 `capability().list` 补丁照常生效），但浏览器侧没有任何
  occupant → 洞空 → 入口消失。既不是 remote-dev 的补丁坏了，也不是设备配置丢了。

## Decision

**remote-dev 的浏览器半边自己占住三个洞**（内核 ≥0.3 且未装 adaptive 行时）：

- 注册统一 Factory `directory.browser`（`scope: root`，`inject: () => ({ surface: 'directory.browser.web' })`），
  实现就是一个 `renderFactorySlot('directory.browser.web', owner, { fallback: null })` 的转发；
- 往三个洞各注册一个 occupant，把 owner 的 `{open, busy, onPicked, onCancel, onError}` 透传给统一 Factory。

判定条件用内核自己的信号：页面全局 `__DSH_DIRECTORY_PICKER_BACKEND__` **不存在**时才装
（它由 `-auto` 的 Host 面注入；存在就说明 adaptive 行在，注册会与它抢同名 Factory）。
安装整体 try/catch，失败只 warn，不影响插件其它面。

宿主侧组合不变：仍然禁用 adaptive 行（它的 `native` 选择在本地 Windows 桌面解析为系统对话框，
列不出远端树），仍由 remote-dev 挂 `-browse` 后端，`patchDirectoryPicker` 继续注入设备行。

## Alternatives

- **改成启用 adaptive 行**：入口立刻回来，但本地 loopback 桌面采样为 `native` → 系统目录对话框，
  远端设备树永远进不去；要采样成 `browse` 得改 `connection.trustedHosts` / 绑非 loopback / SSH 启动，
  都是安全面或部署形态的代价，不是这个插件的权限。
- **等内核给第三方开「backend → surface」的映射**：`-auto` 目前把选择写死在自家浏览器半边，
  Host-only backend 组合没有 surface；只能自己占洞。
- **只靠右侧栏「打开为工作区」**：能用，但把「添加工作区」这条主路径废掉，不是修复。

## Consequences

- 0.3 上「添加工作区…」恢复，打开的就是 in-app browse 对话框，第一层是设备行（远程 HOME），
  逐级进入后可确认挂载；本地目录也照常可选。
- 依赖两个内核公开契约：洞的 owner props（`DirectoryFlowOwnerProps`）与 `renderFactorySlot`
  标准 prop。内核若改名/改形，症状是入口再次消失（occupant 渲染 null），不会白屏——
  occupant 在 `renderFactorySlot` 缺失时返回 `null`。
- 一旦哪个部署重新启用 adaptive 行，本插件自动让位（全局广告存在即不注册），不会撞名。
- 新增 `client.js` 里的 `installDirectoryFlow()`；纯客户端面，无 Host/协议改动，测试面不变（167 项）。
