# Task Operations UI：右侧栏列表 + 单 Task cockpit

## 背景

P2 的 UI 不是任务大屏/看板，而是“操作 Task”的入口。Client 半边用
右侧栏承载一个任务收件箱和单 Task 操作台，聊天保持可见。

## 决策

- 入口：右侧栏 `Tasks` Tab + composer `任务` 按钮；不做 main 全屏看板。
- Host 只读路由 `/api/dsh-ai-project/tasks|task` 返回归一化列表/详情；
  Client 不直接读项目文件。
- 动作不复刻业务：按钮通过 `ctx.remote.commands.execute` 执行
  `/task submit|approve|start|return|close|check|review`，与命令同一语义。
- 列表按 stage 分组，提供 待我 / 执行中 过滤；详情展示 stage rail、
  契约/验收/verify/errors、Task 文件、动作。
- 无独立 Client 状态机；每次动作后重新拉列表/详情。
- v1 UI 不做 evidence/change-map 专属视图；P1/P3 再补。

## 边界

- 只读 Host 路由；写操作全部走 Host 命令。
- 不新增 UI 框架/皮肤；CSS 组件自有。
- 浏览器自验受限时以截图+坐标记录限制。

## 验证

`node --test packages/dsh-ai-project/test/*.test.mjs`：93 项通过
（含 route 列表/详情、示例工程 full stage walk）。
