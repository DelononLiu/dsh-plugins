---
id: task-20261129-dsh-plugins
title: 修源代码管理的工作区行DSH-PLUGINS应该左对齐，当前左边有空格
turn: closed
created_at: 2026-11-29
session: session-df5e5280-fdae-4004-98ec-1fc27876bb91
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

### 2026-11-30 工作区根行左对齐

**改动文件**：`packages/dsh-source-control/client.js`（仅 `CSS` 模板字符串，3 处声明，+3 / −2 行）。未改 Host 侧、渲染逻辑、事件/按钮、状态字段；未新增依赖。

```diff
-.dsc-worktrees{display:flex;flex-direction:column;gap:1px;padding-left:16px;max-height:120px;overflow-y:auto}
+.dsc-worktrees{display:flex;flex-direction:column;gap:1px;max-height:120px;overflow-y:auto}
 .dsc-wtRow:focus-visible{outline:1px solid ...}
+.dsc-wtRow:not([data-root="true"]){margin-left:16px;width:auto}
-.dsc-wtRow[data-root="true"]{padding-left:4px;color:...}
+.dsc-wtRow[data-root="true"]{padding-left:0;color:...}
```

- 16px 缩进从列表容器挪到「非根行」自身：根行（`data-root="true"`）不再叠加容器缩进。
- `width:auto` 让非根行在 `flex-direction:column` 的容器里拉伸到与原 `width:100%` 相同的右边界（不产生横向溢出）。
- `::before` / `::after` 连接线与行内 padding 未改。

**左边缘计算**（`.dsc-header` 的 `padding-left:12px` 即面板内容轨；缩进沿 `header → worktrees → wtRow` 累加）

| 元素 | 改前 | 改后 |
| --- | --- | --- |
| 根行（`data-root="true"`）文字 | 12 + 16 + 4 = **32px** | 12 + 0 + 0 = **12px** |
| 非根行文字 / 图标 | 12 + 16 + 12 = 40px | 12 + 16（`margin-left`）+ 12 = 40px（不变） |
| 非根行连接线 / 横枝（在行内 `left:0`） | 12 + 16 + 0 = 28px | 12 + 16 + 0 = 28px（不变） |
| 面板标题行 | 12px | 12px |
| 「更改 / 暂存的更改」section 标题（`.dsc-changesRegion` 8 + `.dsc-sectionHead` 4） | 12px | 12px |

结论：根行文字与「更改」「暂存的更改」标题、面板标题左缘相差 **0px**；非根行绝对几何不变（文字 40px、连接线 28px），根行 12px → 子行 40px 的层级缩进与连接线仍可辨认。

「提交记录」section 头部自带展开箭头，其头部左缘 4px、标题文字 22px —— 这是改动前就有的排版（该头部 `padding:5px 8px` 被后置的 `.dsc-sectionHead{padding:4px 4px}` 覆盖），与工作树行无关，本次未改。若验收要求根行与它严格同轨，需额外调整该 section 头部 padding（会移动与工作树无关的提交区头部，按最小改动未纳入）。

**验证命令与结果**

1. `node --check packages/dsh-source-control/client.js` → 通过（exit 0）。
2. `node --test packages/dsh-source-control/test/*.test.mjs` → tests 20 / pass 20 / fail 0（worktrees、commits、vcs、remote-git 全绿）。
3. CSS 计算（临时 node 脚本，不入库）：从 `client.js` 的 `CSS` 模板解析 `.dsc-header` / `.dsc-worktrees` / `.dsc-wtRow` / `.dsc-wtRow:not([data-root="true"])` / `.dsc-wtRow[data-root="true"]` / `::before` / `.dsc-changesRegion` / `.dsc-sectionHead` 的声明，按层叠（同权重后到者胜）求左边缘。改后输出：root text = 12、non-root text = 40（line 28）、changes title = 12；对 `git show HEAD:packages/dsh-source-control/client.js` 跑到改前：32 / 40 / 12，与手算一致。
4. 未做浏览器/截图自验（任务不要求，环境无浏览器）。视觉最终由人复核：打开 Source Control 面板，`DSH-PLUGINS` 应与「更改」「暂存的更改」标题左缘齐平；有多个 worktree 时子行仍缩进并带连接线。

### 2026-11-30 验收

人工验收通过：根行左侧空格已修，根行与面板标题/无箭头的 section 标题左对齐；非根 worktree 行的 40px 文字/28px 连接线保持不变。「提交记录」标题 22px 是其折叠箭头布局，不属于本次回归。执行记录的 diff 计数已按实际 `+3 / −2` 校正。
