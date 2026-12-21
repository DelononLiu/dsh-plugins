# Agent Note: 工作台改为上下分区，分隔条可调高度

Status: implemented

> 上下分区和可拖分隔条后由 [A 深色项目导航 + B 项目文档 + 右侧卡片（A 配色）](2026-12-21-ai-desk-workbench-a-rail-b-studio.md) 重新实现；`workbenchSplit` 等已移除。

> 后续：项目编辑区 UI 单独重排（进度卡、主编辑区、名称/概况侧卡、危险区），见 [项目编辑区 UI 重排](2026-12-21-ai-desk-project-editor-ui.md)。

## Problem

工作台上一版是左导航 + 右编辑器。用户希望改成「上面项目/任务列表，下面项目和任务编辑区」，并且上下高度可以手动调高。

## Decision

- `.dadw-work` 从 `grid-template-columns: 286px 1fr` 改为纵向 flex：`.dadw-topPane`（含 `renderNav()`）在上、`.dadw-splitter` 中间、`.dadw-editor` 在下。上方列表与下方编辑器各自滚动；topbar 固定。
- 分隔条是一个可聚焦的 `role="separator"`、`aria-orientation="horizontal"`、`aria-valuemin/max/now`，有 14px 高的可视命中带和一条 3px 圆角横线；hover/focus/drag 时变蓝变宽（`--dsw-alias-state-business-primary`）。
- 高度状态 `splitRatio`（0–1，默认 .36）：
  - 指针：`onPointerDown` → `resizingSplit=true`；effect 在 window 上监听 pointermove/pointerup/pointercancel，按 `(clientY - 工作区 rect.top) / rect.height` 更新比例；拖动期间 `document.body` cursor=row-resize、user-select=none，cleanup 恢复。
  - 键盘：↑/↓ 每次 ±0.04；Home/End 跳到 18%/72%；双击 reset 36%。
  - 持久化：`dsh.aiDesk.workbenchSplit` localStorage，加载时 clamp 18%–72%，读失败回退 36%（`readWorkbenchSplit` / `writeWorkbenchSplit`）。高度百分比随窗口尺寸缩放。
- 左右两栏时用的 `@media (max-width:1180px){.dadw-work ...}` 列布局规则删除；仅保留 `.dadw-panels` 单列（<=1180）与窄屏 topbar wrap；窄屏仍是上下结构（flex 百分比高度保持有效）。
- 所有 Workbench 的文案从「左侧/右侧」改为「上方/下方」。配色仍用既有 DSH alias token（与 source-control 的 VS Code 对齐色一致），不再引入独立皮肤。
- 选择切换时 `editorRef.scrollTop=0`，并在上方列表 `scrollIntoView({block:'nearest'})` 让选中行保持可见。

## Alternatives

- CSS `resize: vertical`：只能 resize 容器且无法精确控制 flex 兄弟、键盘/持久化；否决。
- 固定百分比不可拖：用户明确要求高度支持调高；否决。
- 用固定 px 高度：窗口改变时不跟随；否决（改用百分比 + 持久化）。
- 仅在窄屏堆叠：用户要的是所有桌面场景都上下；否决。

## Consequences

- 默认上方约占工作区 36%，下方编辑区占其余；拖分隔条或键盘/双击即可改。比例是本地偏好，刷新保持。
- Top list 宽度从原来的 286px 量宽变为满宽，项目名/任务名有更多横向空间；高的列表区域可看到更多任务。
- 隐藏了左侧项目/任务树的固定窄栏设计；编辑区仍单页原地切换，没有新增 store/action/schema。
- client-only 改动，刷新页面加载；旧 localStorage key（如果存在）仍保留兼容读取选择目标与 split 新 key 独立。
