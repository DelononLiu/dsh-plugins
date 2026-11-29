---
id: task-20261130-sequential-task-number
title: Task 增加递增编号（number）
turn: human
created_at: 2026-11-30
---

## 目标

给 `tasks/` 里的 Task 增加一个稳定、递增的编号：每个 Task 有一个从 1 开始的 `number`，新任务永远取当前最大值 +1，已有任务按创建顺序一次性补齐；编号显示为 `#N`，但**不改变现有 `id` 字符串和文件名**（`task-YYYYMMDD-<slug>.md` 仍是文件身份，避免破坏引用与既有会话）。

## 验收契约

1. 每个 Task 的 frontmatter 都有 `number: <正整数>`，全项目唯一；新任务编号严格大于已有最大编号，不复用已关闭/已删除任务的编号。
2. 已有 Task 做一次性补齐：按 `created_at`、再按 `id` 的稳定顺序从 1 编号；写入 `number` 时不改 `title`/`turn`/契约/执行记录等其他内容。
3. `/task`、`/task list`、`/task show` 与 `task_list`/`task_show` 工具都显示 `#N`；单行/8 行预算不被编号破坏。
4. `/task show #N`、`/task show N`、`task_show` 的 `id` 参数接受 `#N`/`N` 并解析到唯一 Task；原有的完整 id、前缀、`-段`、`tasks/<id>.md` 匹配仍可用，歧义仍报错。
5. 连续执行两次 `/task new` 得到连续编号；模拟并发 `new` 时不得产生重复 `number`（至少一方重试或明确报错，不能静默覆盖）。
6. `number` 不参与 `turn` 状态推导，不改 `start`/`accept`/`reject` 的语义；已有 Task 在补齐前后 `turn` 与执行记录不变。
7. `node --test packages/dsh-ai-project/test/*.test.mjs` 全绿；新增覆盖编号分配、补齐、显示、`#N` 解析、重复/并发保护。不安装系统包/浏览器/Playwright/Puppeteer。

## 约束

- 保留 `id` 作为不可变文件身份；`number` 是新增的展示/引用字段，不替换 `id`、不改文件名、不迁移已有文件路径。
- 所有编号写入走现有 `ctx.fs` + Task 的版本检查；不得用 `process.cwd()` 或本地 `node:fs` 绕过项目世界。
- 编号分配必须可重放：同一批文件重复补齐得到相同编号；补齐只补缺失字段，幂等。
- 不引入外部排序/数据库/锁服务；并发保护用现有文件版本冲突重试或显式失败。
- 不要求 UI/看板截图；最终显示由人复核。

## 产出物

- `packages/dsh-ai-project/` 的最小实现：编号分配/补齐、显示、`#N` 解析、并发重试。
- 迁移/补齐的调用入口说明（自动或显式命令，须在验收记录里写明）。
- `node --test packages/dsh-ai-project/test/*.test.mjs` 输出；新增测试清单。
- 现有 `tasks/*.md` 补齐 `number` 后的 diff（不得改动其他字段）。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->
