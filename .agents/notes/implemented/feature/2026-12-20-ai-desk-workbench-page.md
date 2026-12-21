# Agent Note: 真实的工作台页面（项目/任务主档 + 管理）

Status: implemented

> 工作台的整体阅读/编辑方式后由 [A 深色项目导航 + B 项目文档 + 右侧卡片（A 配色）](2026-12-21-ai-desk-workbench-a-rail-b-studio.md) 取代；本 note 的管理数据/上下文背景仍适用。

> 交互重做：工作台改为常驻双栏 master–detail（左导航 + 右直接编辑），不再有总览/项目详情/任务详情页面，见 [工作台改为常驻双栏 master–detail](2026-12-21-ai-desk-workbench-master-detail.md)。

## Problem

`main` / `ai-desk` 仍是一个占位壳。侧栏项目区负责快速进入会话，但项目背景、任务目标/上下文/验收这些长文本没有地方看和改；用户还要求工作台不只总览，也要管理/编辑项目和任务。上下文数据层（v4、`setProjectContext` / `setTaskContext`、`buildTaskDraftPrompt`）已由前一任务落地，本任务把它接成真实的 Workbench。

## Decision

- `WorkbenchPage` 通过工厂闭包 `workbenchContext` 取 `ctx`（slot 只保证 t）；无 sessions 的测试/首屏 fallback 仍返回老页面壳且 `data-ai-desk="page"`。真实页面是 `WorkbenchView`。
- 读取：mount 时 `GET /state`；监听 `ctx.sessions.list` 更新会话标题。新增 window event `dsh-ai-desk:state-changed`：项目区 `runAction` 与工作台 `act` 成功写入后都 dispatch，双方监听更新 state —— 两个入口共用一份 store，且写后不刷新就同步。
- 总览：4 个计数、状态筛选（全部/待办/进行中/已完成）、项目卡片（`done/total`、进度条、`context` 摘要、按序任务列表）、new project 输入。任务列表按 roots→children 排序（子任务缩进）。
- 项目详情：项目背景 textarea → `setProjectContext`；名称 input → `renameProject`；新建任务 → `createTask`；`deleteProject` 前弹确认（提示级联删任务、不删会话）；项目列表/进度。
- 任务详情：三个状态按钮直接 `setTaskStatus`（管理面可任意选，不同于侧栏菜单的单向 next）；任务名 → `renameTask`；`goal` / `context` / `acceptance` 三个 textarea → `setTaskContext`；绑定会话的 displayTitle + 打开会话（`uiWorkspace.openSession`）；根任务 `moveTask` 到其他项目（select + 移动）；显示子任务列表；`deleteTask` 确认。没有绑定会话时提示到侧栏菜单新建/选择（本页不重复 picker）。
- 表单草稿是本地 state（projectDraft/taskDraft/nameDraft），打开项目/任务时初始化；保存成功从 response state 重新取 trim 后的值并 `notice` 提示。错误进页面顶部 alert；删除 modal 支持 Esc / 遮罩点击取消。
- Styling：新 `dadw-*` 样式复用 `--dsw-alias-*` tokens，桌面 grid 两列（窄屏单列）；旧占位 `CSS` 只为 fallback 保留。

## Alternatives

- 把编辑功能继续塞进侧栏菜单/弹窗：用户明确工作台应为主档+管理台；否决。
- 调用官方 contextMenu 等菜单来做工作台操作：不适用；工作台用页面内按钮/表单。
- window.prompt/confirm 做重命名与删除：样式不统一，已有 app modal 模式；否决。
- 状态按钮只显示下一步：工作台是管理面，允许直接点三态；侧栏菜单保持单步。可再调一致。
- 用独立 store 轮询：成本高；用已有关闭的 window event 简单广播。

## Consequences

- Context data layer 已需要重启 host 加载 v4 / set* actions；本页面是 client-only，刷新页面后即可看到。若 host 尚未重启，`setProjectContext` 等会报未知操作。
- Workbench view 是本地 state（不写 URL/hash）：刷新或切走后回到总览；展开详情需要重新点。
- 删除/移动/状态等 through `/action`；成功会广播 state event 同步侧栏。没有全局乐观更新；请求中 busy 禁用按钮。
- 没做：Markdown 预览、搜索、排序、批量操作、会话运行态。上下文编辑目前 textarea 纯文本。
