# Agent Note: 项目区搜索改为点击展开（对齐官方工作区）

Status: implemented

## Problem

首版把搜索框常驻在项目区 header，视觉上挤占了标题/新建按钮的空间。用户要求照官方工作区搜索：默认只显示一个放大镜图标，点击后搜索框展开并占满整条 header。

## Decision

- 默认 `searchExpanded=false`：header 显示「项目区」+ 28px 搜索图标按钮 + 新建项目按钮。
- 点击搜索按钮或搜索容器：`searchExpanded=true`；标题 max-width 收为 0 并淡出，新建项目 action 簇 max-width 0 隐藏（`pointer-events:none`），`dadp-searchSlot` 由 `max-width:28px` 展开到 100%，搜索盒 32px 高、0.5px 边框、圆角、icon 由 14 变 11；input 从 width 0/opacity 0 变可见并可聚焦。180ms `--ds-ease-in-out`；结构与数值参考官方 `WorkspaceBrowser.module.css` 的 `.searchSlot/.search/.searchButton/.searchInput/.headerActions`。
- 展开后用 `useEffect` 聚焦 input；Esc 清空查询并收起；展开时右侧显示 `IconCloseFillRegular` 清空按钮，点它清空并收起。无查询时点击外部收起；查询非空时点击外部只 blur、保持展开（官方同款）。
- 查询/筛选逻辑沿用 [project-search note](2026-12-20-ai-desk-project-search.md)：`projectSearch` state 不变，`searchActive` 只看 trim 后是否非空。开始新建项目/任务时同时清空查询和收起。

## Alternatives

- 保留常驻输入框：占宽，且用户明确要求官方点击展开体验；否决。
- 点击后弹模态搜索：不是官方 header 效果；否决。
- 把搜索移进独自从 work区复制出来的搜索行：会破坏「项目区标题 + 新建项目按钮」的既有 header；否决。

## Consequences

- 搜索框展开时新增项目按钮不可点（官方同样隐藏 action cluster）；折叠搜索（清空/Esc/空查询点外部）后恢复。
- 查询在原 `projectSearch` 中保留用于同步；一旦收起时路径只有 Esc/清空（都会同时清空查询）或空查询外部点击，因此不会出现“查询非空但搜索框收起”的残留。
- 搜索态点击行仍会写 localStorage 的展开状态；视觉上强制展开（沿用前 note）。
