---
id: task-20261214-task-schema-v2
number: 5
type: feature
title: Task Schema v2：stage/number/T####/validator/check
stage: closed
turn: closed
sop: bugfix@1
created_at: 2026-12-14
deps: []
---

## 目标

把 Task 从“turn + 自由文本”升级为强治理 Schema v2 的基础层：新增 `stage`、`number`、`type`、`sop`、`specs`、`deps`、`verify`，新任务使用 `T####-slug.md`，旧 `task-*` 文件保持可读；同时提供机械 validator 和 `/task check <id>`。本 Task 吸收 `task-20261130-sequential-task-number` 的编号部分。

## 验收契约

1. `buildTask` 能解析新字段；旧 Task（无 stage/number）仍可读，并按兼容规则推导 `stage`/`turn`；解析失败不崩溃，进入 validator 错误。
2. 新 `/task new` 生成 `T####-slug.md`（四位递增，`number` 与文件名一致）；编号取当前最大 +1，不复用；旧编号任务（无 number）按 created_at/id 补齐。
3. `/task check <id>` 返回逐项检查：必填 frontmatter、`stage`/`type` 合法、验收非空、`verify` 为 `A1: <command>` 格式、`deps` 存在且无环、`specs` 文件存在、受保护路径 hash（本阶段先留接口）。
4. `check` 不修改 Task；失败时给出可定位的错误（字段/文件/原因），成功时列出 stage/verify/依赖摘要。
5. 迁移幂等：同一批 Task 重复补齐得到相同 number/stage，不改 title/契约/执行记录；旧文件名不改名。
6. `/task init` 生成 `tasks/`、`specs/`、`sops/`、`skills/`、`evidence/`、`src/`、`tests/` 骨架；不覆盖已有文件。
7. 现有命令 `list/show/next/start/accept/reject` 不回归；`start` 仍可用旧 turn 语义，stage 机在 P0-2 接管。
8. `node --test packages/dsh-ai-project/test/*.test.mjs` 全绿；新增覆盖新字段解析、T#### 分配、编号迁移、validator 错误、check 输出、init 目录。不安装依赖。

## 约束

- 只改 `packages/dsh-ai-project/`；不改 source-control、remote-dev。
- 保持 `ctx.fs` 项目世界；不引入 `node:fs` 直写、不新增依赖、不装系统包/浏览器。
- 旧 `task-*` 文件不重命名；`id` 仍是文件身份，`number` 是展示/引用；`turn` 由 stage 推导的兼容层先实现。
- `check` 只读；迁移/补编号必须走版本检查、幂等。
- 不做 SOP 执行、Worker、Evidence Runner、UI；这些在后续 Task。

## 产出物

- `src/model.js` / `src/project.js` / `src/validate.js` / `src/verbs.js` / `index.js` 的最小改动。
- 新 Task 模板、T#### 生成、validator、`/task check` 与迁移入口。
- 测试输出与迁移前后 diff（旧文件只新增/校正 number/stage 等字段）。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->

### 2026-12-14 P0-1 完成

实现：T####/number、旧 Task 幂等迁移、validator、`/task check`、`/task migrate`、init 四目录、start/accept/reject 同步 stage。
验证：`node --test packages/dsh-ai-project/test/*.test.mjs` 84 项全绿；`node --check` 相关文件通过。
提交：`724ad37`（parser/validator/check）、`3f6bd42`（T####/迁移/check），合并 main。
未含：SOP/stage 机、Worker、Evidence Runner、Review UI（P0-2/P1/P2）。
