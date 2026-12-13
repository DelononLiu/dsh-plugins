# dsh-ai-project

A human workflow command face for AI-native projects: define a Task as a file,
dispatch it, then judge it. State lives **only** in the Task file's `turn`
field; `/task` never calls a model, never runs a command, and its output is
rendered by the composer instead of entering the model history. `dispatchMode`
controls `start`: `subagent` (default) runs the Task in a one-shot child Agent and
posts its result back to the calling session; `session` creates a Task-owned
normal session without switching the UI; `current` injects into the calling
session; `off` only flips `turn`.

The command is `/task`:

| Command | Behavior |
| --- | --- |
| `/task` | counts + up to three actionable Tasks |
| `/task list [turn]` | every Task (including closed), one per line; optional `human` / `agent` / `closed` filter |
| `/task_list [turn]` | direct command mirroring `/task list` |
| `/task_show <id>` | direct command mirroring `/task show` |
| `/task next` | the one Task the human should look at now |
| `/task init [name]` | create `AGENTS.md`, `tasks/`, `src/`, `tests/` (never overwrites) |
| `/task new <title>` | create a `T####-slug.md` Task shell with `number` + `stage: draft` |
| `/task show <id>` | contract summary, status, execution-record count |
| `/task check <id>` | mechanical schema/contract/dep check |
| `/task migrate` | idempotently add missing number/stage to legacy Tasks |
| `/task start <id>` | `ready → executing`; starts the configured Worker (subagent/session), records protected-tree hash |
| `/task submit <id>` | `draft → spec-review` after mechanical check |
| `/task review <id>` | show the current gate checklist (contract/protected path/SOP) |
| `/task approve <id>` | `spec-review → ready` or `br-review → merged` |
| `/task return <id> <reason>` | `spec-review → draft` or `br-review → executing`, with a dated reason |
| `/task close <id>` | `merged → closed` |
| `/task accept <id>` | `human → closed` |
| `/task reject <id> <reason>` | append a dated review section, `human → agent` |

IDs accept the full id, a prefix, any dash-segment prefix, or a pasted
`tasks/<id>.md` path. Ambiguity is always an error listing candidates.

## Install

Desktop only (the desktop profile is managed by the Electron app):

1. **Plugins → Add plugin → 选择本地目录**, selecting this package directory.
2. Open a workspace session — local, or a `dsh-remote-dev` mount — and type
   `/`. `task` appears with its description. Linked installs reflect source
   edits after rebuilding/reloading the app as needed.

`engines.dsh` targets `>=0.2.2-rc.5`. There is no Client half: v0 does not
register any UI, page, or sidebar entry.

## Scope and known limits (v0)

- **Files follow the session's filesystem.** `/task` reads and writes through
  the kernel `ctx.fs` service, not `node:fs`. A local workspace uses the host
  provider; a `dsh-remote-dev` mount is routed to the device by remote-dev's
  composite fs bridge. The plugin contains no path/marker detection; if the
  composed `ctx.fs` cannot reach the project, it reports the filesystem error.
  Remote mounts therefore require `dsh-remote-dev` **0.5.0+**; an older/absent
  bridge leaves the mount as a local mirror.
- **Model visibility is explicit.** Command results never enter model history. `start` dispatches the Task contract according to `dispatchMode`; in `subagent` mode the child's result is posted back as a plugin-sourced `<task_result>` message. When the Host `tools` service is present, two model-facing tools (`task_list`, `task_show`) expose the queue on demand. Every other verb is file/UI-only.
- **No execution.** v0 never runs `verify` or any other command; gates,
  oracles, ledgers, and a board/UI are v1+.
- **Output is Chinese.** The command surface is fixed Chinese text in v0;
  `locale/{en,zh}.json` only localizes the plugin-manager card.
- **No second state.** `turn` is authoritative. The draft / ready / judging
  labels are derived read-only from the acceptance contract and execution log.
  An Agent must append an execution record when handing a Task back, otherwise
  the plugin cannot distinguish it from a never-dispatched Task.
- **Best-effort stale-write guard.** A Task is re-`stat`ed before replacement;
  a changed mtime aborts the write. There is no lock file.

## Task Operations UI

The Client half registers a **Tasks** right-Sidebar tab (and a composer `任务` button):

- list grouped by stage, with 待我 / 执行中 filters;
- one-Task cockpit: stage rail, contract/acceptance/verify, errors, actions;
- action buttons execute the same `/task` commands through `ctx.remote.commands.execute`;
- no board, no separate state; the Host route is read-only (`/api/dsh-ai-project`).

Reload the plugin (and the page) after installing the client half.

## Model tools

When the Host `tools` service is composed, the plugin also registers:

| Tool | Behavior |
| --- | --- |
| `task_list` | all Tasks (including closed), optional `turn` filter and `limit` (default 50, max 200); returns ids, turns, derived states, titles |
| `task_show` | one Task's full file (contract + execution records) by exact id |
| `task_context` | fixed read-only context: AGENTS.md + Task + specs + SOP + skills list |
| `task_submit` | run verify, write evidence, `executing → br-review`, notify the parent |

Tools enter the conversation only when the model calls them; they share the same `ctx.fs` project world and never run an external command.

## Data contract

```
repo-root/
├── AGENTS.md        # boundaries written by /task init
├── tasks/<id>.md    # one Task per file; flat
├── src/             # the Agent's evidence
└── tests/           # the Agent's self-tests
```

```markdown
---
id: task-20261129-add-login
title: 增加账号密码登录接口
turn: human            # human | agent | closed — the only authoritative state
priority: P2           # optional, only affects ordering
created_at: 2026-11-29
session: session-...   # optional: the Task-owned session (set by `start` in session mode)
related: [req-045]     # optional, free-form
---

## 目标
...

## 验收契约
1. POST /api/login 接受 username / password（判定：api-test: login_ok）

## 约束
- ...

## 产出物
- src/handler/login.go

## 执行记录
<!-- Agent appends here; then flips turn back to human -->
```

`/task init` creates exactly those four entries and never overwrites an
existing `AGENTS.md`; it does not scaffold `oracles/`, `ledger/`, or `docs/`.
Directories are materialized with an ignored `.gitkeep` because the kernel
`ctx.fs` seam has no mkdir operation; task scanning ignores dotfiles.

## Configuration

The bundle row (`cordis.patch.yml`) exposes:

| Key | Default | Meaning |
| --- | --- | --- |
| `root` | `''` | Empty = the session workspace (`agent.session.header.cwd`). Absolute path pins every session to one project. Relative paths resolve against the session workspace. |
| `tasksDir` | `tasks` | Task directory relative to the project root; must stay inside it. |
| `nextLimit` | `3` | Candidates rendered by `/task` (clamped to 1–10). |
| `dispatchMode` | `subagent` | `subagent`: run a one-shot child Agent and post `<task_result>` back to the calling session; `session`: create/start a Task-owned normal session (no UI switch); `current`: inject into the calling session; `off`: only flip `turn`. |
| `subagentProvider` | `spawn` | `ctx.subagents` provider used by `subagent` mode. |

The plugin does not fall back to `process.cwd()`: when neither a session
workspace nor `root` exists, `/task` returns an error instead of writing into
the desktop app's install directory.

## Development

```sh
node --test packages/dsh-ai-project/test/*.test.mjs
```

Tests are pure `node:test` and use temporary project directories; the command
handler is exercised through a fake Cordis context. The design review that
amended the original spec lives in
[`docs/research/2026-11-29-dsh-ai-project-design-review.md`](../../docs/research/2026-11-29-dsh-ai-project-design-review.md).
