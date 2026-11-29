# Agent Note: 源代码管理面板去掉提交信息输入框

Status: implemented

## Problem

面板 v2 在标题栏下方保留了 VS Code 式的提交框（textarea + amend 勾选 + 提交按钮）。用户反馈：**团队里几乎没人会在面板里手写 commit message**（提交基本由终端/agent 完成），这个框常驻占掉右栏本就不多的高度，收益极低。用户要求「提交框删掉，这个功能先不要」。

## Decision

1. **删掉客户端提交框**：移除 textarea、amend 勾选、提交按钮及 CTRL/CMD+Enter 提交快捷键，连同 `draft` / `amend` 状态、`commit` 回调、相关字典键（`commit.*`、`error.emptyMessage`）与 CSS（`.dsc-commit` / `.dsc-textarea` / `.dsc-commitActions` / `.dsc-check`）。
2. **保留宿主 `commit` 操作**：`/op` 的 `commit` 分支不动，恢复输入框时客户端可以直接复用；宿主代码不留半成品。
3. **面板语义收窄**：CHANGES（改动展示 + 暂存/放弃）+ COMMITS（提交历史）为全部功能；提交由终端或 agent 完成。
4. 文档 `README.md` / `docs/DETAIL.md`、locale 描述同步为「本版不提供提交信息输入框」。

## Alternatives

- **提交框折叠进「更多操作」菜单**：需要新的输入交互（弹层/对话框），成本高于收益，且用户明确说「先不要」。
- **保留提交框但默认折叠**：仍占标题栏一行，且容易让人以为面板支持提交。
- **连宿主 `commit` 操作一起删**：恢复时要重写宿主侧，且 `/op` 操作族保持完整更稳定；只删 UI 即可。

## Consequences

- 面板只剩两块内容，右侧边栏在窄高度下改动列表与提交历史余量更多。
- 提交能力回退到终端 / agent；`git commit` 后历史会因 HEAD 变化自动刷新（既有懒加载逻辑不变）。
- 暂存、取消暂存、放弃更改、分支切换与同步仍在；客户端不再有 `error.emptyMessage`、`commit.*` 等死键。
- 与 [COMMITS 面板决策](2026-11-29-source-control-commits-pane.md) 并存：那份 note 的版式决策不变，本 note 只收窄提交入口。
