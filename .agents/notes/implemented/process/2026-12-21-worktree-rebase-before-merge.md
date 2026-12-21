# Agent Note: worktree 合并前必须 rebase 到最新 main 并复测

Status: implemented

## Problem

既有 [worktree 单提交约定](2026-12-20-worktree-single-commit.md) 只把 `git rebase -i main` 写成“压成一个提交”的整理手段，没有把**合并前先 rebase 到最新 main** 写成独立硬步骤。实际又出现了在未显式 rebase 的情况下直接 merge 的情况；同时另一个会话正在 main 工作区写同一个 `client.js`，直接 merge 被 git 拒绝，只能停下等待。流程需要写清：rebase 是合并的必经步骤，main 干净是前置条件，合并后还要在 main 复测。

## Decision

在 `AGENTS.md`「开发流程（worktree 分支）」补充：

- worktree 内整理提交后必须显式执行 `git rebase main`（需要压提交可用 `git rebase -i main`）；冲突在 worktree 里解决；即使分支看起来已基于当前 main 顶端也照做。
- rebase 完成在 worktree 内重跑该包全量测试，全绿才可合。
- 回 main 合并前必须 `git status --short` 为空；**有其它会话的未提交改动就停下等/协调，禁止 stash 或覆盖它们**。
- `git merge --no-ff feat/xxx` 后在 main 再跑测试，再同步运行时副本、`git worktree remove .worktree/feat-xxx`、删除分支。
- 同一段 worktree 示例命令同步加入 `git rebase main`。

## Alternatives

- 只在口头上提醒：已经反复遗漏，不构成可查规范；写进 `AGENTS.md`。
- 用 `git pull --rebase`/自动工具：当前 main 为本地分支、无需远程拉取；`git rebase main` 直接明确。
- 发现 main dirty 就直接 stash：会改动其它会话的未提交工作，否决；只能等或协调。

## Consequences

- 每次 merge 前多一步显式 rebase 和一次 worktree 全量测试；分支历史被线性整理（功能分支可接受）。
- 合并后的 main 测试 + 运行时同步成为收口的一部分。
- 本轮 `feat/session-idle-icon` 在同一 base 的 main 干净后补齐了 worktree 测试 + main 测试，但未先执行无意义的 rebase；规则从此不再靠记忆。
