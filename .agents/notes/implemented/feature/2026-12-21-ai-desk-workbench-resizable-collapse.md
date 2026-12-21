# Agent Note: 工作台可折叠项目背景 + 左右列宽可调

Status: implemented

## Problem

三栏工作台里「01 项目背景与约定」的长 textarea 永久占一整屏高度；三列列宽又是固定的 250px / 332px。用户希望项目背景标题可点击折叠、右侧概览可手动调小把中间文档让宽、左侧项目列表也应可调窄。两边都需要比拖拽更可靠的键盘/持久化路径。

## Decision

- **可折叠背景** `.dadw-sectToggle`：点击「01 项目背景与约定」整行标题切换；按钮有 `aria-expanded`、`aria-controls` 和旋转箭头；折叠时正文/保存 footer 用 `hidden` 保留 DOM（不清草稿），header 右侧显示 `已折叠 · N 字符`。状态按 project id 存于 `collapsedContextProjects` + localStorage `dsh.aiDesk.workbenchCollapsedContext`（`readIdSet` / `persistIdSet`），默认全部展开。
- **可调列宽**：`.dadw-app` 的 grid 改为 `var(--dw-nav-width,250px) minmax(0,1fr) var(--dw-aside-width,332px)`；inline style 由 `navWidth` / `asideWidth` 写入变量，中栏始终 `1fr`。范围/默认：左 176–340px/250，右 208–460px/332；`dsh.aiDesk.workbenchNavWidth` / `dsh.aiDesk.workbenchAsideWidth` 持久化并 clamp。移除旧的 1220px 固定宽度断点，1080/860px 的隐藏顺序保留。
- **两条列边界** `.dadw-colResizer`（`.dadw-colNav` / `.dadw-colAside`）绝对定位在列边界、11px 命中区；`role="separator"` 可聚焦，`aria-orientation="vertical"` + `aria-valuemin/max/now/valuetext`。pointerdown 记录起始 X/宽度并用 `window` pointermove/up/cancel 连续更新（左栏随 delta 加，右栏与 delta 相反）；←/→ 调整（Shift 步长 24）、Home/End 到边界、双击恢复默认。拖动时 `.dadw-colResizing` 与 body 的 `cursor:col-resize` / `userSelect:none` 在 pointer 结束或 effect cleanup 清除。
- **布局回退**：右栏与其边界在 ≤1080px、左栏与两边界在 ≤860px 隐藏；窄屏使用 `.dadw-mobileProject` select。列宽偏好保留，重新变宽时恢复。

## Alternatives

- 列宽只做拖动不持久化/不支持键盘：鼠标专用且刷新丢失；否决。
- 折叠时卸载背景区：会丢草稿/焦点，aria-controls 也断；改为 hidden 保留 DOM；否决。
- 用设置页里的数字输入/滑条：增加往返，不如直接拖边界；否决。
- 允许把左/右栏完全隐藏：本轮只要求「调小」；有最小宽度保证卡片/项目行可读；否决。

## Consequences

- 「调小右栏 → 中间变大」是同一列 grid 的 `1fr` 自动结果，无需重新渲染中栏内容。
- 背景折叠偏好按项目独立；折叠期间字符数仍可见但未保存提示不在 header，保存按钮也需展开后使用。
- 拖动中 `body` 会临时 `userSelect:none`；挂载外中断由 effect cleanup 恢复。旧 `dsh.aiDesk.workbenchSplit` 仍是废弃键。
