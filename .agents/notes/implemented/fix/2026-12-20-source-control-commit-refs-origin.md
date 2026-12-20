# Agent Note: 提交记录行显示远端跟踪分支（`origin/main`）

Status: implemented

## Problem

用户实见（2026-12-20）：COMMITS 第一行就是 `HEAD -> main`，`origin/main` 也指向同一提交，
行内却只有 `main` 一枚徽章——远端分支名从不出现，同一提交上的标签也一并被遮掉。

`readCommits` 的 `%D` 已经返回完整装饰（`HEAD -> main, origin/main, origin/HEAD`），
问题出在客户端 `CommitRow` 的 `commit.refs.map(decorateRef).slice(0, 1)`：只留第一个标记
（原设计“行内只显示一个 tip 标记，避免窄面板挤压标题”）。第一个永远是 `HEAD -> <本地分支>`，
推送后的 `origin/<branch>` 与标签因此永远排不上。

## Decision

- 提交行展示 git 给出的**全部**装饰，每个一枚徽章：本地分支、远端跟踪分支
  （`origin/<branch>`）与标签（`tag:` 前缀照旧剥掉）。
- 远端 HEAD 符号别名（`refs/remotes/**/HEAD`，即 `origin/HEAD`）在 host 侧 `git log` 用
  `--decorate-refs-exclude=refs/remotes/**/HEAD` 过滤：它只是 `origin/main` 的别名，不是独立
  分支，留着只是重复徽章。
- 徽章收进 `.dsc-refs` 簇（`max-width:50%`，可收缩、文本省略），不再让多个徽章各占
  `max-width:40%` 把标题挤没；`data-head` 仍只标当前 `HEAD` 的本地分支。

回归测试：`packages/dsh-source-control/test/commit-refs.test.mjs` 用真实 `readCommits` 在临时仓库里
造出 `origin/main` + `origin/HEAD`，以及 `origin/release` + tag，喂给真实 `client.js`（假
ModuleLoader + 最小 hooks 快照）渲染提交行，断言徽章是 `['main', 'origin/main']`、
`['v1.0.0', 'origin/release']`；修复前第一行只有 `['main']`。

## Alternatives

- **只把单个徽章换成远端分支名**：会丢掉“当前检出的本地分支”，也仍看不到同提交上的标签。
- **客户端按后缀过滤 `/HEAD`**：会误伤合法的本地分支名（如 `release/HEAD`）；host 侧按完整
  ref 路径过滤才准确。
- **保留 `origin/HEAD` 别名**：与 `origin/main` 指向同一提交，窄行里白占一枚徽章。

## Consequences

- 推送后的提交行显示 `main` 与 `origin/main` 两枚徽章（蓝色为当前 HEAD 本地分支），同提交的
  标签也会显示；多个远端分支时逐枚显示，放不下时省略。
- 数据面不变：`%D` 本来就带这些 refs，没有新增 git 调用；过滤只作用于 `readCommits` 的 log 参数。
- [2026-11-29 的 COMMITS note](../feature/2026-11-29-source-control-commits-pane.md) 中“行内只显示一个
  tip 标记”的决定被本条部分取代。
