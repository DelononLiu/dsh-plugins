# Stage 状态机 + bugfix@1 SOP + 人工 gate

## 背景

P0-1 只有 schema/check；P0-2 把 stage 变成可执行的 SOP 流程，禁止跳步，
并给人侧提供 submit/review/approve/return/close。

## 决策

- `stage` 权威，`turn` 推导；旧 task 通过 `/task migrate` 补 stage。
- `sops/<name>/<version>.json` 版本化；Task 用 `sop: bugfix@1` 绑定。
- 合法边：draft→spec-review→ready→executing→evidence→br-review→merged→closed；
  return 只回退相邻节点；approve 只在 spec-review/br-review。
- `start` 记录 specs/sops/skills 的 sha256 基线 `protected_hash`；
  br approve 前重算，变化直接拒绝。
- `submit`/`approve` 先跑机械 check；不通过不写 stage。
- `review` 只读，输出契约/保护路径/SOP/门禁动作清单。
- 旧 accept/reject 保留为兼容命令，但新流程使用 approve/return/close。

## 边界

- 不接 continuable Worker、不执行 verify、不做 Evidence Runner（P1）。
- 不做 UI（P2）。
- SOP 文件先固定 bugfix schema；动态 SOP 编辑留后续。

## 验证

`node --test packages/dsh-ai-project/test/*.test.mjs`：90 项通过。
覆盖 stage 行走、非法边、return、protected diff、SOP 不存在、旧 Task start。
