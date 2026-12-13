---
id: task-20261214-continuable-worker-evidence
number: 7
type: feature
title: Continuable Worker + task_context/task_submit + Evidence Runner
stage: closed
turn: closed
sop: bugfix@1
created_at: 2026-12-14
deps: [task-20261214-sop-stage-machine]
---

## 目标

把 `start` 的 one-shot subagent 升级为 Task 生命周期的 continuable Worker：同一 Task 打回/重试回到同一个子会话；Agent 通过固定 `task_context` 取上下文，通过 `task_submit` 提交代码状态/证据/变更图；Evidence 由 Runner 验证后推进到 `br-review`。

## 验收契约

1. `start` 使用 `ctx.subagents.startContinuable`（或等价 continuable 能力）建立 Task Worker，Task 记录 child session id；`return` 后通过 `sendMessage` 回到同一 Worker，不新建会话。
2. `task_context` 只返回 AGENTS.md + Task + 指定 Spec + SOP + Skill 说明 + verify 清单，每项带 hash；不接受任意路径/自由搜索参数。
3. `task_submit` 校验：当前 stage=executing、evidence 路径在 `evidence/<id>/`、包含 verify 结果/change map/提交说明；写入后 stage→evidence，不直接进 br-review。
4. Evidence Runner 执行 `verify`，记录命令、exit、时间、commit、stdout hash；全部通过才 evidence→br-review；失败回 executing 并保留日志。
5. 受保护路径 diff 在 evidence 阶段再次校验；Agent 改 specs/sops/skills 直接失败。
6. 父会话收到子 Agent 的 stage 结果通知（提交/失败/待评审），不自动 approve。
7. 测试覆盖：continuable 复用/打回、context 白名单、submit 非法路径/stage、verify 通过/失败、父会话通知、Worker 清理。
8. `node --test packages/dsh-ai-project/test/*.test.mjs` 全绿；不安装依赖/浏览器。

## 约束

- 依赖 `task-20261214-sop-stage-machine`。
- Agent 无 approve/close/改 stage 工具；`task_submit` 只到 evidence。
- Evidence 不信任 Agent 自述；Runner 是独立执行边界。
- 不改 source-control/remote-dev；不装系统包/浏览器/Playwright/Puppeteer。

## 产出物

- Worker adapter、`task_context`/`task_submit`、Evidence Runner 接线、恢复/清理逻辑。
- 测试输出与一次真实 Task 的 evidence 样例。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->

### 2026-12-14 P1-1 完成

实现：continuable Worker（startContinuable + return sendMessage）、task_context、task_submit（verify/evidence/br-review）、父会话结果通知；review/approve/return/close + br evidence 门禁。
验证：98 项测试全绿；示例工程 full walk。
限制：remote 会话的 verify 仍用 Host `ctx.shell`（v3 需 remote Runner）；approve 暂无 reviewer note 字段。
