# Agent Note: REPOSITORIES 头部 / CHANGES·COMMITS 英文标题 / 按天分组的时间列

Status: implemented

## Problem

用户给出 VS Code 的 Source Control 视图截图（2026-12-21）要求按它排版：

- 顶部是 **REPOSITORIES** 区（可折叠标题 + 数量，行 = 仓库/工作树名 + 分支）；
- 更改区标题用 **CHANGES**，提交记录标题用 **COMMITS**（英文大写，照截图）；
- COMMITS 行内**不显示 commit id**；
- 时间列按本地日历日分组：**每天第一条显示日期**（`MM-DD HH:mm`），同一天其它条只显示
  时间（`HH:mm`），**天与天之间用横线分隔**。

旧版顶部是「主工作树行只显示大写目录名、无图标无分支」+ 其它工作树缩进；标题是中文
「更改 / 提交记录」；提交行是 `dot + subject + refs + 短哈希 + 相对时间（3 分钟前）`。

## Decision

- **REPOSITORIES 区**：`worktrees.label` 之外新增 `repos.title`（两语言均为 `Repositories`）、
  `repos.toggle`；`visibleWorktrees` 已有数据不变。`.dsc-repositories` 内先是
  `.dsc-repoHead` 按钮（chevron + `.dsc-sectionTitle`（CSS uppercase→`REPOSITORIES`）+
  `.dsc-count` 工作树数，`aria-expanded`），新增 `reposOpen` state（默认展开）控制
  `.dsc-worktrees` 显隐。主工作树行改用 codicon `repo`（新增 path 进 `FILLED_ICONS`），
  链接工作树仍是 `worktree`；行右侧统一放 `gitBranch` 图标 + 分支名（2026-12-21 晚用户要求主工作树行恢复大写并可折叠 worktrees，见 [折叠 note](2026-12-21-source-control-collapsible-sections-worktrees.md)，本条“目录名不再大写”被部分取代）
  （`.dsc-wtBranch`/`.dsc-wtBranchName`，省略号截断）；adopted 相对路径改用
  `.dsc-wtAdopted`，不再挤占分支槽。行点击/高亮/`data-root` 切换逻辑不变。
- **英文区标题**：zh/en 两份字典都改为 `Changes` / `Staged Changes` / `Merge Changes` /
  `Commits`；`dsc-sectionTitle` 已有 `text-transform:uppercase`，显示为
  `CHANGES` / `STAGED CHANGES` / `MERGE CHANGES` / `COMMITS`。其它按钮 tooltip 仍按原
  locale 中文。
- **COMMITS 行时间列**：CommitRow 不再渲染 `.dsc-commitHash`（`shortHash` 仍保留在行
  title 与提交详情页里，详情页本身没改）；新增 `commitDayKey` / `commitClockTime` /
  `commitDateTime`（本地时区，`MM-DD HH:mm` 与 `HH:mm`）。`CommitsSection` 遍历
  `commits.list`（新→旧），按 `commitDayKey` 与上一条比较：不同且在列表中间时插入
  `div.dsc-commitDaySep[role=separator]`；`CommitRow` 收 `firstOfDay`，为 true 用
  `commitDateTime`，否则 `commitClockTime`。`loadCommits` 仅替换 list（保留滚动），
  所以分组在“加载更多”后仍连续（新追加的是更早的提交）。
- **回归测试**：`test/commit-refs.test.mjs` 新增 3 条：假渲染断言无 `.dsc-commitHash`、
  4 个跨日提交的时间文本为 `12-17 11:02 / 09:22 / 12-16 23:15 / 08:05` 且只有 1 条
  `.dsc-commitDaySep`；`.dsc-repositories` 有 `aria-expanded`、计数 `1`、主行
  `.dsc-wtName` 是 `repo` 且有 `.dsc-wtBranchName = main` + svg；两份字典都含英文标题。
  `node --test test/*.test.mjs` 34 项通过。
- 文档：`docs/DETAIL.md`、`README.md` 同步；旧 [worktrees note](2026-11-29-source-control-worktrees.md)
  与 [commits-pane note](2026-11-29-source-control-commits-pane.md) 加交叉链接。

## Alternatives

- **REPOSITORIES 只改标题文字、保留大写裸主行**：与截图的两行结构（图标 + 名称 + 右侧分支）
  不符，也不满足“REPOSITORIES 效果”。
- **时间列继续用相对时间**：截图是绝对 `MM-DD HH:mm` / `HH:mm`，用户明确要按天分组。
- **在天之间插入带日期文字的整行分隔**：用户要的是“横线分割 + 当天第一条行尾带日期”，
  日期仍放在第一条 commit 行的时间列里，横线只做视觉分隔。
- **把哈希移去提交详情页**：用户说的是 COMMITS 列表行；详情页保留 `shortHash` 作为身份。

## Consequences

- 顶部变成可折叠的 REPOSITORIES 区（默认展开，计数 = 工作树数）；主工作树行也显示分支名，
  目录名正常大小写；点击切换查看的行为不变。
- COMMITS 行更窄（空出 commit id 的位置给标题/徽章），时间列按本地日历日分组并带分隔线；
  “加载更多”追加更早的日期组时仍会自动补上分隔与日期。
- 中文界面里的区标题仍是英文大写字样（照截图）；其它操作文案不变。
- 改的是 `dsh-source-control/client.js`：同步到 Windows `~/.dsh/plugins-src/dsh-source-control`
  再刷新/重启桌面实例。
