# Agent Note: 工作台浅 / 深双色板随 DSH 主题自动切换

Status: implemented

## Problem

工作台的三栏重做把 A 的冷蓝白配色写成了一组固定 `--dw-*` 值，只适合浅色 DSH。用户要求工作台同时拥有浅色、深色两个色调，并且根据当前 DSH 的配色自动选择显示。DSH 的偏好可以是 `light` / `dark` / `system`；`system` 已由 DSH 解析成当前实际情况，工作台不应再自行判断操作系统偏好或另加切换按钮。

## Decision

- 以 `.dadw-root` 的 A 浅色 token 为默认；用 `body[data-ds-dark-theme] .dadw-root { … }` 覆盖整套 `--dw-*` 为深蓝暗色板（如 `--dw-bg:#0f1724`、`--dw-panel:#142131`、`--dw-ink:#e8f1fd`，以及线、静音文字、主色、字段背景、卡片、提示、危险态等）。
- 这不是自定义信号：DSH `ui-theme` 的 boot 脚本与 presenter 根据解析后的 `active.colorScheme` 切换 `body[data-ds-dark-theme]`，所以 `system` 改变或用户在设置里切换外观时，纯 CSS 立即跟着变；无需新增 `theme` service/inject、组件 rerender、手动开关或 `prefers-color-scheme` 查询。
- 把工作台文档/卡片/输入/弹窗等剩余直接色全部改成语义 `--dw-*` token；单独补上 `--dw-nav-bg` 让左栏在暗色下略深。`--dw-ring-track` 让进度环内圈跟随主题，`--dw-selection` 控制选择文字；主按钮用单独的 `--dw-primary-bg`，与需要更亮的文字 accent `--dw-blue` 分开（深色下白字按钮仍需对比度）。
- 行为、actions、state schema 均不变；只改 `WORKBENCH_CSS`、进度环 inline 背景的轨道 token，以及一个 `body[data-ds-dark-theme]` 主题回归测试。

## Alternatives

- **手动浅 / 深切换并持久化**：与「根据当前 DSH 配色自动选择」冲突，还会多一个需要解释的开关；否决。
- **`matchMedia('(prefers-color-scheme: dark)')`**：只在系统层面跟随，DSH 明确设成浅/深时可能相反；DSH 已经给出 resolved 的 body 属性；否决。
- **在插件里 inject `theme` 并读 `useTheme`**：可行，但仅用来切样式会需要额外的组件订阅；CSS 已由 DSH 的主题 presenter 驱动，无需重复读取；否决。
- **只用官方 `--dsw-alias-*` token 而不保留 A 色板**：会丢掉用户选定的 A 配色识别；现有 `--dw-*` 即 A 浅色，另设计同色系深色表；否决。

## Consequences

- 在 DSH 里切外观（含「跟随系统」时 OS 变化）工作台立即换色，不用刷新或重开；左栏的深蓝渐变也随暗色略变深。
- 自定义注册主题的 token 覆盖不会重着色工作台；它只跟随解析后的 `colorScheme`（light/dark）。这是保留 A 自有色板的代价。
- 后续新增工作台颜色必须走 `--dw-*`（并在深色块给值），否则会在另一模式留下浅色/深色斑点；回归测试会检查两套 token 和 DSH 属性选择器。
