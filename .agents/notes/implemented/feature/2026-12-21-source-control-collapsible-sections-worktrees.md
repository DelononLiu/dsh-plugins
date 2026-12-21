# Agent Note: CHANGES 各节可折叠；REPOSITORIES 主工作树行大写并可折叠 N 个 worktree

Status: implemented

## Problem

用户实见（2026-12-21）：

- **CHANGES 也要支持折叠**（当前 Merge Changes / Changes / Staged Changes 三个 Section 标题是
  死文字，不能收起）；
- REPOSITORIES 里 `dsh-plugins` 是主工作树（main），要求**目录名大写**、并且**可折叠**——
  「因为一个主分支下面会有 N 多 worktree」，链接工作树应挂在它下面，折叠时收起来（照前面
  VS Code 截图里 `dsh-plugins` 可展开、其下 `my-memory-0.3.0` 的层级）。

## Decision

- **CHANGES 折叠**：新增 `collapsedSections: Record<'conflicts'|'changes'|'staged', boolean>`
  状态（默认 `{}` = 全展开）。`Section` 头部改为：
  `button.dsc-sectionToggle[aria-expanded]`（chevron + `.dsc-sectionTitle` + `.dsc-count`）+
  flex + 批量动作按钮；`collapsed === true` 时不渲染该节 `FileRow` 列表（标题、计数、批量
  动作仍在，便于折叠态直接操作）。点 toggle 翻转对应 kind；chevron 旋转同
  `.dsc-chevron` 过渡。三个 Section 调用点各传 `collapsed` / `onToggle`。
- **REPOSITORIES 主行大写 + 折叠**：
  - 新 `worktreesOpen` state（默认 true）。`renderWorktreeRow` 的主行（`entry.primary`）
    目录名 `folder.toUpperCase()`；行首渲染 `.dsc-wtToggle` 按钮（`aria-expanded`、
    `worktrees.toggle` label/ title），仅当 `visibleWorktrees.length > 1` 时出现；点击
    `stopPropagation` 只折叠/展开；单个工作树渲染 `.dsc-wtToggleSpacer` 保持对齐。
  - 主行由 `<button>` 改成 `<div role="button" tabIndex=0>`（嵌套 `<button>` 不合法），
    Enter/Space 仍 `openWorktree`；`disabled` 改成 `aria-disabled` + 原 `data-prunable`
    样式；行其它区域点击 = 切换查看该工作树（原行为）。
  - 链接 worktree 行只在 `worktreesOpen` 时渲染（`visibleWorktrees.filter(entry.primary ||
    worktreesOpen)`）；REPOSITORIES 全局折叠（`reposOpen`）与 count 不变（count = 总数，
    折叠 root 时仍是 2）。行内分支右对齐、`repo`/`worktree` 图标保持。
  - 新 locale key `worktrees.toggle`（zh/en），CSS `.dsc-wtToggle` / `.dsc-wtToggleSpacer` /
    `.dsc-sectionToggle`。
- **测试**：`test/commit-refs.test.mjs` 的 `renderPanelTree` 加第四参 `statusPatch`
  （Object.assign 到 status，便于造 changes/多 worktrees）并新增两条：
  - `CHANGES sections fold...`：`dsc-sectionToggle` 有 `aria-expanded=true` + 1 个 `dsc-row`；
    种子 `collapsedSections={changes:true}`（extra index 19）→ aria-expanded false、0 行、
    仍有 `onClick`；
  - `REPOSITORIES: upper-case primary root folds...`：2 worktrees 时 `dsc-wtName = ['REPO',
    'repo-wt']`、`dsc-wtToggle` aria-expanded true；`worktreesOpen=false`（extra index 20）
    → 只剩 `['REPO']`、`.dsc-wtRow` 1 条、toggle aria-expanded false、REPOSITORIES 计数仍
    `2`。`node --test test/*.test.mjs` 46 项通过。
- 文档 `DETAIL.md` / `README.md` 同步；旧 layout note 交叉链接（“目录名不再大写”被本条取代）。

## Alternatives

- **只给整个 CHANGES 区一个折叠**：三个分区（尤其 staged）有各自标题与批量操作，按节折叠
  更贴近 VS Code；整区折叠不在本次要求内。
- **点主行本身折叠**：主行点击还要「切到主工作树」（当前工作树或从其它 worktree 返回），
  冲突；用行首独立 chevron 按钮分开两个动作。
- **把 worktrees 放进原 button 内**：`<button>` 嵌套非法；改 `div[role=button]` + 子
  `button.dsc-wtToggle` 并保留键盘处理。
- **折叠时连标题/动作一起隐藏**：用户只是要收起文件列表，计数与批量动作保留更稳。

## Consequences

- 三个 CHANGES 节标题可点击折叠（有 chevron、aria-expanded），折叠后文件行隐藏。
- REPOSITORIES 主工作树行显示大写目录名（如 `DSH-PLUGINS`）；有链接工作树时行首 chevron
  可把下面 N 个 worktree 全收起；根行点击仍切换查看主工作树。
- 改的是 `dsh-source-control/client.js`（纯 client）：同步到 Windows `plugins-src` 后
  刷新页面即可。
