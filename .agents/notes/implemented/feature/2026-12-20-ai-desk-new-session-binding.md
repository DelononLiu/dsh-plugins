# ai-desk：未绑定任务点击新建会话并自动绑定

> 后续已按用户澄清改为 [直接进官方新会话界面并预填任务标题](2026-12-20-ai-desk-new-session-draft.md)：自绘弹窗取消，`requestDraftInitialization` 只填草稿、等回车。

## 背景

点击未绑定任务只弹「选择已有会话」，右侧主视图没有会话，因此仍停留在上一个任务的会话，用户无法判断当前 Task 是哪个会话。

## 决策

- 未绑定任务左键：弹出「新建会话」弹窗，不再直接打开已有会话选择器。
- 弹窗可选择工作区（默认当前会话所在工作区）、填写可选提示词；创建后
  `sessions.create → uiWorkspace.openSession → linkSession`，新会话立即打开并绑定。
- 提示词通过 `ctx.sessions.scope(id).conversation.send(prompt)` 发送；留空则只打开新会话。
- 弹窗中的「选择已有会话…」仍可走旧 picker；菜单新增「新建会话并绑定…」。
- 右键菜单：项目/任务/子任务行都打开与 `⋯` 相同菜单（已有实现，补静态回归断言）。

## 验证

`node --test packages/dsh-ai-desk/test/*.test.mjs`：20 项通过
（新增 client-source 断言：右键菜单绑定、create/open/link/提示词路径）。

## 限制

- 真实点击/弹窗仍需 reload dsh-ai-desk 后在 UI 手测；CUA 对 Electron Web 内容点击不可靠。
- 新会话工作区只来自现有 workspace 快照；没有可用工作区时只能选择已有会话。
