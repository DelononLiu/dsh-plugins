---
id: task-20261214-sop-stage-machine
number: 6
type: feature
title: Stage 状态机 + bugfix@1 SOP + 人工 gate 命令
stage: closed
turn: closed
sop: bugfix@1
created_at: 2026-12-14
deps: [task-20261214-task-schema-v2]
---

## 目标

在 Schema v2 上实现 `draft → spec-review → ready → executing → evidence → br-review → merged → closed` 的 stage 状态机，落地第一条 `sops/bugfix@1`，提供人侧 `approve/start/return/close/review` 命令；本 Task 只做状态与门禁，不接 Worker/Evidence 执行。

## 验收契约

1. `sops/bugfix@1` 是版本化文件，定义每 stage 的进入条件、允许动作、退出工件、失败策略；Task 的 `sop` 必须解析到已存在版本。
2. Stage 迁移只允许合法边：draft→spec-review→ready→executing→evidence→br-review→merged→closed；非法跳转返回可读错误，不写文件。
3. `approve` 只允许在 `spec-review` 或 `br-review`；`start` 只允许 `ready`；`close` 只允许 `merged`；`return` 必须带原因并写评审工件。
4. `turn` 由 stage 推导，不再手改；旧 Task 的 `accept/reject` 通过兼容映射迁移到 `approve/return`，不产生双状态。
5. 受保护路径 `specs/`、`sops/`、`skills/` 在 stage 迁移前比对基线 hash；Agent/人改动后必须走显式评审，不能静默通过。
6. `/task review <id>` 输出 BR checklist（行为/结构/证据/保护路径）和当前 gate；不通过时给出 return 模板。
7. 状态机测试覆盖：合法/非法边、approve/return/close 越权、SOP 版本缺失、旧 task 迁移、重复迁移、protected diff。
8. `node --test packages/dsh-ai-project/test/*.test.mjs` 全绿；不安装依赖。

## 约束

- 依赖 `task-20261214-task-schema-v2` 合入后开工。
- 只改 `packages/dsh-ai-project/` 与仓库 `sops/`；不改 source-control/remote-dev。
- 不接 continuable Worker、不执行 verify、不做 UI；这些是 P1。
- 人工 gate 必须可审计：记录谁、何时、在哪个 stage、意见；不能只改 turn。
- 不引入新依赖/系统包/浏览器。

## 产出物

- `sops/bugfix/1.0.yml`（或等价版本化文件）+ stage 引擎 + 命令接线。
- 状态机/门禁测试输出；旧 Task 迁移说明。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->

### 2026-12-14 P0-2 完成

实现：sops/bugfix/1.json、stage 合法边、submit/review/approve/return/close、protected_hash、SOP 存在性检查。
验证：90 项测试全绿（stage 行走/非法边/return/protected diff/SOP 缺失/旧 Task start）。
提交：`508cceb`，合并 main；未含 Worker/Evidence/UI（P1/P2）。
