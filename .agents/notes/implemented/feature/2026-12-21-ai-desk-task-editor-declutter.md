# Agent Note: 任务编辑区去掉顶部装饰与三态按钮行

Status: implemented

> 任务编辑区已并入 [A 深色项目导航 + B 项目文档 + 右侧卡片（A 配色）](2026-12-21-ai-desk-workbench-a-rail-b-studio.md) 的任务手风琴正文；不显示旧面包屑/大标题/三态按钮行的约束仍适用。

## Problem

项目编辑区改完后，任务编辑区顶部仍然保留：
- `项目名 / [父任务 /] 任务` 的 eyebrow 面包屑；
- 与下面「任务名称」输入框重复的大标题 `h1`；
- 「待办 / 进行中 / 已完成」三个按钮。

用户明确说这些内容完全没用。编辑任务时左侧导航已高亮任务，表单里已能改名和改上下文，状态在导航图标和项目区菜单也可见/可改，这些顶部元素只是占空间。

## Decision

- 删除 `renderTask` 的 `.dadw-editorHead`（project / parent / 任务 eyebrow 和 h1 task.title）以及整个 `.dadw-statusPicker` / `TASK_STATUS_ORDER.map` 三态按钮行。
- 任务编辑区现在直接从 `.dadw-panels` 开始：任务名称输入（含保存名称）、任务目标 / 上下文 / 验收标准，右侧绑定会话、所属项目移动、子任务、底部删除。
- 删除仅服务于三态按钮的本地 `changeTaskStatus` 函数，以及只被这些已删 DOM 使用的 3 个局部变量（project / parent / status）；删除无引用的 `.dadw-statusPicker` / `.dadw-statusOption*` / `.dadw-editorHead` CSS。
- 不改任务状态数据/显示语义：状态仍由 `status` 驱动，上方导航的任务图标仍显示三态，项目区任务 `⋯` 菜单的「下一步」仍调用 `setTaskStatus`。工作台只是不再提供三态快捷按钮。
- 源码回归测试通过截取 `renderTask` 片段，断言不含 `dadw-editorHead` / `dadw-statusPicker` / `TASK_STATUS_ORDER.map`，同时保留主要表单字段和保存按钮。

## Alternatives

- 只把三态换成下拉或 select：用户说这三态「完全没用」，换控件形状不解决重复问题；先完全移除。
- 保留 h1 作为无障碍标题：任务名称 input 有 `aria-label="任务名称"`，且左侧任务按钮已可读名称；不需要重复的大标题。
- 保留面包屑做项目跳转：上方导航已经有项目行可直接切；不保留。

## Consequences

- 任务编辑区少了两整块顶部 DOM：更紧凑，首屏更直接看到可编辑字段。
- 工作台无法直接切到任意任务状态；要改状态仍通过项目区的单步菜单（待办→进行中→已完成→重新打开）或顶部列表图标确认当前状态。
- 只删 UI/客户端代码，不动 store API/schema。
