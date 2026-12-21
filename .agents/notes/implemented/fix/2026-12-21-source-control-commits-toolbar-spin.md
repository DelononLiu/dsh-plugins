# Agent Note: COMMITS 标题栏动作只转被点的图标，不整块变 busy

Status: implemented

## Problem

用户实见（2026-12-21）：COMMITS 标题栏的刷新 / 获取 / 拉取 / 推送四个图标点下去后，整块
提交记录组件跟着变——获取/拉取/推送走 `runOperation`，`setBusy(true)` 让
`.dsc-root.busy .dsc-main{opacity:.65}` 把整个面板置灰、底部 `dsc-statusBar` 因 notice
出现而挤压列表；刷新没有自己的进行中状态（`reloadCommits` 只是清签名再 `refresh()`）。
用户要求：点击时只是那枚图标出现旋转（“刷新的效果”），提交记录保持原样。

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
- `CommitsSection` 用 `toolButton(name, labelKey, run)` 统一渲染四个按钮：`Glyph` 外包
  `.dsc-toolGlyph`；`action === name` 时加 `.dsc-toolGlyphSpin`
  （`@keyframes dsc-tool-spin` 1s linear infinite，`prefers-reduced-motion` 时不动），
  该按钮 `aria-busy="true"` 且保持可用；其余三个在动作进行中 disabled；`props.busy`
  （其它 git 操作）继续禁用全部。
- 回归测试：`test/commit-refs.test.mjs` 的 react 假渲染（种子多一位 `commitsAction`）在
  action=refresh/fetch/pull/push 四种状态断言只有对应按钮带 `dsc-toolGlyphSpin`、
  `aria-busy` 只在该按钮上、其余 disabled，而 `dsc-commitRow` 行数保持；并断言
  CSS keyframes 存在。`node --test test/*.test.mjs` 31 项通过。

## Alternatives

- **沿用全局 `busy` 只改成图标转圈**：整块面板仍会被 `.busy` 置灰、notice 仍会挤列表，
  不满足“不要整块变动”。
- **刷新时清空 `commits.list` 显示 loading 行**：反而让记录组件闪一下，否决。
- **轮询 `commits.loading` 当转圈**：fetch/push 不改 HEAD 时不会触发加载，且无法区分
  哪个按钮是用户点的；改用显式 action 状态。

## Consequences

- 点击四个图标：只有被点的图标旋转，按钮保持可读（不透明度不变），列表、分区高度、
  CHANGES 区都不动；操作失败才在底部出现错误条。动作结束图标停止旋转。
- fetch/pull/push 成功后历史会重新读取（含远端 ref 徽章），不再依赖 HEAD/分支是否变化。
- 改的是 `dsh-source-control/client.js`：要同步到 Windows `~/.dsh/plugins-src/dsh-source-control`
  再刷新/重启桌面实例。
