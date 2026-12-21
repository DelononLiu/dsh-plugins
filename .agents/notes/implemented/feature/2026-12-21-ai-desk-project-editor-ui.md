# Agent Note: 项目编辑区 UI 重排

Status: implemented

> 项目编辑器的上下分区版式后由 [A 深色项目导航 + B 项目文档 + 右侧卡片（A 配色）](2026-12-21-ai-desk-workbench-a-rail-b-studio.md) 取代；项目背景/名称/时长仍保留为文档中的手动保存字段。

> 随后用户也要求删除任务编辑区顶部的面包屑/大标题/三态按钮行，见 [任务编辑区去掉顶部装饰与三态按钮行](2026-12-21-ai-desk-task-editor-declutter.md)。

## Problem

工作台改成上下分区后，项目编辑器还沿用旧版工作台的两张等宽面板：标题下单独一行进度文本/进度条，左边一块空大的 textarea，右边「项目名称」表单，底部只有右对齐的删除按钮；层次松散和重复（h1 与名称输入），视觉重点不明确。用户要求优化项目编辑区的 UI 显示。

## Decision

- 顶部做独立 `.dadw-projectHead`：左 `项目` badge（`.dadw-projectKind`，蓝色 business token）+ h1 项目名；右 `.dadw-projectProgressBlock` 卡片 = 「任务进度」/百分比 + `.dadw-projectProgressBar` + `已完成 / 总任务数`（无任务显示「还没有任务」）。进度、百分比同一处显示，不再散在标题下。
- `.dadw-projectLayout` 由等宽 `dadw-panels` 换成 `minmax(0,1fr) 300px` 的主次布局（<=1180 单列）：
  - 左主面板 `.dadw-projectContextPanel`：`项目背景与约定` + hint + `纯文本` meta，textarea min-height 190px；底部左侧 `.dadw-projectCharCount`（未填写 / N 字符），右侧保存按钮。新增 `dirtyContext = projectDraft !== (project.context ?? '')`，未改动时保存禁用。
  - 右 `.dadw-projectSide` 两张卡：`项目名称`（input + 保存名称；空名称显示 `.dadw-projectValidation`「名称不能为空」）；`任务概况`（3 个 `.dadw-projectCount` 小 tile：数字用 `TASK_STATUS_META` 对应色 + 标签，附一行「在上方列表里选择任务，即可直接编辑」）。
- 底部 `.dadw-projectDanger` 从单纯 `dadw-dangerZone` 改成左侧标题+说明（删项目会删其下任务、子任务，不删会话）、右侧删除按钮的结构化危险区。
- 保留所有原有 `setProjectContext` / `renameProject` / `deleteProject` 调用，新增的只是 UI 结构和 `dirtyContext` 禁用、字数/空名校验文案；不改 store、selection、保存接口。
- 颜色全程用现有 DSH alias token + `business/error` 语义色（与 source-control 的 VS Code 对齐用同一蓝色），不新增自定义皮肤。

## Alternatives

- 只加 padding、保持原双卡：视觉层级问题仍在，用户要的是重排；否决。
- 把 name 改成 h1 内联编辑：会混淆「标题显示」与输入框状态、且 h1 里放 input 的可访问性较差；保留清晰 heading + 独立名称卡。
- 把名字/概况不做卡片、全部堆在左列：长 textarea 与短字段高度不匹配，右侧会太空；采用主次两列。

## Consequences

- 项目页读起来是「进度总览 → 背景主编辑 → 名称/概况 → 删除」；textarea 是视觉重心，右边数字卡填掉之前空旷的等宽列。
- 未修改背景时保存按钮不可点；输入名称清空会看到 inline 提示（此行为来自 UI，不改 store 的校验）。
- 只有 client 结构与 CSS 改动；刷新页面生效。窄屏（<=1180）自动单列，不依赖上下分隔条高度。
