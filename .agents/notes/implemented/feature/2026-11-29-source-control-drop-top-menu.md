# Agent Note: 源代码管理面板去掉首行的「更多操作」菜单

Status: implemented

## Problem

首行（工作区目录）右侧原本有一个「⋯」菜单，放了 `全部暂存` / `全部取消暂存` / `放弃所有更改` 三个批量动作。用户要求去掉——首行应该只是一个目录标题，不放操作菜单；这些批量动作在各分区标题行悬停时本来就有（同一 `Section` 组件），信息与能力不丢失。

## Decision

1. **移除首行「⋯」触发器与 `MoreMenu` 组件**：同时删掉 `menu` 状态、点击外部/Esc 关闭菜单的 effect、只服务于菜单的 `hasChanges` / `hasStaged`，以及 `action.more` 文案、`more` 图标和 `.dsc-menu*` 样式。
2. **批量动作保留在分区标题**：CHANGES / STAGED / 冲突分区的标题行悬停仍出现 `+`（全部暂存）、`−`（全部取消暂存）、`↺`（放弃所有更改）；`stageAll` / `unstageAll` / `discardAll` 回调不变。
3. 工作树行图标从分支图标换成 **VS Code 的 worktree codicon**（`@vscode/codicons` 的 `worktree`，MIT；客户端内嵌填充路径，使用 `fill=currentColor` 渲染）。

## Alternatives

- **把菜单挪到 COMMITS 标题行**：那行已有刷新/获取/拉取/推送四个按钮，再加菜单过于拥挤，且与提交历史无关。
- **保留菜单仅去掉触发器**：等于丢功能（批量动作从分区标题仍可达，故可直接删）。
- **为 worktree 画一个近似图标**：UI 以官方为基准，直接使用 codicon 的 `worktree` 路径。

## Consequences

- 首行只剩下工作区目录名（大写），没有按钮；分支 / 领先落后在悬停提示里。
- 批量暂存 / 放弃仍可从分区标题进入，但发现性略降（需要悬停分区标题）。
- 工作树列表的图标与 VS Code 一致（worktree codicon），与分支图标（composer 的分支按钮、更早的分支行）区分开。
- 文档 `README.md` / `docs/DETAIL.md` 同步移除「更多操作」入口描述。
