# Agent Note: worktree 功能分支通常单提交合入 main

Status: implemented

## Problem

worktree 功能分支在开发中常留下 WIP、自检修复、review 修补等碎提交；合并到 main 后，同一功能的提交历史被噪声淹没，回滚也不方便。

## Decision

在 `AGENTS.md` 的「开发流程（worktree 分支）」明确约定：worktree 功能分支**通常整理为 1 个提交再合入 main**——合并前用 `git rebase -i main` 或 `git commit --amend` 收成一个原子提交，再 `git merge --no-ff feat/xxx`。只有在确属多个独立逻辑单元时才保留多个提交。与既有「一个提交 = 一个逻辑单元」「一次合并 = 一个功能」一致。

## Alternatives

- 保留完整 WIP 历史：调试信息可查但不适合长期 main；否决为默认。
- 强制永远只能 1 个提交：跨多个独立逻辑单元的大功能不合理；保留「通常 / 确属多单元时例外」。

## Consequences

- 合入 main 前需要一次历史整理；提交信息要覆盖完整功能，而不是最后一条修补消息。
- `git merge --no-ff` 保留 merge 节点；只压缩功能分支的提交，不改他人或已合入 main 的提交。
