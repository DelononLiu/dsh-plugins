# Agent Note: 行菜单实际高度定位

Status: implemented

## Problem

菜单分组后任务菜单有 11 项左右（约 380px 高），`openRowMenu` 仍用写死的 `estimatedHeight`（task 450 / project 240）判断下方是否放得下。估计偏大时会误判下方不够而把菜单顶到窗口顶部（`Math.max(8, …)`），实测用户看到任务菜单跑到项目区上方并超出屏外。菜单内容会随会话/状态/子任务变化，继续改常数不可靠。

## Decision

- 打开菜单时记录锚点：按钮走 `{type:'rect', top, bottom, left}`，右键走 `{type:'point', x, y}`；初始 x/y 只作首帧粗定位。
- `useLayoutEffect` 在提交后测量 `.dadp-rowMenu` 的 `getBoundingClientRect()`：
  - x = 锚点 x（rect 用 left）并在 `8..innerWidth-width-8` 内夹紧；
  - 下方 `anchorBottom+4` 放得下（含 height）→ 放在下方；
  - 否则上方 `anchorTop-height-4 >= 8` → 放在上方；
  - 两侧都放不下 → 选剩余空间更大的一侧：下方放 `below` 并设 `maxHeight=spaceBelow`；上方放 `y=8` 并设 `maxHeight=spaceAbove`；
  - 状态标 `measured:true`，同一打开的菜单只量一次，避免测量→改 state 循环。
- `.dadp-rowMenu` 加 `overflow-y:auto; overscroll-behavior:contain`，`style.maxHeight` 由测量结果给出。删掉 `estimatedHeight`。
- 右键/键盘 Context Menu 沿用同一测量逻辑；键盘点仍回退到行内右下位置。

## Alternatives

- 只把 450 调成 381：菜单项数会随「打开会话」/hasSession、子任务、归档状态等变化，仍会漂；否决。
- 把菜单改成 `position:fixed` + `calc(100vh - anchor)`：需要滚动容器坐标/变换处理，且不能在上下都放不下时选择更大一侧；测量法更直接。
- 把长菜单拆成子菜单：能缩短高度但交互/键盘导航成本更高，本次只先修定位 bug；分组菜单继续保留。

## Consequences

- 菜单按实际像素定位，不依赖估高；视口高度充足时菜单紧贴触发按钮下方，近底部时自动向上。
- 极小窗口或侧栏很矮时，菜单可能进入内部滚动（maxHeight 可能小但仍不越出视口）。不随窗口 resize 重新定位，resize 时已有菜单仍保持旧位置，需要重开；普通交互不触发。
- 只改 client-side 定位与 CSS；刷新页面即可。source test 锁定不再出现 `estimatedHeight`，并断言 measured/useLayoutEffect/maxHeight/overflow。
