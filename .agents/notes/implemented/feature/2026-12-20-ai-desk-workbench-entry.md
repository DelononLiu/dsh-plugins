# Agent Note: 工作台入口（dsh-ai-desk）与源代码管理左栏入口移除

Status: implemented

> 工作台占位页已由 [真实的工作台页面](2026-12-20-ai-desk-workbench-page.md) 实现（总览 + 项目/任务详情与上下文编辑）。

## Problem

DSH 的默认侧栏以工作区和会话为中心，打开后没有「现在要做什么」的入口。工作台/任务层方案已定，但任务层和运行态都还没实现；在功能落地前，先需要一个可见的工作台入口，并让侧栏让出位置。

同时，`dsh-source-control` 同时注册了左侧栏 `sidebar.panellist` + `main` 面板与右侧边栏 tab；侧栏顶部的「源代码管理」行不再是需要的入口，但右栏标签页与输入框分支按钮仍要保留。

## Decision

- 新增纯 ESM JS UI 插件 `dsh-ai-desk`（bundle：host 行 + client 半区）：
  - `sidebar.panellist`：`id: ai-desk`、`order: -100`、label「工作台」——排在官方内置项之前；
  - `main`：key `ai-desk`，与入口同 id 的页面壳；
  - 页面只有占位内容：**不接任务、运行态、项目/工作区数据，也不是默认启动页**。
- `dsh-source-control` 移除左侧栏 `sidebar.panellist` 与 root `main` 注册（及其仅为主面板服务的 `showTitle`/icon 代码）；保留右侧边栏 tab、引导入口与 `conversation.input.left` 分支按钮。
- `dsh-quick-nav` 退役，见 [retire-dsh-quick-nav](../architecture/2026-12-20-retire-dsh-quick-nav.md)。

## Alternatives

- **等任务层一起做**：任务层（`dsh-tasks`）还没实现；先有入口可以先验证侧栏位置和官方 slot 行为。
- **改官方 `ui-workspace` 或替换整段侧栏**：不在本次范围；工作台入口只需要官方 `sidebar.panellist` / `main` 两个公开槽位。
- **只注册入口、不注册页面**：点击会没有落点；加一个不带数据的页面壳成本低，后续任务层可以直接替换其内容。
- **保留 `dsh-source-control` 的左栏入口**：用户已决定删除该入口；右栏仍有完整入口，保留只会形成重复入口。

## Consequences

- 打开 DSH 时**不会**自动进入工作台——启动/新会话流程未改；入口在顶部，点击后才切换到工作台页面壳。
- 工作台没有业务状态与数据；后续由任务层/工作台功能替换占位页的内容。
- 卸载/关闭 `dsh-ai-desk` 时入口与页面一起消失；`dsh-source-control` 卸载不影响右栏功能。
- 仅使用官方公开的 `sidebar.panellist` 与 `main` slot，不注入 DOM、不改内核。

项目区第一版见 [ai-desk-projects-section](2026-12-20-ai-desk-projects-section.md)。
