# Agent Note: 移除发行包模板、preset 源与示例 agent profile

Status: implemented

## Problem

仓库同时维护两种形态：

- `packages/`：插件 monorepo（能力经插件扩展）；
- `profiles/`（master/dev/explorer/minimal 四套发行包模板 + `dsh.lock.json` 版本锁）、`presets/`（团队 agent preset 源）、`agent-inst1/`（bootstrap 生成的示例 agent profile）。

实际使用中模板/preset 几乎不再被用到：实例都由各自 `DSH_HOME` 维护（`dsh-profile.sh` 读实例自己的 `profiles/<实例名>/`），新增能力统一走 `packages/` 插件。继续保留模板还需要同步版本锁、模板启用清单与内核检测脚本，维护成本与实际收益不匹配（用户 2026-11-29 明确要求删除，核心走 packages）。

## Decision

1. **删除三个目录**：`profiles/`、`presets/`、`agent-inst1/`（后者本来就是 bootstrap 产物，命中 `.gitignore` 的 `agent-*/`，只是本地残留）。
2. **删除依赖模板/版本锁的脚本与测试**：
   - `scripts/check-kernel-version.mjs` + `scripts/tests/kernel-version.test.mjs`，以及根 `package.json` 的 `kernel:check` 脚本（基线权威源就是模板锁，锁没了闸门无输入）；
   - `scripts/release/bump.mjs` + `scripts/tests/release.test.mjs`（版本矩阵 bump 只认 `dsh.lock.json`）与空的 `scripts/release/` 占位；
   - `scripts/tests/profiles-templates.test.mjs`（模板启用清单闸门）。
3. **文档收敛为「插件 monorepo」**：
   - `AGENTS.md`：定位改为插件 monorepo（能力经 `packages/` 插件扩展、不再维护模板/preset/版本锁）；布局删除 profiles/presets 两行、重写 packages/scripts 描述；命令删除 `pnpm kernel:check`；
   - `README.md`：按当前 5 个插件重写（插件表、仓库结构、已移除清单）；
   - `docs/architecture.md`：顶部加 2026-11-29 整理说明，§4「版本矩阵」标注已移除、Profile 矩阵与版本锁条目标注删除/作废，其余发行包时代内容保留为历史存档；
   - 4 个 skills（grilling / dsh-pre-push-checks / dsh-kernel-upgrade / dsh-subagent-model-test）里读仓库模板与锁的命令，改成读实例 home 或各包 `package.json` 的声明。
4. **实例运行配置不受影响**：`~/.dsh*/profiles/<实例名>/` 是运行时布局，`scripts/dsh-profile.sh`、`dsh-registry.mjs`、`verify-kernel-upgrade.sh` 照旧；本次只删仓库里的模板副本。

## Alternatives

- **模板留档不删（docs/ 或 archive/ 分支）**：git 历史已经完整保留；仓库内留副本只会继续吸引人同步锁与启用清单。
- **保留脚本但读不到锁时报错**：等于留一个「必然失败」的闸门，比删除更容易误导。
- **改造 `bump.mjs` 为直接 bump `packages/*/package.json`**：那是新功能（且 bump 策略未定），不属于本次整理；需要时另立 note 实现。
- **保留 agent-inst1 作为示例**：它与 `scripts/bootstrap/agent.mjs` 的生成物重复，且生成物本来就被 gitignore。

## Consequences

- 内核兼容范围改由各包 `package.json` 的 `engines.dsh` / `peerDependencies` 声明；仓库不再有「发行包版本锁」这一层，也没有 `pnpm kernel:check` 闸门（内核升级按 [dsh-kernel-upgrade skill](../../../skills/dsh-kernel-upgrade/SKILL.md) / `scripts/verify-kernel-upgrade.sh` 的实例级流程走）。
- preset 不再有仓库源：需要时直接铺到目标实例的 `$DSH_HOME/.agent-presets/<id>/`。
- 被取代的决策记录保留为历史并交叉链接：[distro-version-mechanism](../process/2026-08-21-distro-version-mechanism.md)、[kernel-version-detection](../feature/2026-10-01-kernel-version-detection.md)、[bootstrap-release-scripts](../process/2026-08-21-bootstrap-release-scripts.md)。
- 验证：skills 闸门 `bash scripts/verify-skills.sh` 全部通过；剩余脚本自测 `node --test scripts/tests/*.test.mjs` 13 项通过（bootstrap / dsh-profile / registry）；`scripts/tests` 不再引用已删文件。
