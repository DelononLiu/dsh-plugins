# Agent Note: 项目主对话（非任务会话）

Status: implemented

> 2026-12-21 焦点视图后：UI 入口从任务列表第一行改为**项目切换器行的图标按钮**（`renderMainConversation`），有 `title` / `aria-label`；创建/绑定/唯一归属模型仍按本 note。见 [项目区焦点视图](2026-12-21-ai-desk-projects-focus-view.md)。
> 2026-12-21：UI 文案定为「项目会话」（原称「主对话」）；内部字段仍为 `mainSessionId`，历史决策正文保留旧称。

## Problem

一个项目除了任务会话，还需要一个不属于任何任务的「主对话」，用来讨论、酝酿新任务、后续派发。模型里不能把它假装成一个 task（会污染状态、进度、父子关系）。用户先确认设计后问「主会话没看到」——上一轮只做了设计，这次落地。

## Decision

- **State v7**：project 增加 `mainSessionId: string | null`（默认 null，一个项目至多一个主对话）；`linkMainSession { projectId, sessionId }` / `unlinkMainSession { projectId, sessionId }` 写/清。v6→v7 读时补 null 并写 action 后落盘 v7。
- **会话归属唯一**：normalizer 把 task.sessionId 与 project.mainSessionId 一起放入唯一集合；`linkMainSession` 拒绝已属于任务或其他项目主对话的会话；`linkSession` 拒绝项目主对话的会话；`moveSession` 移入任务时清掉所有 project.mainSessionId 引用。`createProject` 初始 mainSessionId null。
- **Project 主对话不是 task**：无 status、不计入进度；`linkedSessionIds` 加 project.mainSessionId，主对话不在「未归属会话」里。
- **UI**：项目展开后第一行固定 `renderMainConversation(project)`：`IconNewChatOutlineRegular` + 「主对话」；已有 mainSessionId 点击打开；没有则 `createMainSession(project)`：按 task 同款 workspace 选择（当前 cwd/否则第一个）→ `sessions.create` → `openSession` → `requestDraftInitialization(binding, { prompt: buildProjectDraftPrompt(project), whenDraftExists: 'replace' })` → `linkMainSession`。`buildProjectDraftPrompt` 只拼 `项目：name` + `【项目背景】`，**不含 task.goal/context/acceptance**；仍只填草稿、不自动发送。项目菜单新增「开始主对话 / 打开主对话」。选中态沿用 selectedSessionId；运行态用官方 `StateDot` 占主对话左侧槽（见 [项目区运行态统一用官方 StateDot 占左侧槽](2026-12-21-ai-desk-runtime-state-dot.md)）；搜索也匹配主对话会话标题。
- 未实现（按上一轮）：输入框 `@任务名` 派发/新建任务；先留待下一步。不会新增顶部按钮或对话操作按钮。
- 现有 project `context` 表单编辑仍在工作台；该行没有独立编辑 UI。

## Alternatives

- 把主对话做成特殊 task（parentTaskId/status/进度）：污染任务统计和状态语义；否决。
- 允许一个项目多个会话并全部当主对话：现在要「一个主对话」的最简模型；单 slot `mainSessionId` 足够。后续要多个可升级。
- 也为主对话做 `choose existing` picker / 重命名：本轮先收敛到打开/新建，未加；以后可复用 task picker（需要扩到 project）。
- 自动给每个项目建空主对话：会创建一堆空会话；否决，点击时懒创建。

## Consequences

- **必须完整重开 DSH Desktop** 加载 v7 store/新 actions（host store 改）；client 同步后刷新。
- 项目删除时 mainSessionId 随 project 消失，会话本身不删（和 task 删除一致，会变回未归属会话）；项目归档后主对话在展开/已归档视图里仍可打开。
- 主对话会话被移入某个任务后，项目 mainSessionId 自动清空；之后打开主对话会新建。 
- 历史数据 v6/v5/v4 读取自动补 mainSessionId null，不丢数据。
- 搜索标题命中的 projectHit 包括 mainSession 的 displayTitle；`主对话` 行在所有项目（正常搜索/无搜索）都按项目子节点首项渲染。

2026-12-21 补充：项目会话左侧**不再显示 `IconNewChatOutlineRegular` 常规图标**；保留 16px 对齐空槽。会话 running / pendingInteraction / completionFailed / completionUnread 时仍用官方 StateDot 显示运行态（即 doing / 有新消息时保留状态图标）；无运行态时槽内为空。`README` / `DETAIL` / `client-source.test.mjs` 已同步。

2026-12-21 焦点视图补充：项目会话不再有旧任务行文字。项目切换器行的图标按钮是它唯一入口，因此空闲时仍显示 `IconNewChatOutlineRegular`，运行态时仍换成 `StateDot`；上一段“空闲时不显示常规图标”只描述旧行布局。见 [项目区焦点视图](2026-12-21-ai-desk-projects-focus-view.md)。
