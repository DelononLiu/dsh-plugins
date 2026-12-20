# Agent Note: 项目区第一版（项目 → 任务 → 会话）

Status: implemented

> 数据/交互已由 [任务 → 可选子任务 → 单会话](2026-12-20-ai-desk-task-subtasks.md) 取代（任务/子任务各最多 1 个会话，不渲染会话行）；本 note 保留当时的决策与理由。

## Problem

工作台/任务层的方向已收敛：项目是长期容器，项目下面是任务，任务绑定多个会话；工作区由会话的 `cwd` 决定，不再是任务的一列。第一个要落地的是侧栏里的 **项目区**。

DSH 的侧栏只有 `sidebar.workspaces`（single）且被官方工作区浏览器占用，没有给「第二个区块」的 seat。用户要求官方 **工作区** 区块暂时原样保留；工作台页面还是占位。

## Decision

- `dsh-ai-desk` 的 client 在官方工作区浏览器前 **DOM 注入** 项目区（`data-dsh-ai-desk-projects`），复用 `dsh-focus-session` 的 `regionArea` 座位判据 + `MutationObserver` 重插；不改官方 `sidebar.workspaces` 注册。
- 数据：`项目 1 ── n 任务 1 ── n 会话`。任务只存 `sessionIds`，**不存 workspaceId**；会话的工作区由官方 `session.cwd` 派生，显示为角标。一个会话最多属于一个任务（跨任务链接被 store 拒绝）。
- 持久化：`$DSH_HOME/ai-desk/state.json`（默认 `~/.dsh/ai-desk/state.json`）。Host 路由 `GET /api/dsh-ai-desk/state`、`POST /api/dsh-ai-desk/action`，只接受回环连接；写入用临时文件 + rename，读到坏文件改名 `.corrupt-<ts>` 并以空状态继续。
- 第一版 UI：新建项目/任务、为任务关联未绑定的会话（最多最近 50 个可选）、解除关联、展开/收起（localStorage）、点会话用官方 `uiWorkspace.openSession` 打开；还会过滤已归档/空白会话。
- store 另支持项目/任务改名与删除（`action` 的 `rename*` / `delete*`），第一版 UI 尚未接按钮。

## Alternatives

- **接管 `sidebar.workspaces` 并自己重画整个工作区浏览器**：用户要求官方工作区区块先不动，而且需要复刻官方列表/搜索/目录流；否决。
- **用项目树替换官方工作区树**：与「工作区先保留」冲突；否决。
- **项目/任务存 localStorage**：不能跨客户端/跨宿主共享，不是权威存储；否决。
- **任务直接存 workspaceIds**：与「任务只关心会话」冲突，且会和会话 cwd 形成两份事实；否决。

## Consequences

- 官方工作区区块仍是原来的组件；**同一会话会同时出现在项目区（任务下）和官方工作区列表里**，是同一对象的两个入口，不是复制。
- 项目区是 DOM 注入：侧栏结构（`regionArea`、`[data-sidebar-workspace-header]`）变化会让它消失，observer 只负责重插；这是与 `dsh-focus-session` 相同的已知维护面。
- 临时会话不进入项目区，只能从官方工作区列表进入（或后续「临时会话」入口）。
- 项目数据在 `$DSH_HOME`，与任何工作区解耦；路由不读写工作区 registry，也不改 cwd/权限边界。
- 工作台页面仍是占位，入口与项目区是本切片新增的全部内容。

会话右键菜单关联任务见 [ai-desk-session-menu-task-link](2026-12-20-ai-desk-session-menu-task-link.md)。

行图标与 hover 交互见 [ai-desk-row-hover-alignment](2026-12-20-ai-desk-row-hover-alignment.md)。
