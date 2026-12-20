# Agent Note: 项目行展示完成任务数 / 总任务数，任务行不再显示工作区

Status: implemented

## Problem

任务/子任务名字后的工作区角标在多数时候是噪声：一个任务已经直接打开自己的会话，工作区对用户不是第一眼要读的信息。用户改为要在项目名后看项目整体进度：`完成任务数/总任务数`。

## Decision

- 移除任务行与子任务行的 `.dadp-resting` 工作区 chip（包括「未关联会话」/「已关联会话」文案）；`workspaceOf` 保留给选会话下拉里的选项说明。没有会话的行仍可点击打开选会话框，`.dadp-name` 的 title 仍带会话标题。
- 项目行在名字后渲染 `.dadp-resting > .dadp-progress`，文本 `done/total`（如 `3/5`），`title` 写明「已完成 x 个 / 共 y 个任务（含子任务）」并带 `aria-label`。
- 统计口径：`tasks.filter(projectId === project.id)` 的全部任务节点（根任务 + 子任务）中 `taskStatusOf(task) === 'done'` 的数量 / 全部任务节点数；空项目 `0/0`。不受搜索筛选影响（搜索时仍显示项目整体进度）。
- 沿用 `.dadp-resting` 规则：常态显示计数，hover / 键盘 focus 时隐藏给动作按钮让位；值小、12px、tabular-nums 防止跳动。
- 状态变更（`setTaskStatus`）和删除/移动后，项目进度随 state 重新渲染自动更新。

## Alternatives

- 只统计根任务：子任务状态会被忽略，容易看似「0/3」但子任务已全完成；否决，选择统计全部节点（文档明确含子任务）。
- 在任务行保留工作区 chip：用户明确说不要；否决。
- 用进度条/百分比：当前只是两个整数，先给轻量文本，给未来进度条留空间。
- 单独请求后端统计：数据在 client state，直接算即可。

## Consequences

- 无工作区提示后，同一项目内不同工作区不再在任务行上可辨；选会话下拉仍有说明。
- 进度是简单状态计数，不是时长/权重估算；也不读取 AI TODO。
- 项目行在 hover 时又看不到进度；这是与所有 resting 信息一致的官方交互。
