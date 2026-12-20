# Agent Note: 项目 / 任务上下文（state v4）

Status: implemented

> 工作台占位页已由 [真实的工作台页面](2026-12-20-ai-desk-workbench-page.md) 实现（总览 + 项目/任务详情与上下文编辑）。

## Problem

> 下一步高优先级项目区补全见 [项目区高优先级补全](2026-12-20-ai-desk-area-high.md)。

项目区与官方工作区几乎等价后，差别应是上下文：工作区只说明会话的文件位置，项目/任务还要保存目标、背景、约束、完成标准。用户同意把「项目/任务上下文」和「工作台管理页」拆成两个任务；本任务只做**数据与读取侧**，工作台编辑 UI 交给另一个 `工作台设计` 任务。

## Decision

- State v4 文本字段（全部用户所有，默认空串，可空）：
  - 项目 `context`（Markdown，项目背景 / 长期约定）；
  - 任务/子任务 `goal`、`context`、`acceptance`。
- `normalizeState` / `normalizeProjects` 对 v1→v2→v3→v4 做内存迁移。v4 只新增文本字段：v3 原状态缺字段时 default `''`；v1 先按既有方式拆子任务，再经版本升级补 status 与 context 字段；下一次写 action 落盘 v4。
- 新 store actions：
  - `setProjectContext { projectId, context }`；
  - `setTaskContext { taskId, goal?, context?, acceptance? }`：缺省字段保持原值（支持表单局部保存），不符的字段类型抛「…必须是文本」，字符串两端 trim，允许空串清除；
  - `updatedAt` 随成功修改更新。`createProject` / `createTask` / `createSubtask` 都带空串默认。
- 读取侧：`client.js` 的 `buildTaskDraftPrompt(task, project)` 组合新会话草稿：`任务：<title>` + `项目：<name>` + `【项目背景】` + `【任务目标】` + `【任务上下文】` + `【验收标准】`；非空才拼，空字段省略；无任何 context 时仍保留任务标题。`createNewSession` 的 `requestDraftInitialization` 改用它，仍然只初始化草稿、不自动发送，等用户回车。
- **不改** `WorkbenchPage` 占位页，也不新增侧栏编辑表单；上下文编辑/总览属于工作台任务。现有项目/任务操作不改语义。
- 未做：任务顶部只读摘要（上一轮说空余再做）、工作台页；后续由工作台任务消费这些字段。

## Alternatives

- 放 workspace 文件 / AGENTS.md：项目可跨工作区、任务可换工作区，且会污染仓库；否决，数据进 `$DSH_HOME/ai-desk/state.json`。
- 单一 `description` 字段：目标、背景、验收要分别使用；拆成三个字段，project 用 context。先允许全部可空，避免强制填写。
- 把 context 自动从 AI 对话抽取：上下文是用户拥有的目标输入，不读 AI TODO；否决。
- 把共用的 prompt 组合放在工作台任务：新建会话路径在 `client.js`，属于本任务读取侧，顺手实现并写进 source test。

## Consequences

- 必须重启 host 加载 v4 store / `setProjectContext` / `setTaskContext`；否则新 action 会报未知操作。编辑 UI 还没做（工作台 task 负责）。
- 当前 live state v3 → 下一次 host 读取就内存迁移；写任何 action 后落盘 v4。无需手工迁移。
- 新会话预填现在可能比之前长；如果没有 context，仍有任务标题。`whenDraftExists: 'replace'` 的语义不变。
- `buildTaskDraftPrompt` 测试是 source-level 断言（client 无 React 运行环境）；store 的 v4 字段/迁移/actions 有真实单测。
