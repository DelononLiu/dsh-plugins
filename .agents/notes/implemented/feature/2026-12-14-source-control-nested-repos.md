# Agent Note: 源码管理识别子目录 / 二级子目录里的 Git 仓库

Status: implemented

## Problem

工作区根不一定是仓库根。用户实见：工作区 `asc-devkit-9.0.0` 的根目录没有 `.git`，
仓库在它下面一到两层（`asc-devkit-9.0.0/<repo>/`、`<a>/<b>/`），面板直接渲染
「不是 Git 仓库」，整块 CHANGES/COMMITS 都没了——但工作区里明明有仓库。

`readStatus` 只做 `git rev-parse --show-toplevel` 一次：失败就 `isRepo:false`，没有别的路径。

## Decision

1. `discoverRepos(cwd, timeoutMs, maxDepth = 2)`：
   - **远端 mount**：`find <remoteRoot> -maxdepth 3 -name .git -prune -print`（走 remote-git 的
     `buildRemoteArgv`，ssh / wsl.exe 同一套），命中项映射回宿主 mount 路径；
   - **本地**：`readdirSync` 有界下钻 2 层，跳过 `node_modules` 与点目录，最多 20 个；
2. `adoptNestedRepo(cwd, timeoutMs)`：**只有一个**候选时才采纳，并 `mkdir -p` 它的镜像目录
   （后续请求用这个路径做 `?cwd=`，`isWorkspacePath` 需要它存在）；
3. `readStatus` / `readBranch` 在「不是仓库」分支先试采纳，成功则返回该仓库的 status，
   并带 `status.adopted = { path, name, relative }`；
4. 客户端的 header 主行在 `adopted` 存在时补一段弱化文字（例如 `vendor/deep`），
   让面板不会看起来像在显示别的项目。

其余面板逻辑不用改：CHANGES / COMMITS / diff / 操作一直用 `status.root` 当 `repo`，
采纳后 `root` 就是那个子目录仓库。

## Alternatives

- **让用户把工作区直接开到仓库目录**：可行但把「工作区＝项目根」这个心智改掉了；
  一个项目里多个子仓库时也没法覆盖。
- **列出所有候选让用户点选**：多仓库场景更完整，但要新增选择器 UI 与状态；本轮先做
  「唯一候选自动采纳」，多个候选保持原来的「不是 Git 仓库」，不猜。
- **靠 `ctx.fs` 列目录**：能同时覆盖本机与 `composite fs`，但 source-control 的 Host 面
  只注入 `webServer`，且远端要走 preset 作用域的 fs；用 `find` 更小、且与已有 remote-git 一致。

## Consequences

- 一层/两层的仓库都能直接出面板；多个候选时**不会**替你挑（避免静默选错项目）。
- 远端发现依赖目标机有 `find`（POSIX 环境都有）；失败就是「没找到」，不抛错。
- 采纳时会在本地建一个空镜像目录（远端工作区），和「打开工作区」的镜像行为一致。
- 测试：新增 `test/nested-repos.test.mjs` 3 项（1 层、2 层 + `status.adopted`、
  `node_modules`/点目录不进入 + 多候选不采纳）。
