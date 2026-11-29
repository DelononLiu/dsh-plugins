# Agent Note: 源代码管理面板去掉切换 / 新建分支入口

Status: implemented

## Problem

面板的分支行原本可点开菜单：列出本地分支、点击 checkout，或输入名字创建并切换。工作树功能落地后，这个入口变得容易误解——面板可能正在查看**另一个工作树**（见 [worktrees note](2026-11-29-source-control-worktrees.md)），点击分支后到底切的是会话工作树、还是当前查看的工作树？用户明确要求：先把切换分支去掉，"worktree 出来后，切换分支就会很懵，不知道切换哪个的分支"。

## Decision

1. **分支行改为只读展示**：行首**只显示工作区 / 当前查看工作树的目录名（大写）**；当前分支、领先/落后计数与完整路径收进悬停提示；不再可点击、不显示展开箭头，也**去掉分支图标**（这一行表示工作目录，图标暗示的是分支）。（「更多操作」⋯ 菜单也已在 2026-11-29 的整理中移除，见 [drop-top-menu](2026-11-29-source-control-drop-top-menu.md)。）
2. **删除分支菜单 UI**：移除 `BranchMenu`（本地分支列表、`data-current` 勾选、新建分支输入框与「创建并切换」按钮）、`branchDraft` 状态、`checkoutBranch` / `createBranch` 回调，以及只服务于它的 `action.switchBranch` / `action.newBranch` / `action.createBranch` 文案与「分支菜单」样式（`.dsc-menuHead` / `.dsc-menuList` / `.dsc-menuCheck` / `.dsc-menuEmpty` / `.dsc-menuForm` / `.dsc-input`）。
3. **宿主操作保留**：`/op` 的 `checkout` / `createBranch` 分支不动，后续若要恢复（例如限定"只切换当前查看的工作树"）可直接复用。
4. 文档 `README.md` / `docs/DETAIL.md` 同步为"分支只读，切换/新建请用终端或 agent"。

## Alternatives

- **把菜单限定到当前查看的工作树**：技术上可做（`repo` 已经是选中工作树），但用户要的是"先不要"，且该交互仍需解释"当前查看的是哪个工作树"，先不做。
- **保留新建分支、去掉切换**：新建分支本质也是 checkout（`git checkout -b`），同样有"落到哪个工作树"的歧义。
- **分支菜单里标注目标工作树路径**：信息更全但更长的菜单，与"简化"方向相反。

## Consequences

- 分支行只剩信息展示；切换分支走终端 / agent，历史在 HEAD 变化后仍会自动刷新（懒加载签名包含 repo+branch+head）。
- 面板的写操作进一步收窄为：暂存 / 取消暂存 / 放弃更改（+ 同步三键）；提交、切分支、工作树的创建/删除都不在面板里。
- `status.branches` 仍由宿主返回（菜单移除后客户端暂不消费），恢复分支菜单时无需改宿主。
