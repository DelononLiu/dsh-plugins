# Task Schema v2：stage/number/T####/validator/check

## 背景

强治理 Task 需要比 `turn` 更细的流程状态和机械契约。P0-1 先把
schema、编号、迁移和 validator 落地；SOP/Worker/UI 在后续 Task。

## 决策

- `stage` 是权威状态，`turn` 由 stage 推导；旧 Task 无 stage 时按
  `turn + 验收 + 执行记录` 推导兼容 stage。
- 新 Task 使用 `T####-slug.md`；`number` 是展示/引用，`id` 仍是文件身份。
- 旧 `task-*` 文件不重命名；`/task migrate` 幂等补 `number`/`stage`，
  `/task new` 先迁移再分配 max+1。
- validator 只做机械检查：字段、type/stage、验收、verify 格式、
  SOP pin、依赖存在/环、重复 number；不调用 LLM。
- `verify` 用 `A1: <command>` 字符串，避免自定义 YAML 对象解析。
- `check` 只读；specs 存在性通过 `ctx.fs` 检查。

## 边界

- 本提交不含 SOP 执行、Worker、Evidence Runner、UI。
- 受保护路径 hash 只留接口，P0-2 接管。
- 旧 `accept/reject` 仍只改 turn/stage 兼容；stage 机在 P0-2 完成。

## 验证

`node --test packages/dsh-ai-project/test/*.test.mjs`：84 项通过。
覆盖 schema 解析、stage 推导、validator 错误、T####/编号、迁移幂等、
init 目录、check spec 存在性与只读。
