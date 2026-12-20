# Agent Note: 任务 → 可选子任务 → 单会话

Status: implemented

> 任务/子任务行的工作区 chip 已移除，项目名后改显示完成/总任务数 -> [项目进度](2026-12-20-ai-desk-project-progress.md)。

> 任务的左侧图标与选中态已由 [任务状态图标与当前任务选中](2026-12-20-ai-desk-task-status.md) 更新（状态图标取代靶心/清单图标；State v3 加 `status`）。

## Problem

旧模型是 项目 → 任务 → 多个会话（任务存 `sessionIds[]`）。主路径要点任务再点会话才能打开对话；多会话还把「同一个目标的不同对话」和「用户把目标拆成子目标」混在一起。用户提出：一个任务（及子任务）对应一个会话；任务可新增一层**用户手动拆出的子任务**——不是会话里 AI 的 TODO，不读取 AI 的待办清单。

## Decision

- 数据升级到 State v2：每个任务节点 `{id, projectId, parentTaskId, title, sessionId, createdAt, updatedAt}`；`parentTaskId=null` 为根任务，只允许一层子任务；`sessionId: string | null`，一个会话全局最多属于一个节点。
- 根任务可 `createSubtask`。删除根任务级联删子任务；`moveTask` 只接受根任务并把子任务与 `projectId` 一起迁移；子任务不能移动项目或再建子任务。`linkSession` 占一个槽并替换该节点旧会话（旧会话只解除关联，会话本身不删）；`moveSession` 一步改绑（同时清源节点、覆盖目标旧会话）；`unlinkSession` 置空槽。一个会话被别的节点持有时 `linkSession` 拒绝。
- v1 → v2 迁移在 `readState` 的 normalize 中做，不另写迁移文件：每个旧任务第一个 `sessionIds` 留作主会话，后续按序变成 `子任务 1`、`子任务 2` …，id 用 `${原taskId}__sub_${index}` 保证多次读取稳定且不丢会话；下一次 action 写 v2。标题之后可改名。
- UI 不再渲染会话行。点击任务/子任务行整行=打开它的会话（`ctx.uiWorkspace.openSession`）；没有会话则打开已有会话选择框。根任务有子任务时行首的靶心图标 hover 变成官方三角按钮，**只有这个箭头**负责展开/收起子任务（默认展开，存 `dsh.aiDesk.collapsedSubtasks`）；没有子任务的任务不显示三角。项目行仍是整行点击展开。
- 行右侧显示工作区角标（无会话显示「未关联会话」），hover / 键盘 focus 时换成动作按钮。根任务 hover 动作是 `⋯` + 新建子任务（`IconListPenOutlineRegular`），子任务只有 `⋯`，任务/子任务菜单里加「选择/更换会话…」「解除会话关联」「新建子任务」等；项目菜单沿用。任务/子任务行后续改为状态图标（见状态 note）。
- 会话右键菜单「关联到任务…」的弹窗现在按项目列出根任务 + 缩进子任务；已关联会话直接调 `moveSession`，不再走取消再关联两步（这版本来就要重启 host 做 schema 升级）。
- 搜索把子任务名和绑定会话的显示标题纳入；项目名命中显示整个项目，任务/子任务或会话标题命中显示对应路径，祖先展开。placeholder 文案保持「搜索项目/任务/会话」。
- 新建任务/子任务先得到空会话槽；用户点该行或菜单「选择会话…」再选一个已有未归属会话。尚未做自动新建空白会话（需要选工作区）。

## Alternatives

- 保留多会话：用户明确说点击路径太长，且子任务能更清楚地表达用户的拆分；否决。
- 把子任务当 AI TODO：用户明确说不是，不能从会话自动导入；否决。
- 始终显示子任务、不做折叠：可少一次点击，但任务多/子任务多会变长；采用默认展开 + 仅箭头折叠。
- 自动从旧会话标题生成子任务名：store 拿不到会话显示标题；先用可改名的序号名（当前只有一条多会话任务，会生成一个「子任务 1」）。
- 数据仍 v1 只加 parent 字段：旧 `sessionIds[]` 与单槽 UI 对不上；用 v2 + 自动迁移。

## Consequences

- **必须重启 DSH host** 才会加载 v2 store 和迁移代码；刷新页面不够（client 变动仍只需刷新）。旧 client 在迁移前读到的 v1 状态会被新 host 的 v2 返回；旧页面需刷新。
- 旧多会话任务会自动多出子任务（当前数据：「开发 ai-project」多一个「子任务 1」）；原有会话关联不丢。v1 文件保持原样直到首个写 action。
- `linkSession` 替换旧会话、`moveSession` 覆盖目标旧会话都会让原会话变为未关联，不会删会话。
- localStorage 旧 `expandedTasks` 不再使用；新 key 为 `collapsedSubtasks`，默认展开。旧状态残留无影响。
- 「新建任务 → 自动打开新对话」尚未做；仍是先建空槽，再用选择框或右键改绑。
