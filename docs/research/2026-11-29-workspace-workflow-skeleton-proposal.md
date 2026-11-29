# 评审稿：dsh-plugins 工作流骨架（ai-project 风格，仅根目录）

> 状态：**待评审，未改动任何既有文件**
> 归档（2026-11-29）：**未实施**——根目录暂无 `tasks/`，`AGENTS.md` 也未按本稿拆分；保留为评审记录。
> 范围：只在仓库根加工作流骨架——新建 `tasks/`、把 `AGENTS.md` 收成“只写边界”的四段，其余仓库事实/流程迁到 `docs/repo-guide.md`。
> 明确不做：不移动 `packages/`、`scripts/`、`docs/`、`.agents/`；不改任何插件代码、依赖、构建或 profile；不引入根 `src/` / `tests/`。

## 1. 为什么这样切

`dsh-ai-project` 的目录契约（`AGENTS.md` + `tasks/` + `src/` + `tests/`）面向**单项目**；dsh-plugins 是**插件 monorepo**，代码根是 `packages/`，强行套 `src/`/`tests/` 会重写 pnpm workspace、tsconfig references、客户端构建脚本和 48 处文档引用，收益低、风险高。

所以本次只取 ai-project 中**与 monorepo 兼容**的部分：

1. `AGENTS.md` 只写边界与禁止项（能改哪些、不能碰哪些、验证命令在哪、Task 在哪）。
2. 仓库事实、分层、构建/测试矩阵、提交规则等迁到 `docs/repo-guide.md`，由 AGENTS.md 指向它。
3. 新建根 `tasks/`，作为“当前谁做什么”的队列；与 `.agents/notes`（决策与理由）、`docs/architecture.md` §9（开放问题）分开。

## 2. 改造前后树

**现在**

```
dsh-plugins/
├── AGENTS.md                 # 20 KB，13 节：定位/布局/命令/分层/开发模式/提交规则…
├── docs/architecture.md
├── packages/…                # 6 个插件包
├── scripts/…
├── .agents/{notes,skills}/
└── README.md
```

**改造后（仅根目录变化）**

```
dsh-plugins/
├── AGENTS.md                 # 只保留四段边界（约 60–80 行）
├── docs/
│   ├── repo-guide.md         # 新增：承接原 AGENTS.md 的全部仓库事实/流程
│   └── architecture.md
├── tasks/                    # 新增：工作队列
│   └── task-20261129-workflow-skeleton.md
├── packages/…                # 不动
├── scripts/…                 # 不动
└── .agents/…                 # 不动
```

## 3. AGENTS.md 新正文（草案，供逐字评审）

````markdown
# AGENTS.md

本文件只写边界与禁止项。仓库定位、目录布局、分层纪律、构建/测试矩阵、命名空间、提交规则与 vendoring policy 见 [docs/repo-guide.md](docs/repo-guide.md)，**开工前必读**。

## 能改哪些目录

- `packages/*`：插件源码；按包内 `src/`、`test/`、`docs/DETAIL.md`、`locale/` 改动。`lib/`、`dist/`、`*.tsbuildinfo` 是生成物，构建会生成，不手改。
- `scripts/*`：仓库运维与闸门脚本；改动后跑 `scripts/tests/` 对应测试。
- `docs/*`、`.agents/notes/*`、`.agents/skills/*`：文档、决策与 skill；与实现同一提交更新。
- `.worktree/*`：允许为功能开 worktree，但不提交（已在 `.gitignore`）。
- `tasks/*`：Task 的契约与状态由人通过 `/task` 修改；Agent 完成被派发的 Task 后，只把 frontmatter 的 `turn` 从 `agent` 改回 `human`，并在该 Task 的 `## 执行记录` 追加记录，不改其余内容。
- 新增/删除插件包、改 `pnpm-workspace.yaml` / `tsconfig.host.json` / 根 `package.json` / 提交规则：先建 Task 并经人 `claim`，不直接动。

## 不能碰哪些

- `AGENTS.md`：只由人修改。
- `tasks/*` 的契约、验收、约束、产出物与 `turn`（Agent 只有上述交回例外）。
- `node_modules/`、`lib/`、`dist/`、`*.tsbuildinfo`、`__pycache__/`：生成物，不手改、不提交。
- `~/.dsh*` 实例目录、profile、`cordis.patch.yml`、credentials：仓库外，不读写。
- **3080 常驻 GUI/管理端**：不 stop/restart、不改 `~/.dsh/profiles/web`（会断开当前会话）。
- 项目根之外的路径；破坏性 git（`push --force`、`reset --hard`、删除未合并分支）；未核实 license 的依赖。

## 验证命令在哪

- 全仓：`pnpm test`；类型：`pnpm typecheck`；构建：`pnpm build`。
- 单包：`pnpm --filter <package> test`（纯 ESM JS 包用 `node --test`，TS 包用 vitest）。
- 内核升级：`scripts/verify-kernel-upgrade.sh`；skills：`scripts/verify-skills.sh`。
- 只修本 Task 引入的失败；与本 Task 无关的既有失败记录到执行记录/评审意见，不顺手改。
- 提交前完整自检、测试环境矩阵（web2/web3/web4/daemon）与客户端构建见 [docs/repo-guide.md](docs/repo-guide.md)「开发模式」「提交规则」。

## Task 在哪

- `tasks/*.md`，一个 Task 一个文件，扁平；状态只看 frontmatter 的 `turn`（`human` / `agent` / `closed`）。
- 命令：`/task`、`/task next`、`/task new <标题>`、`/task show <id>`、`/task start <id>`、`/task accept <id>`、`/task reject <id> <原因>`。
- 队列边界：`tasks/` 是**当前工作**；决策与理由写 `.agents/notes/`；开放问题写 `docs/architecture.md` §9。
- **本仓库当前在 remote-dev 挂载工作区时 `/task` v0 会拒绝**（临时能力护栏，不是架构结论）；根因与修复方向见 repo-guide §13「层级与 fs seam」。
````

> 评审点：四条边界是否够用、是否要把“3080 禁令”“构建产物”“root 配置需 Task”保留在这里；如果希望 AGENTS.md 更短，可把 `packages/*` 的路径细节也移入 repo-guide，只留“按包内约定改”。

## 4. 原 AGENTS.md 内容去向

`docs/repo-guide.md` 以**现有 AGENTS.md 全文为底**，只做标题/链接适配，不删事实：

| 原 AGENTS.md 节 | 新位置 | 处理 |
| --- | --- | --- |
| 仓库定位 | repo-guide §1 | 原文 |
| 仓库布局 | repo-guide §2 | 加 `tasks/` 一行 |
| 命令 | repo-guide §3 | 原文 |
| 分层与依赖纪律 | repo-guide §4 | 原文（architecture.md 仍为深度说明） |
| 命名空间 | repo-guide §5 | 原文 |
| 开发模式 | repo-guide §6 | 原文；含测试环境矩阵、client 构建、3080 禁令 |
| 插件包形态 | repo-guide §7 | 原文 |
| 开发流程（worktree） | repo-guide §8 | 原文 |
| 派发编辑型 subagent | repo-guide §9 | 原文 |
| 提交规则 | repo-guide §10 | 原文 |
| 编辑这些指令 | repo-guide §11 | 改为“维护 AGENTS.md 与 repo-guide 两份文档”的规则 |
| Vendoring policy | repo-guide §12 | 原文 |
| — | repo-guide §13 | 新增：工作流队列（tasks/ vs notes vs §9、`/task`）与「层级与 fs seam」——明确 ai-project 不应检测 remote-dev，修复方向是 `ctx.fs` + remote-dev mount provider |

**需要改指 repo-guide 的“具体段落”引用**（泛泛“见 AGENTS.md”的不动）：

- `vendored/README.md`：`AGENTS.md「Vendoring policy」`
- `docs/architecture.md`：`AGENTS.md「测试环境」段`、`AGENTS.md policy`、开头“现行约定以 AGENTS.md…”
- `docs/research/2026-09-03-dsh-alpha5-controller-pattern.md`：`AGENTS.md「client 构建」段`
- `scripts/dsh-profile.sh`：两处 `AGENTS.md「测试环境」`
- `scripts/verify-kernel-upgrade.sh`：`3080 禁令，见 AGENTS.md`（AGENTS 仍保留该禁令，可不改）
- `.agents/skills/`：`dsh-component-hardening`、`dsh-kernel-upgrade`、`dsh-subagent-model-test`、`grilling`、`dsh-pre-push-checks`、`dsh-prose-standard`、`diagnosing-bugs`
- `.agents/notes/`：`2026-08-23-vendoring-npm-unified`、`2026-08-21-worktree-development`、`2026-08-21-commit-rules`、`2026-09-26-dsh-profile-official-web-launch-form`、`2026-11-29-source-control-worktrees`、`2026-08-21-contracts-and-console-ui`
- `README.md`“约定”段：补 `docs/repo-guide.md` 链接

> 原则：**只改“具体段名”引用**；泛泛的“读 AGENTS.md”保留，因为 AGENTS.md 仍存在且现在是入口。改完跑 `scripts/verify-skills.sh`。

## 5. `tasks/` 设计

### 边界

- `tasks/` = 当前工作队列：一个 Task 一个 md，扁平，`turn` 是唯一状态。
- `.agents/notes/` = 已拍板的决策与理由（一决策一文档）。
- `docs/architecture.md` §9 = 未决问题/下一阶段设计。
- 三者不互相复制；Task 关闭后保留作审计，不搬运到 notes。

### 初始内容（二选一，推荐 A）

**A. 一个真实的骨架 Task**（推荐，能立刻验证格式与 `/task` 工作流）

`tasks/task-20261129-workflow-skeleton.md`：

```markdown
---
id: task-20261129-workflow-skeleton
title: 把 dsh-plugins 根目录改成 ai-project 工作流骨架
turn: human
priority: P1
created_at: 2026-11-29
---

## 目标
AGENTS.md 只写边界，仓库事实/流程迁到 docs/repo-guide.md，新增 tasks/ 队列；不动 packages/scripts。

## 验收契约
1. AGENTS.md 恰好四个二级标题：能改哪些目录 / 不能碰哪些 / 验证命令在哪 / Task 在哪（判定：grep）
2. docs/repo-guide.md 承接原 AGENTS.md 全部 13 节，且无事实丢失（判定：逐节对照）
3. tasks/ 下该 Task 可被解析：id / turn: human / 验收 ≥ 1（判定：node 读 frontmatter）
4. 所有“具体段名”引用已从 AGENTS.md 改指 repo-guide（判定：grep 旧段名）
5. `scripts/verify-skills.sh` 通过；docs 改动不新增测试失败（判定：对比基线）

## 约束
- 不移动 packages/、scripts/、docs/、.agents/ 既有文件（只新增/改文档）
- 不改插件代码、依赖、构建、profile

## 产出物
- AGENTS.md
- docs/repo-guide.md
- tasks/task-20261129-workflow-skeleton.md

## 执行记录
<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->
```

**B. 空队列**：只放 `tasks/.gitkeep`，第一个 Task 由人以后 `/task new` 创建。适合“先只搭结构”。

## 6. 先纠正层级：拒绝是临时护栏，不是设计结论

`dsh-ai-project` 是**工作流/业务层**，`dsh-remote-dev` 是**执行面适配层**，两者本来就不该互相知道。v0 里出现“ai-project 检测 `.dsh-remote-dev` 并拒绝”是层级污染，必须说清根因和正确修复方向。

### 6.1 根因

- ai-project 按设计稿用 Host 的 `node:fs` 直写项目根；
- 命令 handler 跑在 Host；remote-dev 适配的是**会话工具 / preset**（`bash`、`read`、`write`、`edit`、`grep`、`glob`、`workspaceFiles`、终端），**没有**把全局 `ctx.fs` 换成 remote provider；
- 所以对 remote-dev 挂载 cwd，Host `node:fs` 写的是本地空镜像——数据会静默消失；
- v0 选择“检测 marker 并报错”是**防丢数据的临时护栏**，不是“remote 工作区不该支持”的架构结论。

### 6.2 正确依赖方向

```
dsh-ai-project（工作流） ──► 会话语义的项目文件服务 ◄── dsh-remote-dev（执行面）
```

- ai-project 只依赖一个能按会话解析执行世界的文件 API：resolve / stat / listDir / readText / writeText / version + 原子替换；
- local 与 remote 各自实现；ai-project 里不出现 `.dsh-remote-dev`、不 import remote-dev；
- 内核 0.2.2 的 `ctx.fs` 已经是这个方向的接口（`FsTarget` 不透明、`contains`、version guard），但它当前是**全局单执行世界**；remote-dev 没有提供 mount 路径的 provider，所以 ai-project 现在没有可用的 remote 实现。

### 6.3 更强的目标：把“会话执行世界”做成一等概念

只给 remote-dev 加一个 mount fs 路由，仍然只是“按路径打补丁”。更彻底、也更符合 remote-dev 现有设备模型的做法是：

```
一个会话 = 一个执行世界（world）
  ├─ local world：本机 fs / shell / tools
  └─ remote world：某设备（协议只是 transport 字段：SSH / WSL / 以后其他）
       ├─ scoped fs   （隔离的 ctx.fs，读写远端）
       ├─ scoped shell（隔离的 ctx.shell，命令跑远端）
       └─ scoped tools（现有 world.js 的 bash/read/write/...）
```

关键点：

- world 绑定在**会话（agent scope）**上，而不是绑定在某个工具的路径判断上；打开一个远程会话，会话的所有执行面服务都在远端世界。
- 协议（SSH/WSL/未来其他）只存在于 remote-dev 的 transport/device 层；上层（包括 ai-project）不出现 `ssh` / `wsl` / `.dsh-remote-dev` 分支。
- 实现方式优先考虑 **composite fs bridge**：remote-dev 在全局 `ctx.fs` 上按 mount 路径/target 路由到远端，其它路径委托本地；DSH 的 preset 是 standing/shared，per-agent `ctx.isolate('fs')` 不是自然 seam（详见 [session world 提案](2026-11-29-remote-dev-session-world-proposal.md)）。
- ai-project 只写 `ctx.fs`（不区分世界），本地/远程无感；marker 检测和拒绝全部删除。

这条路需要先确认三件事，不是纯 remote-dev 包内改动：

1. **fs 契约**：composite fs 必须完整实现 `FileSystem` 的 target 语义（version、contains、fileUrl、processPath），并保证本地路径逐字节不变。
2. **cwd 语义**：`session.header.cwd` 仍是宿主 mount 路径；composite fs 以它为“世界入口”解析，所有读写走 target 路由，不再让消费者拿 cwd 直接 `node:fs`。
3. **其他宿主侧消费者**：文件面板、终端、LSP、附件、skills 不能一次全迁；但新代码（ai-project）必须走 `ctx.fs`，不再制造第二个特判。

### 6.4 修复顺序（建议作为前置 Task，而不是本次骨架）

1. **设计先行**：session world 的 composite fs 设计见 [remote-dev session world 提案](2026-11-29-remote-dev-session-world-proposal.md)；本提案不替它做决定。
2. **remote-dev Phase A/B**：装 composite fs bridge，先只读（stat/list/read）再写（write/edit + version + 原子替换）。
3. **ai-project 切换**：`node:fs` → `ctx.fs`；本地会话行为不变。
4. **删除护栏**：移除 `.dsh-remote-dev` / `.dsh-ssh` 检测与拒绝；在 1–3 完成前保留并标注 `temporary capability guard`。
5. **后续**：shell/LSP/文件面板等宿主侧消费者按需迁到 world 服务；协议只加 transport。

### 6.5 对本次骨架的影响

- 骨架照建；但**本会话里 `/task` 仍不可用**（remote-dev 挂载镜像），直到 6.4 的 1–3 完成。
- 临时可手动维护 `tasks/`；UNC root 只是逃生口——`root` 是 profile 级配置，会把所有会话钉到同一个仓库，不是目标架构。
- 建议新增后续 Task `task-20261129-ai-project-fs-seam`（本次不建，等骨架落地后由人 `new`）：验收 = ai-project 不再含 remote-dev 标记检测、通过 `ctx.fs` 读写、remote-dev 的 mount provider 让 `/task` 在远程会话可用。

## 7. 迁移步骤（批准后执行）

1. 开分支/工作树：
   ```sh
   git worktree add .worktree/feat-workflow-skeleton -b feat/workflow-skeleton
   ```
2. `git mv AGENTS.md docs/repo-guide.md`。
3. 按 §3 写入新 `AGENTS.md`；按 §4 调整 `repo-guide.md` 标题、开头、`tasks/` 布局行、§11/§13。
4. 按 §5-A 写 `tasks/task-20261129-workflow-skeleton.md`（或 §5-B 的 `.gitkeep`）。
5. 按 §4 清单改具体段名引用；`README.md`“约定”补 repo-guide 链接。
6. 验证（§8），`git diff --check`，`scripts/verify-skills.sh`。
7. 提交：`docs(workflow): 根目录加 ai-project 工作流骨架`；评审后 `git merge --no-ff`，删除 worktree。
8. 不改 `pnpm-lock.yaml`、不跑 `pnpm install`（无依赖变化）。

## 8. 验证清单

```sh
# AGENTS.md 恰好四个二级标题
grep -c '^## ' AGENTS.md            # 期望 4

# repo-guide 承接原 13 节（标题名对照）
grep -n '^## ' docs/repo-guide.md

# 不再有“AGENTS.md「某段」”这类具体段名引用
grep -rn 'AGENTS\.md「' --include='*.md' --include='*.sh' --include='*.mjs' . | grep -v node_modules

# skills 自身闸门
bash scripts/verify-skills.sh

# 文档空白/行尾
git diff --check

# 代码零改动：基线对比（可选；本次只改文档）
git diff --stat
```

- `pnpm test` 本次不受影响；如需跑，以“与基线相比无新增失败”为准（当前全仓有 `dsh-quick-nav` 的既有失败）。
- 反向验证：`git diff -- docs packages scripts` 只应有 AGENTS/repo-guide/README/引用注释的文档改动。

## 9. 风险与取舍

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| **AGENTS.md 迁走后 agent 默认上下文变薄** | DSH 只自动加载 AGENTS.md；repo-guide 需主动读，可能漏掉 worktree/3080/peer 闸门等硬约束 | AGENTS.md 保留最硬的禁止项与“开工前必读”指针；skills 读取清单补 repo-guide；必要时把 repo-guide 的“分层/测试矩阵”压成 5 行摘要放回 AGENTS |
| 48 处 AGENTS.md 引用漂移 | 具体段名引用指向已不存在的段落 | 只改具体段名引用（§4 清单），跑 skills 闸门与 grep |
| tasks/ 与 notes/§9 职责混淆 | 同一问题三处记录 | AGENTS.md「Task 在哪」明确三者边界；note 模板与 task 模板各司其职 |
| `/task` 在当前 remote 会话不可用 | 骨架建了但命令报错 | §6：这是 ai-project 用 `node:fs` + 检测 remote-dev 的层级污染；目标修复 = 会话级执行世界（agent-scoped scoped fs/shell）+ ai-project 走 `agent.ctx.fs`；之前先手动维护 |
| 单项目契约 vs monorepo | 不建根 `src/`/`tests/`，与 ai-project 字面契约不同 | 本次范围明确；如要字面四目录，另开迁移提案（改 pnpm workspace/tsconfig/脚本，成本高） |
| 空 tasks/ 不被 git 跟踪 | 目录消失 | 选 §5-A 放真实 Task；选 B 用 `.gitkeep` |

## 10. 请拍板

1. **AGENTS.md 拆分**：批准把全文迁到 `docs/repo-guide.md`，AGENTS.md 只留四段 + 指针？（若不同意，退化为“只加 tasks/”，AGENTS.md 不动。）
2. **初始队列**：§5-A 一个真实骨架 Task，还是 §5-B 空 `.gitkeep`？
3. **`/task` 落地**：是否先把“会话执行世界”（§6.3）立为独立 architecture 设计 + remote-dev scoped fs 试点，再谈 `/task` 在远程会话可用？还是本次先只建骨架、`/task` 暂手动？
4. **机械闸门**：是否加一个很小的 `scripts/tests/workflow-skeleton.test.mjs`（断言 AGENTS 四段、repo-guide 存在、tasks/ 可解析）？建议加，符合“机械闸门 > 文档自觉”，但它会让本次从纯文档变成带测试的改动。
5. **AGENTS.md 的硬约束**：§3 草案里保留 3080/构建产物/root 配置需 Task 三组禁止项，是否够？还要加/删什么？
