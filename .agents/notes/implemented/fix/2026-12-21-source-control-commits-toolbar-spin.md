# Agent Note: COMMITS 标题栏动作换成 loading 转圈 + VS Code codicon 图标

Status: implemented

## Problem

用户实见（2026-12-21）：COMMITS 标题栏的刷新 / 获取 / 拉取 / 推送四个图标点下去后，整块
提交记录组件跟着变——获取/拉取/推送走 `runOperation`，`setBusy(true)` 让
`.dsc-root.busy .dsc-main{opacity:.65}` 把整个面板置灰、底部 `dsc-statusBar` 因 notice
出现而挤压列表；刷新没有自己的进行中状态（`reloadCommits` 只是清签名再 `refresh()`）。

随后两轮用户纠正：忙碌反馈要的是**转圈（spinner）**，不是把语义图标自身旋转；并且自绘的
四个图标里 fetch 与 pull 画得一模一样，问有没有常规图标。

## Decision

- 面板新增 `commitsAction` 状态（`'' | 'refresh' | 'fetch' | 'pull' | 'push'`），一个
  `runCommitsAction(action)` 处理四个按钮：
  - 不调用 `setBusy(true)`、不写底部 notice（错误才 `setError`）→ 不加 `.busy` 透明度、
    不出现状态栏占位；`busyRef` 仍用来挡住并发操作；
  - 非 refresh 先 `postOperation({ op: action })`，随后 `refresh()` 重新读 status；
  - 用 `refresh()` 返回的新 status 先写 `commitsSignatureRef`，再显式 `loadCommits(limit)`：
    fetch/push 不改 HEAD，签名不变，不显式加载就看不到新的远端 ref；先写签名则避免
    pull 改 HEAD 后 status effect 再重复跑一次 `git log`；`loadCommits` 保留已有
    `list` 只切 `loading`，所以列表行不会消失/重建。
- 四个按钮的语义图标改用 **VS Code Source Control Graph 工具栏同款 codicon**
  （`extensions/git/package.json`：`git.refresh=$(refresh)`、`git.fetchAll=$(git-fetch)`、
  `git.pullRef=$(repo-pull)`、`git.pushRef=$(repo-push)`）：路径数据放进 `FILLED_ICONS`
  的 `refresh/fetch/pull/push`，旧的手绘 stroke 图标删除（fetch/pull 不再同图）。
- 忙碌时按钮内**换 `loading` codicon** 并让包着它的 `.dsc-toolGlyphSpin` 旋转
  （`@keyframes dsc-tool-spin` 1s linear infinite，`prefers-reduced-motion` 时不动）；
  原语义图标不旋转。该按钮 `aria-busy="true"` 且保持可用；其余三个在动作进行中
  disabled；`props.busy`（其它 git 操作）继续禁用全部。
- 候选预览：`packages/dsh-source-control/docs/toolbar-icon-candidates.png`（Pillow +
  codicon 字体渲染）：第 1 行是 VS Code 同款四件套，第 2 行是 cloud-download /
  download / cloud-upload 通用变体，第 3 行是 loading 忙碌态。
- 回归测试：`test/commit-refs.test.mjs` 的假 React 渲染（种子多一位 `commitsAction`）在
  action=refresh/fetch/pull/push 四种状态断言只有对应按钮带 `dsc-toolGlyphSpin`、
  `aria-busy` 只在该按钮上、其余 disabled，其 path 是 loading 的 `M13.5 8.5…`（不是原
  图标）；`dsc-commitRow` 行数保持；CSS keyframes 存在。`node --test test/*.test.mjs` 31 项通过。

## Alternatives

- **沿用全局 `busy` 只改成图标转圈**：整块面板仍会被 `.busy` 置灰、notice 仍会挤列表，
  不满足“不要整块变动”。
- **旋转原语义图标**：用户明确说不要——要的是 loading 转圈的效果。
- **刷新时清空 `commits.list` 显示 loading 行**：反而让记录组件闪一下，否决。
- **云 / 托盘图标组合**：见预览图第 2 行；没有采用，因 VS Code Graph 工具栏已有一致的
  codicon 套件（`git-fetch` / `repo-pull` / `repo-push`）。

## Consequences

- 点击四个图标：按钮内的图标临时换成 loading 弧线旋转；列表、分区高度、CHANGES 区
  都不动；操作失败才在底部出现错误条。动作结束恢复原 codicon。
- fetch/pull/push 成功后历史会重新读取（含远端 ref 徽章），不再依赖 HEAD/分支是否变化。
- 改的是 `dsh-source-control/client.js`：要同步到 Windows `~/.dsh/plugins-src/dsh-source-control`
  再刷新/重启桌面实例。
