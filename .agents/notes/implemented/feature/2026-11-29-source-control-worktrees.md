# Agent Note: 源代码管理面板显示 Git 工作树（WORKTREES）

Status: implemented

## Problem

面板只认识「当前工作区」这一个工作树，仓库里用 `git worktree add` 建立的其他工作树完全不可见。用户要求按 VS Code 的展示方式补上：

- 只有主工作树、没有链接工作树时，维持现有简单版式（分支行就够）；
- 有链接工作树时效果要不同：所有工作树**缩进显示在 main 分支（主工作树）之下**。

VS Code 的参照实现：1.103 起在 **Source Control Repositories** 视图里自动检测 `.git/worktrees` 下的链接工作树，与主仓库、子模块一起按层级展示（[VS Code 文档：Git branches and worktrees](https://code.visualstudio.com/docs/sourcecontrol/branches-worktrees.md)）。

## Decision

1. **Host 把工作树列表并入 `/status`**：多跑一条 `git worktree list --porcelain`，解析为
   `worktrees: [{ path, head, branch, bare, detached, locked, prunable, primary, current }]`。
   - `primary` = porcelain 的第一条（主工作树）；`current` = 与本仓库 `rev-parse --show-toplevel` 相同的路径（比较 git 的原始拼写，再做显示转换）；
   - 路径按仓库形态转换：WSL 回退策略用 `fromWslPath` 转回宿主拼写；remote-dev 挂载保留设备侧 POSIX 路径（与 `git` 实际看到的一致）；
   - `git worktree list` 失败（老 git / 异常）只让 `worktrees` 为空，不影响 `/status` 的其余字段。
2. **客户端在分支行下方渲染工作树树形块**（`.dsc-worktrees` + `.dsc-wtRow`，21px 行、左侧树线 + 横线、悬停高亮）：
   - 面板所在工作树由**分支行本身**代表，不再重复列出一行；
   - 会话在**主工作树**里：其余工作树缩进挂在分支行下（分支名 / `HEAD <短哈希>` + 目录名，`prunable` 置灰）；
   - 会话在**链接工作树**里：主工作树降级为根行（`data-root`，不缩进），当前工作树带「当前」徽标缩进其下，层级仍是「main → 工作树」而不是把 main 塞到 feature 分支下面；
   - 工作树数量 < 2（没有链接工作树）时整块不渲染 —— 版式与之前完全一致；
   - 只读展示：不带创建 / 删除 / 打开动作（VS Code 的 Repositories 右键菜单本版不做）。
3. 文案只加 `worktrees.label`（工作树）与 `worktrees.current`（当前）两个键，行内 `title` 给出完整路径。

## Alternatives

- **照搬 Source Control Repositories 视图**：那是独立的仓库/工作树列表（每项各自一套改动与提交），本面板是单仓库面板，另起一套视图超出「显示工作树」的需求。
- **把工作树放进分支下拉菜单**：菜单是「切换分支」的一次性选择，工作树是常驻结构；放菜单里既不好发现也不符合「缩进在 main 之下」。
- **把当前工作树也列进树里**：会与分支行重复显示同一个分支（用户刚反馈过「源代码管理」标题重复的问题），故当前行由分支行承担。
- **直接读 `.git/worktrees` 目录**：拿不到 branch / HEAD / prunable 的权威信息，也绕开了 remote-dev 的远端执行路径；`git worktree list --porcelain` 是 git 自己的契约。
- **不做这个功能**：用户明确要求，且工作流（AGENTS.md 的 `.worktree/` 分支工作流）确实需要看到有哪些工作树。

## Consequences

- `/status` 每次轮询多一个 git 子进程（读取 `.git/worktrees`，很便宜）；工作树信息随 4 秒轮询、聚焦刷新和操作后刷新一起更新。
- 单工作树仓库零视觉变化；有链接工作树时顶部多出一小块缩进树，最多 120px 高、内部滚动。
- 远端工作区展示的是设备侧路径；工作树的创建/删除/打开仍走 git 命令或 VS Code，本面板只读。
- 新增 `test/worktrees.test.mjs`（解析、路径转换、主/链接工作树 `current` 标记、单工作树仓库），文档 `README.md` / `docs/DETAIL.md` 同步更新。
