# Agent Note: 提交记录行显示远端跟踪分支（`origin/main`）

Status: implemented

## Problem

用户实见（2026-12-20）：COMMITS 第一行就是 `HEAD -> main`，`origin/main` 也指向同一提交，
行内却只有 `main` 一枚徽章——远端分支名从不出现，同一提交上的标签也一并被遮掉。

`readCommits` 的 `%D` 已经返回完整装饰（`HEAD -> main, origin/main, origin/HEAD`），
问题出在客户端 `CommitRow` 的 `commit.refs.map(decorateRef).slice(0, 1)`：只留第一个标记
（原设计“行内只显示一个 tip 标记，避免窄面板挤压标题”）。第一个永远是 `HEAD -> <本地分支>`，
推送后的 `origin/<branch>` 与标签因此永远排不上。

第一次修复只改了 WSL 仓库，重启后仍不生效：Windows 桌面实例的 `desktop` profile 经 junction
装的是 `~/.dsh/plugins-src/dsh-source-control` 这份**副本**，不是 WSL 仓库里的包。改完要同步
这份副本（`client.js`、`src/` 等）再重启，客户端与宿主端才会一起换新。

## Decision

- 提交行展示 git 给出的**全部**装饰，每个一枚徽章：本地分支、远端跟踪分支
  （`origin/<branch>`）与标签（`tag:` 前缀照旧剥掉）。
- 徽章按 VS Code 的 history item refs 实现对齐（`extensions/git/src/historyProvider.ts` /
  `icons.ts` / `scmHistoryViewPane.ts`）：
  - 图标用 VS Code codicon：当前 HEAD 分支 `target`（蓝底白字 `#1a5cff`）、本地分支
    `git-branch`、远端跟踪分支 `cloud`（紫底白字 `#652d90`，取 VS Code 浅色主题
    charts.blue / charts.purple 的实测值）、标签 `tag`；徽章内「图标 + 名字」都显示（VS Code
    默认 filter 模式远端只显示云图标，这里保留名字以便直接看到 `origin/main`）；
  - 顺序同 VS Code：HEAD 分支 → 其它本地分支 → 远端分支 → 标签，同类按名字排序；
  - host 的 `git log` 加 `--decorate=full`，`parseRefDecoration` 按完整 ref 路径把 `%D`
    分成 `{ name, kind }`（短名无法区分 `feat/x` 与 `origin/feat/x`）。
- 远端 HEAD 符号别名（`refs/remotes/**/HEAD`，即 `origin/HEAD`）在 host 侧 `git log` 用
  `--decorate-refs-exclude=refs/remotes/**/HEAD` 过滤：它只是 `origin/main` 的别名，不是独立
  分支，留着只是重复徽章。
- 徽章收进 `.dsc-refs` 簇（`max-width:55%`，可收缩、名字省略），不再让多个徽章各占
  `max-width:40%` 把标题挤没；`data-kind` 标出种类。

回归测试：`packages/dsh-source-control/test/commit-refs.test.mjs` 用真实 `readCommits` 在临时仓库里
造出 `origin/main` + `origin/HEAD`，以及 `origin/release` + tag + 本地分支，喂给真实 `client.js`
（假 ModuleLoader + 最小 hooks 快照）渲染提交行，断言徽章是
`main/head`、`origin/main/remote`、`feature/z/branch`、`origin/release/remote`、`v1.0.0/tag`
（含图标），顺序为本地 → 远端 → 标签；修复前第一行只有 `main`。

## Alternatives

- **只把单个徽章换成远端分支名**：会丢掉“当前检出的本地分支”，也仍看不到同提交上的标签。
- **客户端按后缀过滤 `/HEAD`**：会误伤合法的本地分支名（如 `release/HEAD`）；host 侧按完整
  ref 路径过滤才准确。
- **保留 `origin/HEAD` 别名**：与 `origin/main` 指向同一提交，窄行里白占一枚徽章。
- **照搬 VS Code filter 模式只给远端一个云图标**：看不到 `origin/main` 这个名字，不满足
  “显示远端 origin 的分支名”，所以图标与名字都显示。

## Consequences

- 推送后的提交行显示 `main`（蓝底白字，target 图标）与 `origin/main`（紫底白字，cloud 图标）两枚徽章，
  同提交的标签也会显示；多个远端分支时逐枚显示，放不下时省略并保留 title。
- 数据面只多传 kind：`%D` 本来就带这些 refs，没有新增 git 调用；`readCommits` 的 `refs` 从
  原始 `%D` 字符串改为 `{ name, kind }` 数组，客户端兼容旧 host 的字符串形式。
- 改 `dsh-source-control` 后要同步到 Windows 的 `~/.dsh/plugins-src/dsh-source-control`（桌面
  实例装的是它）再重启；只改 WSL 仓库不会生效。
- [2026-11-29 的 COMMITS note](../feature/2026-11-29-source-control-commits-pane.md) 中“行内只显示一个
  tip 标记”的决定被本条部分取代。
