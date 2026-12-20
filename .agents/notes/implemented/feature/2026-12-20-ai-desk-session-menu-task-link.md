# Agent Note: 会话右键菜单「关联到任务…」

Status: implemented

> 数据/交互已由 [任务 → 可选子任务 → 单会话](2026-12-20-ai-desk-task-subtasks.md) 取代（任务/子任务各最多 1 个会话，不渲染会话行）；本 note 保留当时的决策与理由。

## Problem

关联入口原来只在项目区任务行的 `＋` 里，用户从会话的角度看只能在官方右键菜单里找，右键后没有「绑定任务」入口。已属于一个任务的会话也无法一步改绑到另一个任务。

## Decision

- 在官方会话右键菜单 slot `sidebar.workspaces.session.menu.item` 注册一行（id `dsh-ai-desk/task-link`，order 600，排在官方与 focus-session 之后），使用官方 `MenuItemButton`，文案「关联到任务…」。
- 点击菜单行：关闭官方菜单 → 模块级的小事件桥打开项目区内的任务选择弹窗（`taskPicker`，React state + 订阅，没有新的 Host 接口）。
- 弹窗按项目分组列出任务，当前任务标「当前」；未关联的会话走 `linkSession`；已关联的走 `unlinkSession` → `linkSession` 两步（仅当前端代码刷新、宿主还没重载时也能工作）。store 另新增了原子的 `moveSession`，等宿主重载后可以切换过去。
- 弹窗用 `react-dom` 的 `createPortal` 挂到 `body`，背景点击 / 取消 / × 关闭；不需要再开新页面。
- `linkSession` 保持严格（遇到别的任务归属时报错）；`moveSession` 显式负责「解除旧任务 + 关联新任务」。

## Alternatives

- **在会话行 hover 动作区加入口**：官方 hover 区是置顶/归档等轻动作，用户明确要右键菜单；且菜单有统一键盘/焦点处理。
- **改 `linkSession` 让它自动改绑**：会破坏已有「重复归属必须报错」的约束，也难区分误操作；另立 `moveSession` 动作。
- **每个会话都在项目区标题上弹出 select**：不便于从会话进入，且不改官方右键菜单就找不到。

## Consequences

- 右键菜单只加一行；不改官方菜单实现，也不改 `sidebar.workspaces` 工作区浏览器。
- 弹窗列的是当前保存的任务；若 store 读取失败，项目区上方仍显示错误提示（弹窗本身不额外重试）。
- 会话可来自任意工作区；关联/改绑不会改变 cwd 或工作区归属。
