# Agent Note: 源代码管理接入右侧边栏 + 输入框下分支按钮

Status: implemented

## Problem

`dsh-source-control` 第一版只注册 `sidebar.panellist` + `main`：入口在左侧栏，打开后占据主区、把会话挤走。实际使用中查看 Git 状态是**会话上下文的一部分**（改完代码就想看改动/提交），来回切走主面板成本高；用户要求「在输入框下面增加分支按钮，点击在右侧边栏打开源代码管理界面」。

约束：

- **不自建布局层**（AGENTS.md：区域结构用官方原生三列 sidebar | center | rightbar），入口必须走官方 slot / 官方 right Sidebar 服务；
- 右侧边栏是**按会话**的（每会话一份 tab 布局），面板必须跟随**它所在会话**的工作区，而不是「全局看起来活跃」的会话；
- 分支按钮常驻输入框下方，不能每轮询都跑一次完整 `git status`（`/status` 一次 5 个 git 子进程）；
- 右侧边栏在组合中是**可选**的：没有 `sidebarRight` 服务的部署不应连带失去左侧栏面板。

## Decision

1. **右侧边栏 = 官方 tab type 两段式注册**（`@deepseek-ai/dsh-client-ui-sidebar-right` 的公开扩展点）：
   - 阶段一 `ctx.sidebarRightTabs.register({ id: 'dsh-source-control', kind: 'source-control', priority: 'extension', keepMounted: true, title, guide })` —— page 类型（无 `patterns`，按 kind 打开），并贡献一条右侧边栏「+」引导页入口；
   - 阶段二 `ctx.slots.register({ name: 'sidebar.right.pane.tab', key: 'dsh-source-control' }, SourceControlPanel)` —— 复用现有面板组件，`keepMounted` 保住 diff 视图等页内状态。
2. **打开路径 = 输入框下分支按钮**：注册 `conversation.composer.dock`（官方声明为「输入框卡片下方的常驻条目」，与官方 composer 统计 pill 同一区域），渲染一个分支 pill（`dsc-branchPill`，度量照官方 StatsPills：居中、13px-1、`--dsw-alias-label-tertiary`、999px 圆角），点击调 `ctx.sidebarRight.openTab('source-control')`；已打开时聚焦到该 tab。
3. **按会话取工作区**：面板与按钮都从 slot 提供的 `sessionId` + `useSessions` 选择 `byId[sessionId].cwd`；根级 `main` 面板无 `sessionId`，回退原来的「`retainedBy.mainView > 0` 的会话」判据。这一条修正了右侧边栏后台会话（`keepMounted` 隐藏子树）会显示**前台会话仓库**的错误。
4. **新增轻量 Host 路由 `GET /api/dsh-source-control/branch?cwd=`**：只跑 `rev-parse --show-toplevel` + `symbolic-ref --short -q HEAD`，返回 `{ isRepo, branch, detached, root }`；客户端 15s 轮询 + 窗口 focus 刷新，页面 hidden 时不跑。分支名为空时按钮文案回退为「源代码管理」，无工作区（cwd 为空）时整个按钮不渲染（Hero / 无工作区不出现）。
5. **服务可选**：右侧边栏相关注册包在 `ctx.inject(['sidebarRight', 'sidebarRightTabs'], scope => …)` 内；服务缺失只少掉 tab 与按钮，左侧栏/主区面板不受影响。

## Alternatives

- **只把 `main` 面板改成右栏渲染**：布局列由官方 frame 拥有，插件无法把 `main` 搬进 rightbar；必须注册 tab type。
- **在 `conversation.input.left`（输入框工具行内）放按钮**：用户明确要求「输入框下面」；且工具行已被附件/计划/权限/模型占用，语义也不符（那是提交前的输入控件，不是仓库入口）。
- **复用 `/status` 取分支名**：每次轮询 5 个 git 子进程 + 全工作区 status，按钮常驻后成本不可接受；单开 `/branch` 两个子进程。
- **DOM 注入右侧边栏**：官方已提供 `sidebarRightTabs` / `sidebar.right.pane.tab` 公共扩展点，DOM 注入属于越层取巧，且拿不到 tab 生命周期/布局持久化。
- **删掉左侧栏 `sidebar.panellist` 入口**：本次需求是**增加**入口，不改变既有入口；两处共用同一面板组件，保留无维护成本。

## Consequences

- 入口两个（左侧栏 + 输入框下按钮/右侧边栏 tab），文档 `README.md` / `docs/DETAIL.md` 已同步说明主次关系（按钮 → 右栏，为推荐路径）。
- `package.json` 的 `dsh.client.inject` 从空列表补齐为实际消费的官方 client 包（conversation / layout / session / sidebar / sidebar-right），加载顺序由此确定；`engines.dsh` 不变（右 Sidebar 自 0.2.x 起在基线内核内）。
- 分支按钮依赖宿主 `git` 与回环 `/branch` 路由；失败时静默回退为面板标题文案，不报错、不挡输入。
- 右侧边栏 tab 与左侧栏 `main` 面板可同时打开，各自轮询；后续若要合并入口，只需删掉 `sidebar.panellist` + `main` 两处注册。

2026-12-20：左侧栏 `sidebar.panellist` 与 root `main` 面板已移除（右侧边栏 tab 与输入框分支按钮保留），见 [ai-desk-workbench-entry](2026-12-20-ai-desk-workbench-entry.md)。
