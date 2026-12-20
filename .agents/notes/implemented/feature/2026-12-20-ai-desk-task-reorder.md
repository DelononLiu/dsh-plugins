# Agent Note: 任务拖动排序（仅同项目同级）

Status: implemented

> 后续调整：`createTask` / `createSubtask` 改为插入 `tasks` 数组最前（新建显示在 sibling 第一位），不再追加末尾；见 [新任务 / 子任务创建后排在同级第一位](2026-12-20-ai-desk-new-task-first.md)。

## Problem

项目和任务使用 `tasks` 数组顺序显示；新建任务只追加在末尾，用户不能调整顺序。需要能拖任务改变显示顺序，但**不能拖到其他项目**（跨项目仍走显式的「移动到项目…」），也不能借拖动改变父子关系。

## Decision

- 新 store action `reorderTask { taskId, targetTaskId, position: 'before' | 'after' }`：两个节点必须有同一 `projectId` 与同一 `parentTaskId`（根任务组 / 同一父任务的子任务组）；校验 position；把 source 从 `tasks` 数组移除后在 target 前/后插入。数组顺序即显示顺序，不加 order 字段、不升 state 版本。
- 只重排 sibling；`projectId`、`parentTaskId`、`sessionId`、`status` 均不改。跨项目、跨父级、根任务对子任务、根任务对子任务目标全部抛「只能在同一个项目内的同级任务之间排序」。同 id 为 no-op；无效 position 抛错。
- UI：根任务行和子任务行加 `draggable`。`startTaskDrag` 记录 ref+state，`dataTransfer.effectAllowed='move'`；从 button/input/select/textarea/a 上开始的 drag 被取消，避免拖动操作按钮误触。`dragPreview = useRowDragPreview('dadp-dragPreview', DRAG_PREVIEW_PROPERTIES)` 是官方会话行同一个拖拽图 hook：克隆行、按原 pointer offset setDragImage、inherit sidebar vars；克隆的 wrapper 在 `start` 后补上 `data-dsh-ai-desk-projects`，让 data-scoped 的区样式也落在克隆图上。
- 插入标记复制官方会话行 Rows.module.css：前导两条 55°/125° 斜线组成的小三角 + 2px 业务蓝线（`top:-7px` / `bottom:-7px`），不是第一版自造的整条细线。
- 拖拽期间 `draggingTaskId !== null` 时在 document 上添加 `dragover`/`drop` preventDefault（与官方 useNativeDragAcceptance 同款）。`dragOverTask` 只对合法 sibling 调 preventDefault 并计算指针在行的上半/下半（`before` / `after`）；`dropTargetRef` 记录最后有效目标，`onDragEnd` 若没有 drop 则按最后有效目标提交（同官方），没有有效目标则取消。`dropOnTask` 调 `reorderTask`；`dragEnd`/drop 后清 `dragPreview.clear()`。
- 拖动 source 时 `dadp-dragging` 降透明度；行加 `user-select:none`。
- 旧版自造细线/不透明拖动图已被替换；官方 `useRowDragPreview` 与插入标记数值直接取自 dsh-client-ui-workspace 的 Rows.tsx / Rows.module.css。
- 非法目标不会 preventDefault 行级 dragOver，也不清掉最后有效 marker；drop 在无效目标时取消（reset state）。
- 搜索态也可拖动可见命中项 → 按完整 sibling 顺序重排；清空搜索后看到新顺序。排序不改变选中（sessionId 未变）。

## Alternatives

- 加持久 `order` 字段并升 state v4：需要迁移且 display 已按数组顺序；先不加，数组顺序足够。
- 允许跨项目拖拽并直接 moveTask：用户明确「只能在当前项目里面拖动」，跨项目保留显式菜单；否决。
- 同时支持根任务 ↔ 子任务混拖 / 重设 parent：会变成拖拽改结构的高风险操作；不做。
- 只支持根任务排序：子任务也需要手动调序，同 action 规则天然支持；一并支持。

## Consequences

- `reorderTask` 是新的 host action → **必须重启 DSH host** 才能拖拽成功；只刷新页面会在拖拽后报未知操作。
- 新任务/子任务仍 append 到组尾；拖动后数组顺序就是新顺序，无额外字段。
- 插入线按行上半/下半；不渲染行的间隙 drop 区，drop 到首/尾用第一/最后一个 sibling 的上下半。
- 拖拽只用 HTML5 DnD，暂未做自动滚动到窗口边缘、键盘排序或触屏长按拖动。
