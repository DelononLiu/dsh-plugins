# Agent Note: 任务状态图标改为自绘圆角方框

Status: implemented

## Problem

上一版三态用官方 `IconGoalOutlineRegular` / `IconLoadingOutlineRegular` / `IconCheckCircleFillRegular`：进行中的转圈容易被读成 loading，而不是「任务在推进」。用户要更直观的进度语义：进行中 = 蓝色框、不打勾；完成 = 打勾并绿色，并确认三态统一为圆角方框。

## Decision

- 用自绘 `TaskStatusIcon`（16px viewBox）统一三态，替换三个官方状态图标：
  - `todo`：灰色空圆角方框（rect 2.5,2.5 11×11，rx 2.5，stroke 1.2，fill none）。
  - `doing`：同框用业务蓝，`fill currentColor` + `fillOpacity 0.1`（很淡的蓝底，辅助不只靠颜色），**没有勾**。
  - `done`：同框填充绿色（`--dsw-alias-state-success-primary`），叠白色路径勾 `M5 8.1l2 2 4-4.2`（`--dsw-alias-label-on-color`）。
- 颜色仍走 `TASK_STATUS_META` 现有 token（灰 tertiary / 蓝 business-primary / 绿 success-primary）；lead 槽内联 `style.color`，hover 时的子任务三角仍用 tertiary，不继承状态色。
- 状态菜单与 lead 图标都渲染同一个 `TaskStatusIcon`（菜单 `size=14`，lead 16）；移除客户端对 `IconGoalOutlineRegular`、`IconLoadingOutlineRegular`、`IconCheckCircleFillRegular` 的导入。
- 官方图标集没有方形 checkbox，所以这属于 **项目区自绘状态 glyph**，尺寸/线宽沿用官方 icon 的 16px 网格；其余 UI 图标仍来自 primitives。

## Alternatives

- 继续用转圈 / 靶心 / 圆框勾：用户觉得不直观、三态不成体系；否决。
- 只给完成画框+勾，其余保留旧图标：用户最后确认选「三态统一方框」（选项 1）；否决。
- 用颜色区分 todo/doing 的空框之外再加状态点：增加噪声；用 10% 填充表达进行中即可。

## Consequences

- 自绘 SVG 是本地组件，不再依赖之前三个官方图标的名字；若未来官方提供 checkbox 图标可替换。
- `todo` 和 `doing` 形状相同，主要靠灰/蓝和淡蓝填充区分；有 `data-task-status`、菜单与 title 作辅助。
- 这是 client-only 改动；刷新页面即可生效（状态字段/store v3 已在之前版本）。
