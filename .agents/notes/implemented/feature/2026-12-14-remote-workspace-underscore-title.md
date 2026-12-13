# Agent Note: 远端工作区在侧栏用前导下划线标记

Status: implemented

## Problem

侧栏把本地工作区与 remote-dev 挂载的工作区画成同一种行：「dsh-plugins」「asc-devkit-9.0.0」
和「默认工作区」并排，只有点开会话才看得出它跑在远端设备上。用户要求工作区名前加一个
`_`，一眼区分「这是远端挂载的目录」。

## Decision

工作区**标题**加 `_` 前缀（不是 DOM 层面拼字符串）：

- 新建 mount 时（`mountWorkspace`）立刻 `setTitle('_' + title)`；
- 启动时补一次历史数据：扫描注册表里 path 落在 mount 树下的工作区，标题不以 `_` 开头就补上；
- 处理过的 id 记在 `<dataFile 目录>/title-prefix.json`，**手动改名不会被下次启动覆盖**。

这样侧栏、工作区选择器、会话标题（都是读同一份 title）一次性统一，不用在每个渲染点各加一遍。

## Alternatives

- **客户端渲染时拼接**：需要拿到「这个工作区是不是 mount」的事实；工作区行没有对应的
  slot/属性，得 patch `dsh-client-ui-workspace` 的 store 或 DOM，脆弱且只影响一处。
- **干脆在 host 侧把路径也改名**：不可能，路径是挂载身份。
- **每个启动都强制加前缀**：会把用户主动去掉的前缀再塞回来，所以才有 id 标记文件。

## Consequences

- 既有远端工作区在升级后第一次启动会被重命名一次（`dsh-plugins` → `_dsh-plugins`）。
- 用户仍可手动重命名；只要该 id 已在标记文件里，就不再被自动改。
- 标记文件丢了只意味着「再补一次」，不会破坏数据。
