# Agent Note: COMMITS 左侧泳道提交图（圆点同色相连，颜色取 VS Code scmGraph）

Status: implemented

## Problem

用户实见（2026-12-21）：「左侧的点点之间颜色和图不一样，并且图上每个 COMMITS 是连接的」。
当时的 COMMITS 行只有一个统一的蓝色 `.dsc-commitDot`（7px 圆点、opacity .6），没有
连接线、也不分泳道；VS Code 的 Source Control Graph 是彩色泳道 + 每条提交的圆点 +
父子之间的连线（screenshot 的橙/蓝/紫等色来自 `scmGraph.foreground1..5`）。

## Decision

- **Host**：`LOG_FORMAT` 末尾追加 `%P`（`...%D %s %P`，仍 8 段 FIELD）。段位放末尾是
  为兼容：旧客户端按前 7 段解析，subject 不会错位；新客户端 `parseCommitLog` 读
  `parts[7]` 得 `parents: string[]`。`readCommits` 的返回多一个 `parents` 字段；
  `/commit` 详情的 `commit.parents` 早已有。
- **Client：`buildCommitGraph(commits)` 纯布局**（`client.js` 模块闭包内）：
  - `lanes` = `{hash, color}|null`，`hash` 是「下一条预期会遇到的提交」；
  - 当前 commit 在 `lanes` 中找同 hash 的 lane（找不到就取空位/追加新 lane，色取下一个）；
  - 第一父继承当前 lane 的颜色继续往下；额外父（merge）若已有 lane 就回并到它，否则
    在空位/末尾开新 lane，色取下一个；无父则当前 lane 置 null；
  - 每行产出 `{node, nodeColor, before, after, targets}` + `lanes` 最大列数，够画图。
  - **调色板 = VS Code Source Control Graph 的 `scmGraph.foreground1..5`**（来自
    `src/vs/workbench/contrib/scm/browser/scmHistory.ts` 的 colorRegistry）：
    `#FFB000`（橙，首 lane）、`#DC267F`（洋红）、`#994F00`（棕）、`#40B0A6`（青）、
    `#B66DFF`（紫）。同一条 lane 上所有圆点/线段同色；新分叉才取下一个色。旧版统一
    蓝色 `.dsc-commitDot` 删除。
- **Client：`CommitGraph` SVG 组件（每行一个 `.dsc-commitGraph`，26px 高）**：
  lane 间距 12px；`before[j]` 的 lane 画 0→中 或 贯穿 0→H 的竖线；节点圆 `circle`
  r=3.2 用 `nodeColor` 填充；`targets` 里 target==node 画 中→H 竖线，其它 lane 画
  三次贝塞尔 `M xi cy C xi cy+8, xt H-8, xt H` 回并线；线宽 1.4。行 CSS 去掉上下
  padding、min-height 26，使行与行的 SVG 首尾相接成连续竖线。
- **回归测试**：`test/commit-refs.test.mjs` 新增：线性 3 提交 → 3 个 svg、圆 fill 都是
  `#FFB000`、line 数 `[1,2,1]`（上/下连接不断）；merge 场景 → 圆 fill
  `['#FFB000','#FFB000','#DC267F','#FFB000']`（第二 lane 洋红），merge 行与回并行各有
  一条 `path`；真实 `readCommits` 的 `parents` 是父 hash；`commits.test.mjs` 更新
  fixture（8 段）并断言 parents。`node --test test/*.test.mjs` 37 项通过。

## Alternatives

- **用 `git log --graph` 的 ASCII 前缀**：能拿拓扑但要解析 `| / \\ * _` 再转 SVG，且
  颜色/圆点还是自己画；用 `%P` 的经典 lane 算法更小、可离线（测试 harness）验证。
- **所有提交一条线一个颜色**：不满足「颜色和图不一样」「每个 COMMITS 是连接的」；
  merge 会断线。采用多 lane + 5 色循环。
- **按提交轮流换色**：同一 lane 的连线会变花；VS Code 是 lane 持久颜色，按此实现。
- **只画一条贯穿竖线**：对 merge/分叉会画错；用 before/after 的 lane 状态与实际父边。

## Consequences

- COMMITS 左侧现在是彩色的泳道图：线性历史一种颜色（首 lane 橙 `#FFB000`）上下连通；
  有 merge 时岔出第二个颜色（`#DC267F`…）并在父提交处回并；泳道最多 5 色循环。
- `/commits` 响应多了 `parents: string[]`；旧客户端（7 段解析）兼容，旧 host（无
  parents）时客户端当无父处理（图只有节点、无连线）——重启后宿主+客户端一起生效。
- 文档 `DETAIL.md`（提交历史段的图说明、限制从“无分支图形”改为只读泳道图）与
  `README.md` 同步。
- 改的是 `dsh-source-control/client.js` + `src/git.js`：同步到 Windows
  `~/.dsh/plugins-src/dsh-source-control` 再重启（host 也要重启）。
