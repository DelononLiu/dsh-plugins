---
id: task-20261130-command-card-expanded
title: 命令结果卡片默认展开（/task、/task_list、/task_show）
turn: human
created_at: 2026-11-30
---

## 目标

当前 `/task`、`/task_list`、`/task_show` 的多行结果在聊天里默认折叠，必须点一下才能看内容；把这三个命令的结果卡片改为**首次渲染即展开**，同时保留用户手动折叠、以及单行命令的内联展示。

## 验收契约

1. 执行 `/task`、`/task_list`、`/task_show` 后，只要结果含多行文本，卡片在首次出现时就是展开状态，不需要点击。
2. 单行命令结果仍按现有内联方式显示；其他命令（非这三个）的命令卡行为不变。
3. 展开/折叠按钮仍可用；折叠后再次展开正常，不出现重复卡片或内容错位。
4. 命令结果文本本身不变，不调用模型、不重写输出；本地会话与 remote-dev 会话表现一致。
5. 客户端实现能构建/加载：`node --check`（或对应 client 构建）通过；`node --test packages/dsh-ai-project/test/*.test.mjs` 仍全绿。

## 约束

- 只改 Client 命令卡呈现；不改 `/task` 的业务输出、Task 文件格式或 Host 派发逻辑。
- 优先用 Client 的 `conversation.chat.commandview` 按命令名注册专用视图（只覆盖 `task`/`task_list`/`task_show`），不改内核通用 `GenericCommandCard` 的全局默认。
- 视觉沿用官方 `GenericCommandCard`/`DisclosureRow` 的既有样式，不换肤、不新建近似组件。
- 不安装系统包/浏览器/Playwright/Puppeteer，不跑 `pnpm install`/`npm install`；仓库已有 `node_modules`。
- 不要求截图或浏览器自验；最终视觉效果由人复核。

## 产出物

- Client 半边的最小改动（通常是 `client.js` / `lib/client.js` + `package.json` 的 `dsh.client` 声明/构建接线）。
- 命令卡默认展开的实现说明，以及折叠/展开与单行/其他命令不受影响的验证记录。
- `node --check`（或 client 构建）与 ai-project 测试输出；不要求截图。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->
