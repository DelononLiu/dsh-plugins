---
id: task-20261214-task-board-ui
number: 9
type: feature
title: Task Operations UI（右侧栏列表 + 单 Task 详情，不做看板）
stage: closed
turn: closed
sop: bugfix@1
created_at: 2026-12-14
deps: [task-20261214-review-cli]
---

## 目标

在 CLI 闭环稳定后，给 dsh-ai-project 增加 Client 半边：按 stage 的 Task 看板、Task 详情（Contract/Flow/Change Map/Evidence/Review/Metrics）、人工评审操作；复用官方 slots/组件，不另起布局层。

## 验收契约

1. Board 按 stage 分列：draft/spec-review/ready/executing/evidence/br-review/merged/closed；卡片显示 #N、类型、标题、Worker、gate 状态、证据完整度、返工次数。
2. Detail 六 Tab：Contract / Flow / Change Map / Evidence / Review / Metrics；数据全部来自 Host 文件 API，不在 Client 另造状态。
3. Review 操作只允许人：approve/return 必须写意见；Agent 无法从 tool 调用；操作后 Board 即时更新。
4. Change Map 第一版只渲染 evidence 中的链接/文本，不引入全量图数据库；指标不足以证明收益时保持轻量。
5. 本地与 remote-dev 会话一致：Client 只消费 Host API，不直接读路径。
6. 构建/加载：client bundle 产出 `lib/client.js`，`node --check`/构建通过；无新系统依赖。
7. 视觉按官方组件对齐；不要求浏览器自动化，最终由人复核。

## 约束

- 依赖 `task-20261214-review-cli`。
- 只做 Client + 必要的 Host 只读 API；不改 Task/SOP 语义、不做代码生成。
- 不做全量结构图、不做换肤、不新增 UI 框架。
- 不装系统包/浏览器/Playwright/Puppeteer。

## 产出物

- `client.js`/`lib/client.js`、slot 接线、Host 只读 API。
- Board/Detail/Review 的手工验收说明。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->

### 2026-12-14 v1 完成

实现：Client 右侧栏 Tasks Tab + composer 入口；列表按 stage 分组（待我/执行中）；单 Task cockpit（stage rail/契约/验收/动作）；Host 只读路由 `/api/dsh-ai-project/tasks|task`；动作复用 `ctx.remote.commands.execute`。
示例：`eval/ai-project-example`。
验证：93 项测试全绿（route/示例 full stage walk）；`node --check client.js` 通过。
CUA：截图可用，但当前 Electron 窗口的 Web 内容不在 accessibility tree，且 `systemInput:false`，坐标点击未生效；真实 UI 点击需用户 reload 后手工或后续更可靠的浏览器通道。
未含：Evidence/Change Map/Metrics（P1/P3），不做看板。
