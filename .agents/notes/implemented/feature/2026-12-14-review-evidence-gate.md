# v3 Review/Evidence：br-review 强制执行记录

## 决策

- `task_submit` 是 Agent 的唯一交付动作：executing→br-review，写
  evidence、追加执行记录、通知父会话。
- `review` 输出证据条数；`approve` 在 br-review 要求 records>0，
  否则拒绝。
- `return` 必须带原因，回到同一 continuable Worker。
- `close` 只接受 merged；approve/return/close 仍只由人命令调用。
- 旧 `accept/reject` 只保留兼容，v5 删除。

## 限制

- remote-dev 会话的 verify 仍用 Host `ctx.shell`，不是远端 Runner；
  需 v4 适配。
- approve 的 reviewer/note 目前只写门禁记录标题与时间，没有独立字段。

## 验证

`node --test packages/dsh-ai-project/test/*.test.mjs`：98 项通过。
