# 强治理型 AI 原生工程：dsh-ai-project 使用协议 v1（提议）

> 2026-12-14。用户已确认五条方向：`stage` 为权威状态、命令统一、Agent 只拿固定上下文、Evidence 由 Runner/CI 验证、先命令闭环后 UI。本文把“怎么用”定成协议；实现拆到 `tasks/` 的 P0/P1。

## 一句话

Plugin 是 **Task 治理控制面**：管 Task/Spec/SOP/Skill/Evidence 的文件契约、Stage 状态机、门禁、评审工作台和指标；代码生成、测试执行、结构图生成都是可替换 Worker 的职责。

## 1. 角色与权限

| 角色 | 能做 | 不能做 |
|---|---|---|
| 人 | 定义 Task/Spec、Spec 评审、BR 评审、approve/return/close、改 SOP 版本 | 手改 stage、替 Agent 写执行记录 |
| Task Agent | 读固定上下文、改 src/tests、跑/收集 evidence、`task_submit` | approve、改 specs/sops/skills、改 stage |
| Plugin | 校验、stage 迁移、派发 Worker、验证 evidence、通知、指标 | 用 LLM 判断契约好坏、自动 merge |
| SOP/Spec/Skill 作者 | 人维护版本化文件；Agent 只读 | Agent 原地改受保护资产 |
| Runner/CI | 执行 verify、记录命令/exit/hash/commit | 替人做 BR 判断 |

## 2. Stage 状态机

`stage` 是唯一权威状态；`turn` 由 stage 推导，仅兼容旧界面。

```
draft → spec-review → ready → executing → evidence → br-review → merged → closed
          ↑ return            ↑ return              ↑ return
```

| Stage | 人 | Agent | 退出条件 |
|---|---|---|---|
| draft | 写契约/Spec/Verify | — | `check` 通过 |
| spec-review | 审契约 | — | `approve` → ready；`return` → draft |
| ready | `start` | — | Worker 已绑定 |
| executing | 观察/介入 | 实现、跑 verify、写 evidence | `task_submit` |
| evidence | — | — | Runner 验证通过 → br-review；失败 → executing |
| br-review | 按 checklist 评审 | — | `approve` → merged；`return` → executing |
| merged | 合并/归档 | — | `close` → closed |
| closed | 只读 | — | — |

`turn` 推导：draft/spec-review/br-review/merged = human；executing/evidence = agent；closed = closed。

## 3. 命令与工具

### 人（Host 命令）

```text
/task init
/task new [type] <title>
/task check <id>
/task approve <id> [note]
/task start <id>
/task review <id>
/task return <id> <reason>
/task close <id>
/task next
/task list [stage]
/task show <id>
```

- `accept` / `reject` 退休，并入 `approve` / `return`；
- `approve` 的含义由当前 stage 决定（spec-review 或 br-review）；
- `start` 只接受 `ready`；
- `close` 只接受 `merged`；
- `check` 在 approve/start 前强制执行。

### Agent（Host tools）

```text
task_context   # 固定上下文清单：AGENTS.md + Task + Spec + SOP + Skill 说明 + verify 清单
task_show      # 只读当前 Task
task_check     # 只读自检
task_submit    # 提交执行结果/evidence/change map；executing → evidence
```

不提供 `task_approve`、`task_close`、`task_return` 工具。

### 固定上下文

Agent 不自由搜索；`task_context` 返回：

- `AGENTS.md`
- Task 全文
- `task.specs` 列出的 Spec
- `task.sop` 对应的 SOP 节点
- `skills/` 的只读规则说明
- `task.verify` 命令清单
- 当前 stage 允许的动作

每项带内容 hash，Agent 不能拿“我搜到了别的”当上下文。

## 4. Task Schema v2

```yaml
id: T0012-login-fix
number: 12
type: bug
title: 登录失败无提示
stage: spec-review
turn: human              # 推导值，兼容旧界面
sop: bugfix@1
specs: [specs/auth.md]
deps: [T0008]
created_at: 2026-12-14
verify: ["A1: node --test tests/auth.test.mjs"]
```

正文固定六节：目标、行为契约、输入/输出、不变量、异常路径、验收映射（A1→证据）。

- 新 Task 使用 `T####-slug.md`；旧 `task-*` 文件保留可读，迁移另行处理；
- `number` 递增、不复用；
- `id` 是文件身份，`number` 是展示/引用；
- `verify` 用 `A1: <command>` 字符串，避免自定义 YAML 对象解析。

## 5. Evidence 与门禁

- Task 的 `verify` 由 Runner/CI 执行，evidence 记录：命令、exit、时间、commit、stdout hash；
- Plugin 校验 evidence 的结构、hash、Task 版本绑定；**不信任 Agent 自述**；
- `evidence` stage 通过条件：所有 acceptance ID 都有 verified evidence，且受保护路径未变；
- 受保护路径：`specs/`、`sops/`、`skills/`；用基线 hash 对比，Agent 改了直接失败；
- 第一版 Runner 可以是本地受控脚本；CI 后接。

## 6. UI 用法

CLI 先闭环；UI 第二版，按三个动作设计：

1. **看板**：按 stage 分列；卡片显示 #N、类型、Worker、gate、证据完整度；
2. **详情**：Contract / Flow / Change Map / Evidence / Review / Metrics；
3. **评审**：行为、结构、证据三组 checklist；approve/return 必填意见。

不做全量图数据库；Change Map 先作为 evidence 链接，指标证明收益后再交互化。

## 7. 非目标

- 不做 LLM 语义门禁、自动 accept/merge；
- 不做通用工作流编辑器/全量代码图；
- 不让 Plugin 变成 CI；
- 不提前做 Stage 快照、看板大屏。

## 8. 实现顺序

- **P0-1**：Schema v2 + number/T#### + validator + `check` + 迁移 + init 目录。
- **P0-2**：Stage 机 + `bugfix@1` SOP + approve/start/return/close + 受保护路径。
- **P1-1**：continuable Worker + `task_context`/`task_submit` + Evidence Runner + 父会话回传。
- **P1-2**：Review CLI（checklist/approve/return）+ Task 详情。
- **P2**：看板 + Review UI + 命令卡展开。

## 9. 待定项

- 旧 `task-*` 文件是否重命名为 `T####`（先保留，避免破坏引用）；
- Runner 第一版是本地脚本还是 CI artifact；
- `number` 由谁分配（plugin 写 frontmatter，还是迁移脚本）。
