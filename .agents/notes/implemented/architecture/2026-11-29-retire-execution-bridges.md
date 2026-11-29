# Agent Note: 退役 WSL / SSH 执行面桥（卸载桌面 profile 中的残留）

Status: implemented

## Problem

`dsh-wsl-bridge` / `dsh-ssh-bridge` 的源码已于 2026-10-31 从仓库删除（`3486390`），远程执行面改由 `dsh-remote-dev` 接管。但桌面 profile（`~/.dsh/profiles/desktop`）仍以 `file:` 依赖装着两份本地副本，Plugins 页继续列出「WSL 桥 / SSH 桥」（均为关闭状态），`~/.dsh/plugins-src/` 下也保留着源码与旧备份。文档（AGENTS.md 适配层、architecture.md §5）仍把两桥写成“已导入、未启用”，与仓库现状不符。

两桥都不在 `dsh.profile.bundles` 里，`cordis.patch.yml` 也没有它们的行，因此只是“已安装但未激活”的残留，不影响运行中的组合。

## Decision

- 用桌面端自带的 pnpm 11.28.5 在真实 profile 上执行 `pnpm remove dsh-ssh-bridge dsh-wsl-bridge`，避免手改 `package.json` / lockfile / `.modules.yaml` 三者不一致。
- 删除 `~/.dsh/plugins-src/{dsh-ssh-bridge,dsh-wsl-bridge}` 两份源码副本，以及 profile 里三份 `dsh-wsl-bridge.bak-*` 旧备份。
- 卸载前的 `package.json` / `pnpm-lock.yaml` / `node_modules/.modules.yaml` 备份到 `~/.dsh/backup-20261129-remove-bridges/`。
- 同步 AGENTS.md 适配层与 architecture.md §5：两桥标为已删除，`dsh-remote-dev` 的“剩余：删除旧桥”去掉。
- 不重启桌面端（会断开当前 GUI 会话），Plugins 页重新打开即按 profile 清单重新读取；若仍有缓存，由用户择机重启应用。

## Alternatives

- **只在 Plugins UI 点删除**：最正规，但当前 agent 没有桌面 GUI 操作面，只能由用户点击。
- **手改 profile 的 `package.json` + lockfile**：可行但容易漏掉 `node_modules/.modules.yaml` 的 `injectedDeps` / `hoistedLocations`，下一次 pnpm 操作会报状态不一致。
- **保持禁用不删**：Plugins 页长期留两条无主条目，源码副本继续漂移，文档继续与现状不符。

## Consequences

- 桌面 profile 的依赖只剩 `dsh-remote-dev` 与 `dsh-source-control`（均为 link），Plugins 页不再出现两桥。
- 既有由旧桥注册过的工作区/会话记录不受影响；`dsh-remote-dev` 仍保留 legacy 挂载路径识别（`~/.dsh-ssh/…`、`\\wsl.localhost\…`）。
- 两桥源码不再有桌面副本；若需要回看，历史在 git `3486390^`，卸载前的 profile 清单在 `~/.dsh/backup-20261129-remove-bridges/`。
- 这是环境操作，不产生可复现的仓库测试；仓库侧只改了文档与本 note。
