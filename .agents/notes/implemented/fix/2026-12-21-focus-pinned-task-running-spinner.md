# Agent Note: 置顶任务行在绑定会话运行时显示转圈（与项目区一致）

Status: implemented

## Problem

用户截图（2026-12-21）：侧栏「置顶区」里的任务「工作台设计」左侧是静态的蓝框方块，
而「项目区」里同一个任务左侧是蓝色转圈。用户要的是“转圈的正在 doing”。

项目区的任务行 `renderTaskLeadGlyph` 在 `runtimeOf(task.sessionId)?.kind === 'running'` 时
把状态方块换成 `IconLoadingOutlineRegular`（16px 弧线 + `dadpSpin` 1.2s 旋转）。
置顶任务行来自 `dsh-focus-session` 的 `PinnedTaskRow`：只投影了 `status`（用户任务状态），
没带 `task.sessionId`，也不知道绑定会话是否在运行，所以永远只画 todo/doing/done 方块。

## Decision

- `derivePinnedTaskRows` 多投影 `sessionId`（ai-desk `task.sessionId`，空串/缺失 = null）。
- `index.ts` 的 `getPinnedTasks` 每次读取时算 `running`：绑定会话在
  `ctx.uiSession.sessionStatus` 的 `running === true`，或 `ctx.sessions.list` 快照里
  `byId[session].running === true`（与 ai-desk 项目区 `runtimeOf` 同一判据）。
  已有 `sessionStatus.subscribe`（`subscribePending`）与 `sessions.subscribe` 会触发 sync，
  不需要新的订阅和时间线。
- `PinnedStrip` 的 `syncTaskStateSlot` 按 `running ? 'running' : row.status` 同步状态槽：
  running 画 `IconLoadingOutlineRegular` 同款弧线 path 的 `svg.dsh-pinned-task-spin`
  （1.2s 线性旋转，`prefers-reduced-motion` 时不转），否则回到三态方块；tooltip 写
  「会话运行中（任务状态：…）」，aria-label 加「会话运行中」。幂等（一致时不写 DOM）。

回归测试：`tests/pinned-strip.spec.ts` 断言 running → `data-state='running'` + 旋转 svg、
停转后回 `doing` 方块；`tests/wiring.spec.ts` 断言 `derivePinnedTaskRows` 把 `sessionId`
投影出来。`vitest run` 136 通过，`tsc --noEmit` 通过。

## Alternatives

- **只在置顶行常显转圈配 doing**：项目区只在绑定会话真在跑时转圈，常显会把“任务状态
  doing”和“会话运行中”混成一个信号。
- **把 running 写进 ai-desk state**：运行态是官方 session 状态，不是 ai-desk 的持久数据；
  两边各自从官方状态派生即可。
- **在 focus 里直接用 React 渲染图标**：置顶区是 DOM 注入，菜单图标之外没有 React root；
  照已有 matrix 的做法拼同 path 的 SVG 最轻。

## Consequences

- 置顶任务行在绑定会话运行时显示蓝色转圈（与项目区一致），运行结束回到蓝框 doing 方块或
  其它任务状态；未绑定任务的置顶行行为不变。
- 改动在 `dsh-focus-session`：要重新构建 client 并把 `lib/client.js` 等同步到 Windows
  `~/.dsh/plugins-src/dsh-focus-session` 再重启；只改 WSL 仓库不会在桌面实例生效。
