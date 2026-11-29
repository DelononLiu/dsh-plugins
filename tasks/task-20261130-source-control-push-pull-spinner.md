---
id: task-20261130-source-control-push-pull-spinner
title: Push/Pull 操作时图标按钮显示旋转状态
turn: human
created_at: 2026-11-30
---

## 目标

Source Control 面板的 Push / Pull 现在只把按钮置灰并降低面板透明度，操作中没有明确的进行中反馈。点击 Push 或 Pull 后，让对应图标按钮进入可见的旋转/spinner 状态，操作结束（成功或失败）后恢复原图标。

## 验收契约

1. 点击 Push：Push 按钮立即显示旋转中的加载图标（不是只变灰），Pull 按钮同时不可点击；操作结束后 Push 按钮恢复原 Push 图标。
2. 点击 Pull：Pull 按钮立即显示旋转中的加载图标，Push 按钮同时不可点击；操作结束后 Pull 按钮恢复原 Pull 图标。
3. 操作进行中不能重复点击 Push/Pull 触发第二次请求；结束后两个按钮都恢复可点击。
4. 操作失败时旋转立即停止、原图标恢复，并保留现有错误提示；不能出现一直转、按钮永久禁用或转错按钮。
5. 只影响 Push/Pull；Fetch、Refresh、Stage/Unstage 等现有按钮的行为和外观不变（可以继续沿用现有 busy 禁用逻辑）。
6. `node --check packages/dsh-source-control/client.js` 通过；`node --test packages/dsh-source-control/test/*.test.mjs` 20 项全绿。

## 约束

- 只改 `packages/dsh-source-control/client.js` 的 Client 渲染/样式；不改 Host Git 操作、wire 协议、按钮文案或业务结果。
- 复用现有 `Glyph`/CSS 动画，不新增图标依赖、不引入新包、不换肤；遵循官方按钮的 26×26/14px 图标度量。
- 旋转只在对应操作的 Promise 存续期间存在；不要用固定超时假装加载。
- 不安装系统包/浏览器/Playwright/Puppeteer，不跑 `pnpm install`/`npm install`；仓库已有 `node_modules`。
- 不要求截图或浏览器自验；最终视觉由人复核。

## 产出物

- `packages/dsh-source-control/client.js` 的最小 diff（per-operation 的 sync 状态 + 按钮 spinner 样式）。
- 验证记录：`node --check`、source-control 20 项测试；Push/Pull 成功/失败时旋转启停的代码路径说明。
- 不要求截图；旋转效果由人打开面板复核。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->
