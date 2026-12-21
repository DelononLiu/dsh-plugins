# Agent Note: 修复工作台选择重置 effect 误插进 ProjectsSection 导致项目区消失

Status: implemented

## Problem

并发合入的「工作台上下分区 / 常驻双栏」在编辑 `WorkbenchView` 时，把「切换选择时滚动编辑器、让选中行滚入可见区」的 `useEffect` 复制进了 `ProjectsSection`。该 effect 用了只有 `WorkbenchView` 才有的 `view`、`editorRef`、`navListRef`，于是项目区渲染 / effect 阶段抛 ReferenceError：整个项目区不显示；置顶区任务点击依赖项目区里的 `dsh-ai-desk:open-task` 监听，所以也不跳转。source tests 没覆盖到 component 变量作用域。

## Decision

- 把该 effect 原样从 `ProjectsSection` 移到 `WorkbenchView`（在 `workAreaRef/editorRef/navListRef`、`view` 的定义之后）。
- 加 source 回归测试：截取 `ProjectsSection` 区块，断言不含 `view` / `editorRef` / `navListRef` 这段选择重置；截取 `WorkbenchView` 区块，断言包含该 effect 的标识注释与 `editorRef.current.scrollTop = 0`。
- 不改动任何行为/数据结构；项目区、置顶任务事件桥恢复。

## Alternatives

- 在 ProjectsSection 里补声明 `view/editorRef/navListRef`：错误地保留 Workbench 行为在错组件，且会丢失真实滚动效果；否决。
- 仅删除 effect：修掉崩溃但丢掉切换选择后编辑器回顶/行滚入视口；否决。

## Consequences

- 项目区恢复显示；置顶任务行点击重新经 `dsh-ai-desk:open-task` -> ProjectsSection `openTaskSession` 正常工作。
- 后续工作台重构若移动本 effect，需保住 source 测试里的组件边界断言。
