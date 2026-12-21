# Agent Note: 置顶区同时支持会话置顶与任务置顶

Status: implemented

## Problem

用户要把任务置顶到侧栏现有的「置顶区」，并且**按任务显示**（任务状态/标题/所属项目），而不是只能把任务绑定的会话拿去钉。那个「置顶区」属于 `dsh-focus-session`，数据是 settings 的 `pinned`（会话 id 数组），不能直接塞 task id。用户选择**旧会话置顶保留、与任务置顶长期共存**（同一个置顶区混合显示）。

## Decision

- **数据 owner 分开**：任务置顶放 `dsh-ai-desk` 的 state（v6）：task 新增 `pinnedAt: string | null`（默认 null），新增 `pinTask` / `unpinTask`（幂等写/清 timestamp，不碰 status/session/位置）；v5→v6 读时内存迁移。会话置顶继续归 `dsh-focus-session` settings `pinned`，两者互不写对方的 pin。
- **ai-desk 侧**：任务/子任务菜单（含右键同菜单）加 `IconGlobeOutlineRegular` 的「添加到置顶区 / 从置顶区移除」，调 `pinTask` / `unpinTask`；`ProjectsSection` 监 window `dsh-ai-desk:open-task` 后用 `openTaskSession(task)`——有会话打开会话，没有会话仍走官方新建会话 + 上下文草稿。state event 已有 `dsh-ai-desk:state-changed`，pin 后 ProjectsSection 会刷新菜单文案。
- **focus 侧**：
  - `PinnedStripDeps` 新增可选 `getPinnedTasks / subscribePinnedTasks / openTask / unpinTask`（未接 ai-desk 或读失败 = 空列表，旧行为完全不变）。`index.ts` 从 `GET /api/dsh-ai-desk/state` 读任务，监听 `dsh-ai-desk:state-changed` 更新；按 `pinnedAt` 倒序、过滤 archived（含父归档/所属项目归档），映射 `PinnedTaskRow {id,title,status,projectName}`。
  - `syncRows` 在有任务 pin 但无会话 pin 时也保留置顶区；session 行同步表仍用 `data-dsh-pinned-row`，task 行用独立 `data-dsh-pinned-task-row`（不参与会话编号、标签、拖拽），会话行在前，任务行在后。任务行是 32px 同样的 hover 行 + ⋯ 菜单按钮：状态方块（todo 灰空框 / doing 蓝框 / done 绿实心 + 白勾 `::after`，与项目区任务复选框一致；绑定会话运行中时改用项目区同款转圈，见 [2026-12-21 fix note](../fix/2026-12-21-focus-pinned-task-running-spinner.md)）、标题、项目名小字；点击或 Enter/Space 走 `openTask`；⋯ 菜单为「打开任务 / 从置顶区移除」。
  - 任务行的 open 回调只派发 `dsh-ai-desk:open-task`（detail `{taskId}`），由 ai-desk 处理「未绑定任务新建会话」等标准任务行为；`unpinTask` 回调 POST `/api/dsh-ai-desk/action {action:'unpinTask',taskId}`，成功后把返回 state 通过 `dsh-ai-desk:state-changed` 广播，ai-desk 两个界面一起更新。
  - 只在 focus 的 `PinnedStrip` 增加可选任务能力，**不改会话 pin 的数据/菜单/活跃区/tag 等行为**。
- **验证**：dsh-ai-desk `node --test` 37 tests；dsh-focus-session `tsc --noEmit` + `vitest run` 134 tests（新增 2 个任务行混排测试）；`scripts/build-client.mjs` 能构建 focus client。

## Alternatives

- 另起「置顶任务」区在项目区顶部：用户澄清要 focus 的同一个置顶区，且选了共存；否决（实现过程中已删除该临时区）。
- 用 task id 复用 focus settings `pinned`：会和 session pin 语义/编号/拖拽/官方 row 交互混在一起，也难跨插件清理；否决。
- 任务点击仅 `openSession(sessionId)`：没有 session 的任务无法走新会话预填、换绑后脱节；改为 ai-desk 事件桥。
- 在 focus 内重复写 task 状态/上下文：会复制 owner；focus 只读 ai-desk state，open/unpin 回 ai-desk。

## Consequences

- 需要重启 host 加载 state v6 / `pinTask` / `unpinTask`（ai-desk store 改动），focus client 需重新构建并复制 lib/client.js 到 Windows plugins-src；host profile 的 focus 不变。
- focus `index.ts` 会对 `/api/dsh-ai-desk/state` 做一次可选 GET（无 ai-desk 时静默空），并监听 window state 事件；state 事件目前只在同 tab 的 ai-desk 操作/加载时可用（初始 GET 覆盖首屏），跨 tab 的 pin 改变需刷新侧栏动作或由下一次 state 事件刷新。
- 任务 pin 不参与会话钉的拖拽排序；目前按 pinnedAt 倒序，再 pin/取消再 pin 会得到新时间。归档任务或归档项目默认不在置顶区显示，恢复后按 pinnedAt 回来。
- 测试数量变化：ai-desk 37，focus 134。旧会话置顶完全保留；focus 仍只对 session pin 提供编号/拖拽/标签/官方 session 行菜单等既有行为。
