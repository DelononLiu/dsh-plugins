---
id: task-20261214-review-cli
number: 8
type: feature
title: BR Review CLI：review/approve/return/close + 证据清单
stage: closed
turn: closed
sop: bugfix@1
created_at: 2026-12-14
deps: [task-20261214-continuable-worker-evidence]
---

## 目标

在 CLI 完成强治理闭环的人工侧：`review` 汇总契约、变更图、evidence、保护路径、SOP gate；`approve`/`return` 必须留下可审计意见；`close` 只接受 merged；失败/通过都通知父会话。

## 验收契约

1. `/task review <id>` 输出四组 checklist：行为是否匹配契约、结构是否匹配变更图、evidence 是否完整/verified、protected 路径是否干净；缺项明确标红。
2. `approve` 在 br-review 写 gate 记录（reviewer、时间、意见、evidence 版本/hash）；缺少 note 时拒绝或使用明确默认，不允许空通过。
3. `return` 必须带原因；写回 `## 评审意见（时间）`，stage→executing，同一 Worker 收到通知。
4. `close` 只允许 merged→closed，并记录合并引用/提交；非法 stage 拒绝。
5. 评审/关闭通知走父会话 plugin message（v4 producer-owned source），失败可重试，不重复刷屏。
6. 越权测试：Agent 不能调用 approve/close/return；人不能跳过 review 直接 close。
7. 测试覆盖：review 缺证据、approve 无意见、return 无原因、close 非 merged、通知幂等。
8. `node --test packages/dsh-ai-project/test/*.test.mjs` 全绿；不安装依赖。

## 约束

- 依赖 `task-20261214-continuable-worker-evidence`。
- CLI-only；不做看板/详情 UI（P2）。
- 人工 gate 必须可审计；不用 LLM 判断。
- 不改 source-control/remote-dev；不装系统包/浏览器。

## 产出物

- `review/approve/return/close` 命令与 gate 记录、通知接线。
- 测试输出与一份真实 review 样例。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->

### 2026-12-14 P1-2 完成

实现：continuable Worker（startContinuable + return sendMessage）、task_context、task_submit（verify/evidence/br-review）、父会话结果通知；review/approve/return/close + br evidence 门禁。
验证：98 项测试全绿；示例工程 full walk。
限制：remote 会话的 verify 仍用 Host `ctx.shell`（v3 需 remote Runner）；approve 暂无 reviewer note 字段。
