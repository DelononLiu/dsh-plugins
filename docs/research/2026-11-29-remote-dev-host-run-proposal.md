# 评审稿：remote-dev 的“会话默认远程 + 本地执行通道”

> 状态：**待讨论，未改代码**
> 归档（2026-11-29）：`host_run` 尚未实现（`packages/dsh-remote-dev` 内无该工具），保留为待拍板设计记录。
> 目标：远程工作区打开后，`read` / `write` / `bash` 默认都在远端世界；另外提供一个**显式**的本地执行工具（暂名 `host_run`），在 DSH 宿主（Windows 桌面）上运行命令。协议（SSH / WSL / 以后其他）仍然只是 transport。
> 明确不做：不把本地执行做成远程失败后的自动回退；不让上层插件感知 `.dsh-remote-dev`；本次不实现 session-world 的 scoped fs/shell。

## 1. 你的模式是合理的，但要拆成两层

你之前那台服务器上的模式可以抽象为：

```
远程会话
├─ 默认 world = 远程设备
│   ├─ read / write / edit / grep / glob  → 远端文件
│   └─ bash                              → 远端 shell
└─ 显式本地通道
    └─ host_run                          → DSH 宿主（Windows）上的程序/命令
```

关键不是“多一个工具”，而是**默认世界和逃生通道分开**：

- 默认必须完整地在远端：文件读写、shell、搜索都是远端，不能一半本地一半远端。
- 本地通道必须是**显式命名、显式调用、显式批准**的；不能因为远端失败就悄悄落到本地。
- 协议只在 transport 层；`host_run` 不知道远端是 SSH 还是 WSL。

## 2. 现状与差距

当前 remote-dev 的 `world.js` 只做了第一层的一半：

> It deliberately provides no global services: the preset-scope tool set is the mechanism that gives one session a different execution world.

- 远端工具集是 preset 级：`bash` / `read` / `write` / `edit` / `grep` / `glob` 都走设备。
- 没有本地通道；在远程会话里想跑一个 Windows 程序（`git.exe`、`docker`、某个本地 CLI、PowerShell 脚本）没有入口。
- 宿主侧的 `ctx.fs` / `ctx.shell` / 命令 handler 仍在本地世界（这是另一个问题，见 §6；`host_run` 不解决它）。

所以 `host_run` 是**补第二层**，不是修 session world；两者可以分开做。

## 3. `host_run` 工具设计

### 3.1 名字与描述

推荐名字：**`host_run`**。

- 不叫 `local_run`：在远程会话里“local”有歧义（远端本地？用户本地？）。
- 不叫 `host_bash`：宿主可能是 Windows PowerShell，不是 bash。
- 描述必须让模型一眼分清（英文，和其它工具一致）：

> Run a command on the DSH host machine (the Windows machine running DSH desktop), not on the remote device that holds this session. Use it only when the task requires a program installed on the host — for example a Windows-only CLI or a tool that needs the host's filesystem. For anything inside the remote workspace use `bash` / `read` / `write` instead. This is local code execution and asks the user for approval.

### 3.2 参数

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `command` | 是 | 宿主 shell 的命令字符串 |
| `description` | 是 | 一行人类可读标签（和 `bash` 一致） |
| `workdir` | 否 | 宿主绝对路径；默认 `hostRun.cwd`（建议 `os.homedir()`）；不接受远端 mount 路径 |
| `timeoutMs` | 否 | 默认 120s，cap 10min |
| `shell` | 否 | `pwsh` / `powershell` / `cmd` / `bash`；默认 `auto`（见 §3.3） |

不做 `env` / `stdin` 参数：环境由配置控制，避免模型注入凭据；stdin 目前不需要。

### 3.3 宿主 shell

`auto` 的解析：

- Windows：`pwsh`（PowerShell 7）优先，其次 `powershell.exe`，都没有则 `cmd.exe`；选择结果写进结果行，避免模型猜语法。
- Linux/macOS：`bash -lc`。
- 可配置 `hostRun.shell` 强制；`shell` 参数只允许在配置白名单里，不能让模型随便换解释器。

### 3.4 执行与输出

- 在 DSH Host 进程里 `child_process.spawn`（remote-dev 已经在用 `exec.js` 的 `runArgv`），不经 SSH/WSL。
- 输出 envelope 与远端 `bash` 完全一致：`{ text, exitCode, timedOut, truncated, aborted }`；`presentCall` 用 terminal 卡片。
- stdout/stderr 合并渲染，末尾 `[exit code: N]`，超时/截断显式标注；输出 cap 1 MiB（可配）。
- `isConcurrencySafe: () => false`，同一会话串行。
- 超时 kill 进程树（Windows 注意 `taskkill /T` 或 `child.kill` 的边界）。

### 3.5 工作目录与环境

- `workdir` 默认 `hostRun.cwd`（建议 `os.homedir()`，不要默认应用安装目录）。
- 若配置 `hostRun.allowRoots`，`workdir` 必须落在其中；`command` 自身仍可访问别处，所以 allowRoots 不是安全边界，只是误用防护。
- 默认**继承宿主环境**（本地程序需要 PATH / APPDATA / 凭据）；用 `hostRun.inheritEnv: false` + `hostRun.env` 可收紧。
- 不把远程环境（`DSH_*`、远端变量）注入；宿主命令看到的只是宿主环境。
- 如果本地程序需要操作远端项目文件：WSL 设备可从宿主用 `\\wsl.localhost\<distro>\home\...` 访问真实仓库；SSH 设备没有宿主可达的共享路径，`host_run` 只适合与远端文件无关的本地程序。

## 4. 安全模型

`host_run` 是“在用户桌面上执行任意本地命令”，必须按高危能力设计：

- **每次调用显式批准**：工具内部调用 `ctx.approval.request({ agent, toolName: 'host_run', callId, reason })`；只有 `allowed-once` 才执行。`cancelled` / `rejected` / `unavailable` 全部拒绝。
- **fail closed**：没有 approval 服务、或会话策略是 `never` → 直接拒绝，不执行。
- **默认只出现在远程会话**：本地会话已经有 `bash`/`pwsh`，不需要重复入口；`host_run` 由 remote preset 的 `world.js` 注册。
- **不做自动回退**：远端 `bash` 失败不会触发 `host_run`；模型必须显式选择。
- **可选 allowlist**：`hostRun.allow`（命令前缀 / 正则）非空时，不匹配即拒绝；匹配仍要批准（除非显式配置 `hostRun.approval: 'never'`，供可信自动化）。
- **审计**：工具调用本身进 session log；approval 记录 `approval/asked` + `approval/decided`，reason 带上命令摘要。
- **prompt injection 风险**：远程文件内容可能诱导模型调 `host_run`；批准提示里显示完整命令与 workdir，用户是最后一道闸门。
- **路径语义**：`workdir` 只接受宿主路径（`C:\…`、`/home/…` 在宿主视角）；传入 remote mount 路径直接报错，提示用远端 `bash`。
- **输出泄漏**：本地命令可能打印宿主凭据；这是用户批准后的预期行为，文档明示。

## 5. 代码落点（remote-dev 内）

```
packages/dsh-remote-dev/
├── src/
│   ├── host-run.js        # 新增：buildHostRunTool() + host argv/shell 解析
│   ├── exec.js            # 复用 runArgv；补 signal/abort、runHost 入口
│   ├── world-tools.js     # buildWorldTools() 按 config.hostRun.enabled 追加 host_run
│   ├── config.js          # hostRun 配置解析/默认值
│   └── ...
├── world.js               # 把 config 传给 buildWorldTools
└── test/host-run.test.mjs # 新增
```

- `host_run` 走 `child_process`，不依赖 `ctx.shell`；这样将来 session world 把 shell 也 world 化时，本地通道仍然稳定。
- 只有 remote preset 注册；`rd_*` 全局工具集不加。
- 配置示例（preset 行）：
  ```yaml
  hostRun:
    enabled: true
    shell: auto
    cwd: ''            # 空 = os.homedir()
    timeoutMs: 120000
    maxBytes: 1048576
    inheritEnv: true
    allowRoots: []
    allow: []          # 空 = 不限制命令，只靠批准
    approval: ask      # ask | never
  ```
- 默认建议 `enabled: true`（远程会话需要它），`approval: ask`；如果希望更保守，默认 `enabled: false`，由用户在设置/patch 里开。

## 6. 和 session world 的关系（不要混在一起）

- `host_run` 只解决“**模型**在远程会话里能调本地程序”。
- 它**不解决**“宿主侧命令/服务（例如 ai-project）怎么读写远端项目”；那需要 session world 的 composite fs bridge（见 [session world 提案](2026-11-29-remote-dev-session-world-proposal.md)）。
- 两者可以并行：`host_run` 小、独立、可测试；session world 是另一条线（composite fs + ai-project 迁移）。
- `host_run` 不改变默认世界：默认仍然是全远端；本地通道只是显式逃生门。

## 7. 测试与验收

- 单元：
  - shell 解析：win32 `pwsh` → `powershell.exe` → `cmd.exe` 的回退；POSIX `bash -lc`。
  - `workdir` 默认值/非法路径/allowRoots。
  - 超时 kill、输出截断、abort、非零退出。
  - 无 approval / `never` / `rejected` → 不执行（spy 断言 spawn 未被调用）。
  - 命令内容不会进 argv 拼接（避免 shell 注入到宿主 argv 层之外）。
- 集成（需要 Windows 桌面）：
  - 远端会话里 `host_run { command: 'Get-ComputerInfo | Select-Object CsName' }` 返回 Windows 主机名。
  - 同一会话 `bash 'uname -a'` 仍返回远端设备。
  - `host_run` 的批准提示出现、拒绝后无副作用。
  - 默认工具列表里 `host_run` 描述清晰，模型不会把它当远端工具。
- 回归：现有 remote-dev 153 测试仍绿；`pnpm --filter dsh-remote-dev test`。

## 8. 请拍板

1. **名字**：`host_run` 可以吗？还是 `host_exec` / `win_run`？
2. **可见范围**：只在远程会话注册（推荐），还是所有会话都注册？
3. **默认开关**：远程 preset 默认 `enabled: true`，还是默认关闭、由用户显式打开？
4. **批准**：每次 `host_run` 都弹批准（推荐），还是允许 `approval: never` + allowlist 的可信模式？
5. **宿主 shell**：`auto`（pwsh → powershell → cmd）可以吗？要不要默认 `cmd` 以避免 PowerShell 执行策略问题？
6. **环境**：默认继承宿主环境（推荐，能跑本地 CLI），还是默认收紧？
7. **workdir**：默认 `os.homedir()`，还是要求配置一个宿主项目目录？
8. **后续**：`host_run` 之后马上做 session world（composite fs bridge），还是先只做 host lane、`/task` 继续手动？
