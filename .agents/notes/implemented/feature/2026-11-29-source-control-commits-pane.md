# Agent Note: 源代码管理面板补上 COMMITS（CHANGES 在上、提交历史在下）

Status: implemented

## Problem

`dsh-source-control` 第一版把面板做成「标题 + 分支行 + 提交框 + 改动分区」，只有工作区状态，没有提交历史。对照 VS Code 的 Source Control 视图，这个版式缺了核心的一块：**上半部分是 CHANGES（工作区改动），下半部分是 COMMITS（当前分支的提交历史）**。用户明确要求右侧边栏面板照此补齐。

约束：

- **UI 与官方/参照一致**（AGENTS.md）：VS Code 的两段式版式（改动视图 + 提交历史视图）是参照基准，不自创第三种排法；
- 面板常驻右侧边栏并在每 4 秒轮询状态，**`git log` 不能进轮询**（大仓库代价高）；
- 提交历史要能点进去看这个提交改了什么，否则只是装饰；
- 与既有能力一致：remote-dev 挂载工作区、WSL 回退、只回环请求。

## Decision

1. **标题与按钮归位**：面板标题行只在根级 `main` 面板渲染（右侧边栏标签页的 tab 条已经有「源代码管理」，面板内不再重复）；右侧边栏首行就是分支行，分支行右侧是「更多操作」⋯ 菜单；同步三键（获取/拉取/推送）从分支行移到 COMMITS 标题行、刷新按钮的右侧。
2. **面板主体拆成两个纵向区域**：`dsc-changesRegion`（上，占剩余高度、内滚）放「合并冲突 / 更改 / 暂存的更改」；`dsc-commitsRegion`（下，高度按比例、内滚）放 COMMITS，标题行可折叠（chevron）、可单独刷新，计数带 `+` 表示还有更多，`加载更多` 每次 +50 条。提交历史为空、出错、加载中各有一行提示。两区之间是 **7px 可拖动分隔条**（`role="separator"`）：指针拖动改比例、双击复位、键盘 `↑`/`↓` 微调（`Shift` 加速、`Home`/`End` 到两端），比例写入 `localStorage` 的 `dsh-source-control:split`，拖动时用最小高度（COMMITS 72px / CHANGES 96px）夹取，避免任一侧被拖没。
3. **Host 新增两条只读路由**：
   - `GET /commits?cwd=&limit=` → `git log -n <limit+1> --format=<NUL 分隔字段>`，返回 `{ commits: [{ hash, shortHash, author, email, time, refs, subject }], hasMore }`；`limit` 夹在 1..200（默认 50）。多取一条即能判断 `hasMore`，不必二次调用；`fatal: … does not have any commits yet` 视为空历史而非错误。
   - `GET /commit?cwd=&hash=` → `git show -s --shortstat --format=<字段>` 取元信息（作者/提交者/父提交/正文/shortstat）+ `git show --patch` 取统一 diff（按 `maxDiffBytes` 截断）；hash 先过 `/^[0-9a-f]{4,40}$/` 校验，避免参数注入。
4. **历史懒加载**：客户端用 `repo + branch + head` 作为缓存签名，只在状态轮询发现分支或 HEAD 变化（提交、切分支、外部提交）时才重新 `git log`；手动刷新按钮清签名后随下一次状态刷新重载。`commitsLimit` 变化只追加，不重复整表请求。
5. **提交详情视图**：点击 COMMITS 行进入 `view.kind === 'commit'`：返回箭头、短哈希、标题、作者与提交时间（绝对 + 相对）、shortstat、提交正文，下面复用统一 diff 渲染器（`DiffPane`）；返回回到改动列表。**2026-12-21 起行点击改为原地展开修改文件列表，悬浮提交看详情卡、悬浮文件看 diff 卡，见 [COMMITS 展开/悬浮 note](2026-12-21-source-control-commits-expand-hover.md)**。行内标记的展示后来在 [2026-12-20 的 ref 徽章修复](../fix/2026-12-20-source-control-commit-refs-origin.md) 中调整：展示全部装饰（本地分支、`origin/<branch>`、标签），只过滤 `origin/HEAD` 别名。
6. **相对时间用 `Intl.RelativeTimeFormat`**（页面语言），并缓存 formatter；不引第三方日期库。行内时间列后来在 [2026-12-21 的 REPOSITORIES/COMMITS 排版 note](2026-12-21-source-control-repositories-commits-layout.md) 中改为按天分组的绝对时间（去掉行内短哈希），相对时间仅保留在提交详情页。

## Alternatives

- **把 COMMITS 并进改动列表的同一个滚动区**：实现更少，但改动多时提交历史要一直滚到底才看得到，与 VS Code「两个独立可滚视图」的版式不符；分区还让提交历史能单独折叠/刷新。
- **随 `/status` 一起返回提交历史**：每 4 秒多一次 `git log`，且 `/branch` 定位的轻量路径会被拖重；改成签名驱动的懒加载。
- **用 `git log --graph` 画分支图**：窄面板里图形 + 标题会互相挤压，且要处理多分支泳道；本次只做列表 + tip 标记，图形留作后续。
- **点提交打开 VS Code 式多文件 diff 编辑器**：本面板没有多文件编辑器，复用现有统一 diff 渲染器即可满足「看这个提交改了什么」。
- **只读列表（不可点击）**：不满足「核心功能」的可用性，提交点了没反应等于装饰。

## Consequences

- 面板版式与 VS Code Source Control 对齐：CHANGES 上、COMMITS 下，两块高度可拖动调整并记忆；文档 `README.md` / `docs/DETAIL.md` 与 locale 描述同步更新。
- 新增 Host 路由与客户端渲染；远端工作区（SSH/WSL）自动复用 `runGit`，无需额外分支处理。
- 提交历史只在分支/HEAD 变化时读取；`git log` 失败（非仓库/权限）在 COMMITS 区显示错误行，不影响改动区。
- 限制仍在：无分支图形、无 cherry-pick/revert、无按提交的编辑器级 diff（统一 diff 文本）。
- 右侧边栏依赖 `sidebarRight` 服务的既有约束不变；左栏/主区面板复用同一组件，自动得到同样的两段式版式。
