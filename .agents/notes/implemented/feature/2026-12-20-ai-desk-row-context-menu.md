# Agent Note: 项目 / 任务行右键菜单

Status: implemented

## Problem

项目/任务/子任务的管理动作原先只能通过 hover 的 `⋯` 按钮进入；用户要求项目与任务也有右键菜单，减少鼠标移动并符合工作区会话的右键习惯。

## Decision

- 给项目、根任务、子任务三处行的 `onContextMenu` 绑定同一个 `openRowContextMenu(event, kind, id, title)`；它 `preventDefault` + `stopPropagation`，不触发左键的展开/打开会话。
- 复用现有 `rowMenu` 状态和 `renderRowMenu` 的全部条目与弹窗（重命名/移动/删除/状态/会话/新建子任务），**不维护第二份菜单**。选择 `edit` 等动作后仍走同一套 handler。
- `openRowMenu` 增加可选 `point`：`⋯` 按钮仍按按钮 rect 向下/上翻；右键按 `clientX/clientY` 锚定并做左右/上下边界夹取。键盘触发的 contextmenu 没有坐标时回退到 `currentTarget` 的行内位置。
- 订阅/菜单关闭、Esc、外部点击沿用原 `rowMenu` 机制，不新增状态。

## Alternatives

- 调用官方 contextMenus 服务注册容器目标：项目/任务行是自绘 DOM，不在官方 contextMenu target 契约里；扩展它会把自研目标塞进官方接口，暂不采用。
- 为右键复制一份菜单实现：条目/可见性会漂移；否决。
- 只给项目加右键：用户明确要求项目和任务都加；子任务同属任务行一并覆盖。

## Consequences

- 右键菜单的可用项与 `⋯` 完全一致（状态非当前项、新建子任务、会话选择、重命名、移动、删除）。
- `onContextMenu` 由行容器处理；在行内按钮上右键也会打开同一菜单（`currentTarget` 仍是行）。
- 菜单浮层的边界估算沿用 `estimatedHeight`（task 330 / project 95）；极端窄/矮窗口可能略贴边，后续可换成测量后的布局。
