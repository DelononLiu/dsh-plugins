# v2 Worker：continuable + task_context/task_submit + 本地 Evidence

## 背景

v1 的 start 仍是 one-shot subagent，任务完成后靠 result 回传；没有固定
上下文、没有可验证 evidence。v2 增加长期 Worker 和提交工具。

## 决策

- `start` 优先 `ctx.subagents.startContinuable`（provider `spawn`），
  Task 的 `session` 记录 childId；没有该能力时回退 one-shot。
- Agent 只用两个新工具：
  - `task_context`：AGENTS.md + Task + specs + SOP + skills 清单，固定、
    只读、不接受任意路径；
  - `task_submit`：只允许 executing；先对比 protected_hash，再跑 `verify`，
    写 `evidence/<id>/verify-<ts>.json`，追加执行记录，stage→br-review，
    父会话收到 `<task_result>`。
- `return` 在 br-review→executing 时用 `ctx.subagents.sendMessage` 把原因
  发回同一 Worker；失败只警告，不回滚 stage。
- `approve`/`close` 仍是人工命令，Agent 没有这些工具。
- v2 的 verify 通过 Host `ctx.shell` 执行；remote-dev 远程 shell 的 Runner
  适配留到 v3（当前 remote 会话会用宿主 shell，限制已知）。

## 验证

`node --test packages/dsh-ai-project/test/*.test.mjs`：97 项通过。
覆盖 continuable 启动、return 恢复、context、submit 成功/失败、证据写盘、
父会话通知、one-shot fallback。
