---
id: task-20261129-dsh-plugins
title: 修源代码管理的工作区行DSH-PLUGINS应该左对齐，当前左边有空格
turn: human
created_at: 2026-11-29
---

## 目标

修 Source Control 面板的工作区根行：`DSH-PLUGINS` 当前被 `.dsc-worktrees` 的左侧缩进叠加 `.dsc-wtRow[data-root]` 的 padding 推右，左侧出现明显空格；让根行左对齐到面板内容边缘，同时保留非根 worktree 行的树形缩进与连接线。

## 验收契约

1. `packages/dsh-source-control/client.js` 的 CSS 中，根 worktree 行（`data-root="true"`）不再叠加 `.dsc-worktrees` 的 16px 左侧缩进；按 CSS 计算，根行文字左边缘与「更改」「提交记录」等 section 标题左边缘相差 ≤4px（以样式计算/人工复核为准，不要求浏览器自动化）。
2. 多 worktree 时非根行仍保持原有树形缩进（约 16px）和连接线，根行与非根行的层级关系仍可辨认。
3. `node --check packages/dsh-source-control/client.js` 通过；`node --test packages/dsh-source-control/test/*.test.mjs` 全绿。
4. 不改变 Git 状态读取、worktree 选择/切换、按钮行为；不新增依赖；不改 Host 侧。

## 约束

- 只动 Source Control 的 Client CSS/渲染，遵循仓库「UI 抄官方组件」约定；不做换肤、不引第三方 UI。
- **禁止安装任何依赖**：不跑 `dnf`/`apt`/`yum`/`conda`，不装浏览器/Playwright/Puppeteer，不跑 `pnpm install`/`npm install`。仓库已有 `node_modules`，只跑上面的 `node --check` 和 `node --test`。
- **不要求截图或浏览器自验**。没有浏览器就直接说明，视觉对齐由人复核；不要为验证 UI 去补系统库。
- 不改 `src/` 的 Host Git 逻辑；不引入新状态或新的 worktree 数据字段。
- 修改保持最小，避免影响其他 panel 的 padding/树形缩进。

## 产出物

- `packages/dsh-source-control/client.js` 的最小 diff。
- 验证记录：`node --check`、`node --test packages/dsh-source-control/test/*.test.mjs` 输出；CSS 左边缘计算/说明。
- 不要求截图；需要时由人做最终视觉复核。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->
