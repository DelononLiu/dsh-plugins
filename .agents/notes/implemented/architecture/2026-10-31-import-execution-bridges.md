# Agent Note: 导入两个执行面桥（WSL 桥 + SSH 桥）为 packages/ 成员，暂不启用

Status: implemented

## Problem

WSL 桥与 SSH 桥决定一个会话的「工具世界」是 Linux 还是远程主机（适配 `fs` / `subprocess` / `shell` / `tools` / `systemPrompt` / `terminal` / directory-picker 这些内核 seam）。它们此前在仓库外各自独立开发：

- `~/Code/dsh-wsl-bridge-fork` —— `0.5.0-fork.4`，`TGWgulugu/dsh-wsl-bridge`（上游 0.4.7 基线）的 fork；
- `~/Code/dsh-ssh-bridge` —— `0.1.0`。

代价：版本、变更、测试、发布都不跟发行包走；换一台机器就丢；与 `dsh-console` 的主机/实例模型之间没有共同的版本事实（DSH 的 `~/.ssh/config` 别名、`ssh_mount` 挂载点都只存在于作者本机）。

但两者都**不能马上启用**：包内 `engines.dsh` 要求 `>=0.2.1-rc.2`，而本仓库 profile 基线锁的是 `0.1.7-rc.2`（`profiles/*/dsh.lock.json`）。启用 = 换内核基线，是另一个决策。

## Decision

2026-10-31 用户拍板：**先把代码搞过来，先不启用**。

- **原样导入为 workspace 成员**：`packages/dsh-wsl-bridge`（`0.5.0-fork.4`）、`packages/dsh-ssh-bridge`（`0.1.0`）。版本号保留。
- **同日改名**：WSL 包原名 `dsh-wsl-bridge-fork`，2026-10-31 用户决定**复用上游名** `dsh-wsl-bridge`（本仓库不发布，不存在 npm 发布冲突）。同步改动：目录名、`package.json` 的 name、`index.js` 的 `name`、`client.js` 的 client id、`cordis.patch.yml` 的 bundle 名、路由 `/api/dsh-wsl-bridge/{dirs,home}`、`BACKGROUND_JOB_KIND`、prompt section 名、测试文件名；上游出处类引用（README 安装说明、仓库 URL、CHANGELOG 历史）保持原义。作者本机的 side-by-side 部署脚本（`install-fork.sh` / `use-fork.sh` / `use-upstream.sh` / `rollback-fork.sh`）随同名模型失效，已删除；改用仓库/console 的 profile 机制。
- **保持纯 ESM JavaScript，不转 TS**：两包合计约 1 万行、无构建步骤；转换是独立重构，本次只做行为保持的导入。
- **测试沿用 `node:test`**，不迁移 vitest——同上，迁移是独立工作。SSH 桥的 `test` 脚本从只跑 `foundation.test.mjs` 扩为 `test/*.test.mjs`（14 → 29 条，全绿）；WSL 桥保持单文件（16 条）；合计 45 条进入 `pnpm test`。
- **排除开发产物**：`wsl-bridge-fork.patch`（对已安装 profile 备份做的 57KB 生成 diff）、`dsh-ssh-bridge` 里 Windows 反斜杠命名的挂载测试残留目录；文本行尾统一为 LF（仓库约定，源文件是 CRLF）。
- **不启用**：不写进任何 `profiles/*/dsh.lock.json`，不在 `cordis.patch.yml` 或实例组合里出现（`grep -rn "wsl-bridge\|ssh-bridge" profiles/ presets/ scripts/` 无结果）；`scripts/release/bump.mjs` 只 bump lock 里列出的包，因此也不会 bump 它们。
- **元数据唯一实质改动**：删掉 `dsh-wsl-bridge` 的 `peerDependencies: { "@deepseek-ai/dsh": ">=0.2.1-rc.2" }`。原因：workspace `.npmrc` 是 `auto-install-peers=true`，pnpm 9 会把这个 peer 当作依赖装进 lockfile——实测会拉入整棵 `0.2.1-rc.5` 内核树（`pnpm-lock.yaml` +9621 行），破坏内核单版本纪律。删掉后 lock 只多两个空 importer。兼容性声明仍在 `engines.dsh` 与 `dsh.engines.dsh`（DSH 加载器读取的插件清单字段）；`dsh-ssh-bridge` 本来就没有 `peerDependencies`。
- 两包 README 顶部加「已并入 monorepo / 未启用」说明并链到本 note；正文（上游安装语气、ssh 桥 README 仍是 WSL 桥副本）未改。

## Alternatives

- **现在就启用**（进 master profile）——否决：内核基线 `0.1.7-rc.2` 不满足 `engines.dsh >=0.2.1-rc.2`；先升内核是另一个决策，且会让本次导入无法独立验证。
- **先转 TS / 迁 vitest 再导入**——否决：违反「先把代码搞过来」；10k 行 JS→TS 加测试框架迁移把一次可验证的复制变成一次大重构，失败面与审查面都放大。
- **放 `vendored/` 或仓库外 submodule**——否决：代码是我们自己的（fork + 自研 SSH 桥），不是社区 npm 包，要跟发行包一起演进、一起测试。
- **保留 peerDependencies，用 pnpm-workspace 负向 glob 把两包移出 workspace**——否决：包不再是 workspace 成员，`pnpm -r test` 漏测，与「合并到工程」的目标相悖。
- **全局改 `auto-install-peers=false`**——否决：会重解析既有 lockfile（实测删除 1144 行既有 peer 解析结果），影响面远超本次范围。

## Consequences

- `pnpm install` 只新增两个 importer（4 行）；`pnpm test` 多跑 45 个测试（16 + 29）；`pnpm build` / `pnpm typecheck` 跳过二包（没有 build/typecheck 脚本——纯 JS 无编译步骤，是本仓库「各包统一脚本」约定的**例外**）。
- 分层图上是**适配层（执行面）**：贴内核 seam，不属于 UI/管理/业务；两包之间无跨包依赖。
- 包名与上游 npm 包同名：本仓库不发布，因此无发布冲突；代价是同一 profile 里「本地源码版」与「npm 上游版」只能二选一（同名即同一份），这与「先不启用」一致。
- **启用前置条件**：内核升到 `>=0.2.1-rc.2`（profiles 基线与 `dsh.lock.json` 同步），再把两包写进 profile；届时需按仓库 peer 约定恢复 `peerDependencies`，并处理 pnpm `auto-install-peers` 的拉树问题（可选：在根 `pnpm.overrides` 钉版本，或给二包加 devDependency 钉住内核）。
- 源目录 `~/Code/dsh-wsl-bridge-fork`、`~/Code/dsh-ssh-bridge` 成为历史副本；后续开发以本仓库为准（建议之后删除或改成指向本仓库的说明）。
- 相关：分层与自研边界见 [分层架构](2026-08-21-layered-architecture.md)；内核基线迁移见 [升级必须真正落到目标内核](../fix/2026-10-26-upgrade-must-land-target-kernel.md)；节点/世界模型构想见 [DESIGN-nodes-and-worlds.md](../../../../packages/dsh-ssh-bridge/DESIGN-nodes-and-worlds.md)。
