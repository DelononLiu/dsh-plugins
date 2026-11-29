# Agent Note: remote-dev session world（composite ctx.fs + 移除 config.device）

Status: implemented

## Problem

remote-dev 的“远程会话”此前只替换了模型侧工具集（`bash`/`read`/`write`/…），host 侧的 `ctx.fs` 仍是本地 provider；对 mount cwd 的读写落在空镜像。宿主侧命令/插件（如 `dsh-ai-project` 的 `/task`）因此无法看到远端项目，只能每个插件各自识别 `.dsh-remote-dev` 并拒绝——层级污染。

同时存在 `config.device` 兜底：无 mount 的会话也能钉到某设备。它让工具按设备默认路径运行、fs 却按 mount 路径路由，形成两套语义。

## Decision

- **世界由工作区决定**：session cwd 在设备 mount 下才是 remote，否则 local；移除 `config.device`（`a35fa80`）。本地目录选 Remote 直接报“cannot use Remote mode”，不做 UI 隐藏（用户已知不可用；client 侧过滤需要碰 `ui-agent-preset`，暂不做）。
- **composite `ctx.fs`**：remote-dev 在全局 `index.js` 里 patch `ctx.fs` 原型；`resolve` 用 caller cwd 判断 mount，remote target 以 `remote-dev:<device>:<path>` 编码；`stat/lstat/readText/readBytes/streamText/listDir/contains/processPath/fileUrl/processPathFromHostPath` 按 target 路由，其余路径委托原 local provider。
- **写路径**：`writeText` 用内核 version/intent 守卫 + 远端临时文件/rename；`editText` 额外用原内容 sha256 做竞态防线；返回内核要求的 `before/after/version/operation`。
- **协议无关**：设备/transport 仍只在 remote-dev 内部；上层不出现 `.dsh-remote-dev`、ssh、wsl。
- **不做**：不改内核/client `ui-agent-preset`（内核升级会丢）；`host_run` 本地通道只保留设计，不实现；`subprocess`/LSP 不 world 化。

## Alternatives

- **agent-scoped `ctx.isolate('fs')`**：DSH preset 是 standing/shared，不是每会话服务容器；实现会与内核模型冲突。
- **每个宿主插件各自识别 mount/remote-dev**：N×M 特例，且会继续把 remote-dev 细节漏进上层。
- **`config.device` 保留**：工具与 fs 两套世界，拒绝。
- **client 侧禁用 Remote 选项**：需 patch `ui-agent-preset` 的 roster；不作为契约，留在后续兼容层讨论。

## Consequences

- 远程会话的 `ctx.fs` 读写/编辑走设备；本地路径行为不变。`dsh-ai-project` 后续只需从 `node:fs` 切到 `ctx.fs`，即可删除 marker 检测与拒绝。
- Phase A（只读）与 Phase B（写）均已合入 main：`f5ca3fa`（只读）、`2303bc9`（写）。remote-dev 167 测试全绿。
- 剩余：ai-project 迁 `ctx.fs`（Phase C）；`host_run`（Phase D）；shell/LSP/subprocess 的 world 化（Phase E，可选）。
- 已知限制：`streamText` 先整读再分块；版本用 `size:mtime`（edit 用 sha256 防线）；远端 `fileUrl` 是 `file://` 远端路径，本地 LSP 不能消费；create 的最终覆盖仍有极小竞态（stat 后、rename 前）。
