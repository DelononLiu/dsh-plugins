# Agent Note: COMMITS 点击原地展开文件列表 + 悬浮提交详情 / 悬浮文件 diff

Status: implemented

## Problem

用户实见（2026-12-21）：COMMITS 行此前点击会切成整页「提交详情」（`view.kind === 'commit'`，
整段 unified diff），而 VS Code Source Control Graph 的交互是：

- 点一条 COMMITS 原地展开它的**修改文件列表**（再次点击收起）；
- 鼠标悬浮某个修改文件 → 显示该文件的 **diff**；
- 鼠标悬浮 COMMITS 行 → 显示这条提交的**详情（含修改文件）**，卡片宽度与右侧边栏一致。

旧的 `readCommitDetail` 只返回 `commit` 元信息 + 整段 `patch`，没有文件列表；merge 提交
`git show <merge>` 默认还不输出 diff。

## Decision

- **Host**（`src/git.js`）：
  - `readCommitDetail` 新增 `files: [{status, path, oldPath?}]`：`git show -m --first-parent
    --name-status -z --find-renames --format= <ref>`，`parseCommitFileStatus` 解析 NUL 串
    （R/C 读 old/new 两段）；`-m --first-parent` 让 merge 给出它合入第一父带来的文件/差异，
    普通提交不变。
  - patch 命令同样加 `-m --first-parent`；返回仍含 `commit`、`patch`（截断）、新增 `files`。
- **Client**（`client.js`）：
  - `splitCommitPatch(patch)`：按行首 `diff --git ` 切成数组；`files[i]` 与第 i 段一一对应
    （同一 `git diff` 顺序），悬浮文件时 `suppress` 其它文件、只把该段交给 `DiffPane`。
  - 新状态：`expandedCommit`（hash | ''）、`commitDetails`（hash → `{loading,error,detail,files,patch}`，
    展开与悬浮详情共享的缓存）、`hoverCommit` `{hash, style}`、`hoverFile` `{hash,path,style}`。
  - `loadCommitDetails(hash)`：一次 `/commit` 请求（在途 `commitRequestsRef` 去重；
    `repoRef` 变化时丢弃结果），展开与两种悬浮共用；`viewCwd` 变化时清空缓存/展开/悬浮。
  - `toggleCommit(commit)`：行点击切换 `expandedCommit`；`CommitRow` 加 `aria-expanded`
    与 `onMouseEnter/onMouseLeave` 回调。`CommitFiles`（新组件）在展开行下渲染 `files`：
    状态字母（`.dsc-status`）+ 路径（rename 加 `← oldPath`），文件行悬浮设置 `hoverFile`。
  - **提交详情卡**渲染在 `.dsc-root` 内（`ref: panelRef`）`position:absolute; left:0; right:0`
    → 宽度 = 右侧边栏宽度；`anchorStyleOf(element)` 以行 rect 相对 root 定位，下半区
    放不下时改 `bottom` 贴到上方。内容：subject、作者、绝对+相对时间、shortHash、stat、
    正文、`Files changed N` + 文件列表。
  - **文件 diff 预览卡改挂左侧主区域**（用户 2026-12-22 要求）：`ReactDOM.createPortal(card,
    document.body)`（`require('react-dom')` 在 try/catch 里取，测试 fake require 没有该模块时
    回退为内联渲染）；`.dsc-fileHoverCard{position:fixed;overflow-y:auto;pointer-events:auto}`
    与 `max-height:min(60vh,480px)`（**固定上限**，不再用 inline 铺满整屏）；`fileDiffStyleOf(pointerY)`
    （触发时取 `panelRef.getBoundingClientRect()` + `event.clientY`）给 inline style：
    `right = innerWidth - sidebar.left`（右缘贴右侧边栏左缘）、`width = min(760, max(320,
    sidebar.left - 24))`、`top = clamp(pointerY - 24, 8, innerHeight - maxHeight - 12)`（**贴着
    当前光标的 y**）。`pointer-events:auto` 之后要能移进卡片滚动：离开文件行不立刻清卡片，
    `HOVER_HIDE_DELAY_MS = 300` 宽限；卡片 `onMouseEnter` 取消隐藏计时、`onMouseLeave` 立即
    收起；其它情况 `clearHoverHideTimer()` 清掉。提交详情卡仍 `pointer-events:none`。
    文件卡：路径 + 该文件段 `DiffPane`。
  - 旧的 `view.kind === 'commit'` 整页详情分支未删但已无入口（行点击不再 setView）。
  - **hover-intent 延迟**：提交详情卡 `HOVER_DELAY_MS = 1500`，文件 diff 卡
    `FILE_HOVER_DELAY_MS = 1000`（比 message/commit 悬浮短一点）；`onMouseEnter` 只
    `setTimeout` 排卡片，真正 `setHoverCommit/setHoverFile` 与 `loadCommitDetails` 都在
    计时器里；`onMouseLeave` / 切到别的行 / 点击 / 切工作树 / 卸载都会 `clearTimeout`——
    鼠标只是经过不会闪出，停住对应时长才弹。
  - **旧宿主兜底**：用户截图出现「没有文件改动」的实因是 host 进程启动于 20:30:10，而
    `src/git.js` 在 20:37:22 才同步：页面刷新换了 client，但 host 的 `/commit` 还没有
    `files` 字段。`filesFromPatch(patch)` 从 `diff --git` 段（`new file mode` / `deleted` /
    `rename from|to` / `+++ b/…`、`--- a/…`）还原 `[{status,path,oldPath?}]`，当
    `data.files` 缺失或为空而 patch 非空时用它兜底（段与文件同序，hover diff 仍对齐）。
    完整重启 host 后直接用权威的 `files`。
- **回归测试**：`commits.test.mjs` 断言 `readCommitDetail.files = [{status:'A',path:'file.txt'}]`
  与 `parseCommitFileStatus`（M / R100）；`commit-refs.test.mjs` 延长 render 种子、token 化
  class 查找（`dsc-commitRow dsc-commitRowOpen`）并新增 3 条：展开态有 `dsc-commitFiles` +
  2 个 `.dsc-commitFile` + `aria-expanded` + onMouseEnter 回调；commit 悬浮卡有 subject/文件；
  file 悬浮卡含 `+new` 不含 `+hello`（只取 hovered 文件段）。`node --test` 41 项通过。

## Alternatives

- **每个文件单独发 `/commit?path=` 取 diff**：多一轮 RTT、还要新路由；整段 patch 已有且
  `--name-status` 顺序稳定，按段切即可。若将来 clip 截断导致段缺失，会显示「没有可显示差异」。
- **悬浮卡 portal 到 body**：宽度还得读 sidebar 宽；直接 absolute 在 `.dsc-root` 里
  （它已有 `position:relative`）天然等于侧栏宽度，无需 portal。
- **悬浮才拉详情、点击单独拉**：共用 `commitDetails` 缓存，hover 预取后点击即开；反过来
  点击加载后 hover 也即时。

## Consequences

- 行点击从「切整页详情」变为「原地展开/收起文件列表」；提交详情改为 hover 卡片（含
  shortHash / 作者 / 时间 / stat / 正文 / 文件列表）；悬浮文件看该文件 diff。
- `/commit` 响应新增 `files`，数值为 name-status 大字母 + path（rename 带 oldPath）；merge
  提交终于有 diff（相对第一父）。
- 改的是 `client.js` + `src/git.js`：同步到 Windows `plugins-src` 后**完整重启**（host 协议
  有变）。旧 `view.kind==='commit'` 页面仅留作死代码，不影响行为。
