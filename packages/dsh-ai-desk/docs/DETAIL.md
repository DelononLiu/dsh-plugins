# dsh-ai-desk · 当前范围

## 已做

- 左侧栏 `sidebar.panellist` 顶层入口：工作台（`id: ai-desk`、`order: -100`）。
- `main` 插槽的工作台页面壳（`key: ai-desk`）——仍是占位。
- **项目区**：插在官方 `工作区` 浏览器之前（`data-dsh-ai-desk-projects`）。
  - 树：项目 → 任务 → 会话；会话行显示工作区角标（由 `session.cwd` 与工作区快照对比得出）。
  - 图标/交互对齐官方工作区：项目行默认叠层图标 `IconLayersOutlineRegular`，任务行默认靶心图标 `IconGoalOutlineRegular`；hover 行时换成官方 `IconTriangleRightFillRegular`（16px lead 槽、展开时 rotate 90°）；会话行固定气泡图标。
  - 整行点击切换项目/任务展开；会话行整行点击打开。右侧操作区默认隐藏，hover（或 html[data-input-modality=keyboard] 的 focus）才显示：项目/任务 `＋`、会话 `×`；会话 `[工作区]` 角标在 hover 时让位。
  - 新建/增加图标（用户选定）：新建项目 = `IconAppsAddOutlineRegular`；新建任务 = `IconListPenOutlineRegular`；关联已有会话 = `IconLinkOutlineRegular`。
  - 新建项目、新建任务、关联/解除会话；点会话通过官方 `uiWorkspace.openSession` 打开。
  - 官方会话右键菜单的「关联到任务…」：走 `sidebar.workspaces.session.menu.item` slot；弹窗按项目列出任务，未关联的调 `linkSession`；已关联的先 `unlinkSession`、成功后 `linkSession`（客户端两步，兼容尚未重载的宿主；store 另有 `moveSession` 可一步完成）。
  - 项目/任务展开状态在 localStorage（`dsh.aiDesk.collapsedProjects` / `dsh.aiDesk.expandedTasks`）。
  - 搜索照官方工作区：标题栏默认只在「新建项目」左侧显示搜索图标按钮（`IconSearchOutlineRegular`）；点击展开为整条 32px 输入框（标题/新建按钮隐去、自动聚焦、placeholder「搜索项目/任务/会话」、右侧清空按钮），带 180ms 展开过渡。Esc/清空按钮清空并收起；无查询时点击外部收起，有查询时保留。筛选按项目/任务/会话名即时进行，祖先自动展开；无匹配给出提示；只读当前快照，不请求后端。
- Host 状态接口 `/api/dsh-ai-desk/state`、`/api/dsh-ai-desk/action`；状态在 `$DSH_HOME/ai-desk/state.json`。
- 项目行的 `⋯`（hover 显示）：新建任务、重命名项目…、删除项目…；任务行的 `⋯`：重命名任务…、移动到项目…、删除任务…。
- 重命名/删除走官方风格的弹窗：输入框自动全选、回车确认；删除有确认，项目删除级联其任务，但会话和工作区不删；任务移动调用 `moveTask`，会话关联保留。
- `moveSession`：保持「一个会话最多属于一个任务」，把会话从旧任务移到新任务（store 有测试；当前 UI 用 unlink→link 两步，避免要求宿主先重载）。

## 没做 / 边界

- 不是默认首页：启动/新会话仍走官方原流程。
- 工作台页面没有真实内容（任务/运行态视图尚未接入）。
- 不改官方 `sidebar.workspaces`（工作区浏览器）：它照旧渲染；同一会话会同时出现在项目区（任务下）与官方工作区列表里，是同一对象的两个入口。
- 项目区没有改写工作区 registry，也不改变会话的 cwd / 权限边界。
- 临时会话仍从官方工作区列表进入，不在项目区。
- Shell 外壳（新建项目/任务输入框、选会话 select）是最小样式；没有虚拟列表、全文搜索、拖拽。

## 涉及的官方扩展点

| 机制 | 用途 |
| --- | --- |
| `sidebar.panellist` / `main` slot | 工作台入口与占位页（同前一版） |
| DOM 注入（同 dsh-focus-session 的 `regionArea` 座位） | 在官方工作区浏览器前插入项目区；官方没有第二个区块的 seat |
| `ctx.sessions.list`、`ctx.workspaces.list` 快照 | 会话标题、cwd → 工作区标题、订阅 rerender |
| `ctx.uiWorkspace.openSession` | 打开会话（与官方会话行同一入口） |
| `/api/dsh-ai-desk/*` 回环路由 | 项目区状态读写 |
| `sidebar.workspaces.session.menu.item` slot | 官方会话右键菜单追加「关联到任务…」（id `dsh-ai-desk/task-link`，order 600） |
