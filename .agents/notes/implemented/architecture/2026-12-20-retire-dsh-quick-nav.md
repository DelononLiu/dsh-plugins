# Agent Note: 删除 dsh-quick-nav

Status: implemented

## Problem

`dsh-quick-nav` 是「保留但不加载」的顶栏实例快捷导航：不进任何 profile，实例跳转早已收敛到 console 面板。它带来了代码、类型引用、依赖与文档的持续维护成本，当前没有使用计划，用户决定删除。

## Decision

- 删除 `packages/dsh-quick-nav` 整个包（源码、测试、构建配置）。
- 从 `tsconfig.host.json` 的 project references 与 `pnpm-lock.yaml` 的 importers 中移除它；移除 README / AGENTS 的现行插件清单与文档提及。
- 在 [architecture.md](../../../../docs/architecture.md) 顶部登记删除；文中 quick-nav 相关段落按该文的「历史存档」口径处理，不重写历史决策记录。

## Alternatives

- **继续保留但不加载**：没有使用计划，仍会被类型检查、lockfile 和文档当作现行插件，成本大于价值。
- **归档到别的目录**：仓库已有 git 历史；保留一个不再维护的包只会让「当前有哪些插件」的清单失真。需要时可从历史恢复。

## Consequences

- 仓库当前自研插件为 `dsh-focus-session` / `dsh-show-me` / `dsh-ai-desk`（TS 或纯 JS UI）、`dsh-remote-dev`、`dsh-source-control`、`dsh-ai-project`。
- 实例跳转仍由管理端 console 面板承担；本仓库不再提供顶栏实例导航。
- 没有 profile 引用该包，因此无需迁移运行中的实例。
