# dsh-plugins · DSH 插件 monorepo

DSH（DeepSeek Harness）是内核，本仓库只产出自研插件（`packages/`）：能力全部经插件组合扩展，不再维护发行包 profile 模板、agent preset 源与版本锁（2026-11-29 移除）。

## 插件

| 层 | 插件 | 职责 |
| --- | --- | --- |
| UI | dsh-focus-session · dsh-show-me · dsh-ai-desk | 侧栏关注区（置顶 / 活跃 / 标签）· 消息内复杂内容呈现（约定围栏 → 图）· 侧栏「工作台」入口与项目区（项目 → 任务 → 会话） |
| 工作流（业务 app） | dsh-ai-project | `/task` 命令面：用项目文件定义验收契约、派发、判定；状态只在 `tasks/*.md` 的 `turn`，不经过模型，v0 不执行命令 |
| 适配层（执行面） | dsh-remote-dev | WSL / SSH 统一设备模型：设置页「远程开发」、右栏远程文件浏览、常驻 shell 与 `rd_*` 执行工具、Remote SSH 会话模式 |
| 源码管理 | dsh-source-control | VS Code 风格 Source Control 面板：CHANGES 在上、COMMITS 在下（可拖动分区），右侧边栏标签页 + 输入框分支按钮（左侧栏入口已移除） |

## 仓库结构

```
packages/   自研插件（TS 包：dsh-focus-session / dsh-show-me；纯 ESM JS：dsh-remote-dev / dsh-source-control / dsh-ai-project / dsh-ai-desk）
vendored/   社区插件聚合位（当前无成员；见 Vendoring policy）
scripts/    运维与闸门脚本（bootstrap / dsh-profile.sh / dsh-registry.mjs / verify-kernel-upgrade.sh / verify-skills.sh / tests）
docs/       architecture.md（spec，含开放问题 §9）· community-reference.md · research/
.agents/    Agent Notes（一决策一文档）+ Skills（自研流程/检查 skills）
```

## 已移除

- `dsh-quick-nav`（2026-12-20 删除：保留但不加载的顶栏实例导航已退役）
- `profiles/`（发行包 profile 模板）、`presets/`（团队 agent preset 源）、`agent-inst1/`（bootstrap 生成的示例 agent profile）
- 依赖模板版本锁的脚本与测试：`scripts/check-kernel-version.mjs`（`pnpm kernel:check`）、`scripts/release/bump.mjs`、`scripts/tests/profiles-templates.test.mjs`、`kernel-version` / `release` 测试

内核版本不再由仓库模板锁定；各包在 `engines` / `peerDependencies` 里声明兼容范围，安装与升级按实例运行时处理。

## 约定

- 构建 / 测试 / 开发期接入 / 提交规则见 [AGENTS.md](AGENTS.md)
- 架构与决策见 [docs/architecture.md](docs/architecture.md) 与 [.agents/notes/](.agents/notes/)
