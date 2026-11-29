# Agent Note: dsh-remote-dev —— 远程设备模型 + 设置页 + 远程文件浏览器

Status: implemented

## Problem

仓库里有两套执行面桥（`dsh-ssh-bridge` / `dsh-wsl-bridge`），各有一套配置、一次性的命令层与工具集；对用户而言“远程”被拆成两个插件、两种配置入口，且两条桥都没有**设备档案**（连接事实只在插件行 config 里，改一次要改 profile），也没有任何**浏览远端文件**的入口——想知道远端某个目录里有什么、看一眼文件内容，只能靠工具调用或终端。

用户要求：新增 `remote-dev` 插件，核心源自 ssh 桥（后续替代 ssh 桥与 wsl 桥），提供：

1. **设置页「远程开发」**：远程设备配置，WSL 与 SSH 是同一设备模型下的两种协议；
2. **文件浏览器**：显示远程目录，**鼠标悬浮查看远程文件内容**（用户明确标为重要）。

约束：

- 用户正在用的内核基线 ≥0.2.2-rc.5（与 source-control 相同），设置页与右栏走官方扩展点；
- 设备配置要有持久化位置，且**不能存密钥**（SSH 用系统 OpenSSH 的 config/key/agent，WSL 用发行版用户）；
- 远端路径必须是数据、不能成为命令：沿用 ssh 桥的 base64 携带路径的做法；
- 文件浏览器要能常驻聊天旁边（右栏），且悬停弹层不能被侧栏滚动容器裁切；
- 不能为了“以后替代桥”现在就重写执行面：本阶段只做配置 + 浏览，先形成可用的设备模型与传输层。

## Decision

### 1. 一个设备模型，两个协议适配器

设备档案（`{id,name,protocol,enabled,defaultPath,ssh{host,port,identity,proxyJump},wsl{distro,user}}`）存一个 JSON 文件 `${DSH_HOME}/remote-dev/devices.json`（无 `DSH_HOME` 时 `~/.dsh/...`；行配置 `dataFile` 可覆盖）。写入用临时文件 + rename，保存操作串行化。

协议层：

- **SSH** 直接复用 `dsh-ssh-bridge` 的 transport 约定：`ssh -T -o BatchMode=yes -o StrictHostKeyChecking=accept-new … [-p][-i][-J] <target> 'exec bash -lc <script>'`；
- **WSL** 用 `wsl.exe [-d distro] [-u user] -e bash -lc <script>`；
- 两者共用一份 POSIX 脚本（列表/读取/探测），脚本由 `src/scripts.js` 生成，用户路径 base64 嵌入；解析只看 `__RD_*__` 标记行。

### 2. 只读 HTTP 面（回环），设置页与浏览器都是客户端半区

`index.js` 只注册 `webServer` 路由：`/devices`、`/devices/op`（save/delete/test）、`/list`、`/read`、`/probe`，全部回环 + 路径校验 + 超时/字节预算。与 `dsh-source-control` 同一模式，避免为一个 UI 面引入 Typert Remote。

### 3. 设置页 = `settings.section`，文件浏览器 = 右栏 tab

- 设置分区 `id: remote-dev`，order 55，注册 `settings.section` 与 `settings.section.icon`；设备行内操作（测试/浏览/编辑/删除），表单按协议切换字段组；“浏览文件”通过注入的 `openTab('remote-dev', { params: { deviceId } })` 打开右栏并关闭设置。
- 文件浏览器作为**右栏 tab type**（`sidebarRightTabs.register` + `sidebar.right.pane.tab`，`keepMounted: true`），并贡献 Sidebar 引导入口。参数 `{ deviceId }` 随导航下发；同一 tab 再次“浏览”另一个设备时按 `navigation.params` 切换。
- 悬停预览：行 `mouseenter` 220ms 防抖 → `/read`（64 KiB）→ 通过 `react-dom` portal 渲染 `position:fixed` 的浮动卡片（先右侧、放不下翻左侧、限制视口高度），因此不被侧栏滚动容器裁切。点击固定预览，Esc/滚动/关闭取消。二进制（含 NUL 或控制字符占比 >15%）只提示不展示。
- 身份：不保存任何密码/密钥；档案里只有主机名/私钥**路径**/发行版名。

### 4. 0.2.0：SSH 执行面 + ssh config 导入（SSH 优先）

用户明确「重点搞 ssh」（更通用），因此执行面与连接能力先落 SSH，WSL 复用同一套接口：

- **常驻 shell**（`src/shell.js`）：每个「会话 × 设备」一个 `ssh … bash -l -s`（或 `wsl.exe … bash -l -s`），命令按帧串行；帧协议从 ssh 桥的 `protocol.js` 派生（随机 nonce 防伪造结束标记、`. /dev/stdin` 源读让语法错误不写死 shell），状态变量/标记前缀换成本包命名空间。stdout/stderr 分道，超时杀 shell、下次调用重启并标注 `shellRestarted`。
- **`rd_*` 工具**（`src/tools.js`）：`rd_devices`、`rd_bash`、`rd_read`、`rd_write`、`rd_edit`、`rd_list`。设备参数接受 id 或唯一名称；文件工具走一次性脚本（`src/fsops.js`，base64 走 stdin、临时文件 + rename、sha256 陈旧写保护），不干扰常驻 shell 的 cwd。
- **前缀抉择**：选 `rd_`（与设备 id `rd-…` 一致，短、每次工具调用可见；`remote_dev_` 太长，`rdev_` 与既有命名不搭）。
- **ssh config 导入**（`src/ssh-config.js`）：解析 `Host` 块/多别名/`Host *` 默认值/首值获胜/字面 `Include`，通配与否定模式不入列表；导入只存别名（连接事实继续由 ssh config 提供，避免双份漂移）。
- **诊断**：探测结果附带 `ssh -G <alias>` 的生效连接（hostname/user/port/identityFile/proxyJump），离线解析、不连网。

### 5. 0.3.0：远程 SSH 会话模式（remote-ssh）

会话级执行面沿用 ssh 桥「挂载 + preset」的路线，但把单主机换成**设备由挂载 cwd 决定**：

- **挂载**（`src/mount.js`）：`~/.dsh-remote-dev/<deviceId>/<远程路径>`，路径段在 Windows 非法字符上百分号编码、可逆；`ensureMountDir` 建目录并在设备根写 marker。
- **工作区**：文件浏览器「打开为工作区」→ `POST /api/dsh-remote-dev/mount` → 宿主建镜像并调用 `workspaceRegistry.create(mountPath)` 注册普通工作区（服务缺失时返回提示而非失败）。
- **世界工具**（`src/world-tools.js` + `src/world-paths.js`）：preset `remote-ssh` 的 `bash/read/write/edit/grep/glob` 在 preset 作用域注册；每次调用从 `exec.agent.session.header.cwd` 解析 `<mountRoot>/<deviceId>/…` → 设备 + 远端工作区，路径接受远端 POSIX、挂载路径或相对工作区路径。`grep/glob` 用远端 GNU grep/find（`src/search.js`，修正了 GNU grep `--include` 与 `--exclude` 同时出现时 include 失效的行为）。
- **自动切换**（client）：空会话的 cwd 落在挂载根下时自动 `agentPresets.select(sessionId,'remote-ssh')`（每会话一次，尊重手动选择）；挂载根名从 `/devices` 的 `mountRootName` 学习。
- **不替换全局 seam**：会话内工具替换即可让一个会话跑在远端；`ctx.fs`/`ctx.subprocess` 仍是宿主实现（ssh 桥同样只在 preset 作用域替换）。

### 6. 0.4.0：官方工作区文件与终端跟随会话

用户明确「复用右栏工作区文件最合适、远程工作区的终端也应是远程的」。两处都是宿主服务包装，不改客户端：

- **workspaceFiles**（`src/workspace-files.js`）：包装活动 `ctx.workspaceFiles` 原型的 `list/stat/read/readBytes/search`；路径落在设备挂载根下→由远端设备应答，其余路径回退原实现。`list` 返回相对工作区根的路径与 `file|directory|other` 类型；`read` 返回 1-based 行页与 `absolutePath`=本地挂载路径（resource 身份稳定）；`readBytes` 支持 range；`search` 用远端 `find` 做名称/相对路径子串匹配。包装函数参数名与原 Remote 方法一致（gateway 从方法签名推导 wire 参数）。
- **终端**（`src/terminal.js`）：包装 `subprocess.spawnTerminal` 原型；`cwd` 在挂载根下→改写 argv 为 `ssh -t … "cd -- 远端 && exec bash -l"` 或 `wsl.exe … --cd 远端 -e bash -l`；已是 ssh/wsl 启动器的不重复改写。非挂载 cwd 不受影响。
- **不做的**：不改 core 的变更监听/搜索实现，因而远端变更靠手动刷新、搜索只按名称；不替换全局 fs/subprocess。

## Alternatives

- **继续两套桥 + 各加一个文件浏览器**：设备模型会分裂成两份，正是本次要消除的；且“后续替代”会变成两次迁移。
- **走 SFTP（ssh2/SFTP 协议）**：需要引入依赖或自己实现协议；本仓桥的既有能力（系统 OpenSSH、远端零安装）应直接复用。先做一次性命令层，执行面阶段再评估 SFTP。
- **把设备配置放进插件行 `cordis.patch.yml` 的 config**：改设备要改 profile 文件并重启，且一个插件行只能描述一台设备；满足不了“设置页管理多设备”。
- **设备档案存 `ctx.settings`（官方配置文档）**：需要在插件里维护 schema/迁移，跨实例共享语义也不清楚；单独 JSON 更简单、可直接查看/备份。
- **复用官方 `sidebar.right.pane.tab` 的 files 类型（ui-sidebar-files）**：那是宿主本地文件，不能列远端；且没有 hover 预览扩展点。
- **文件浏览器放主区 `main` 面板**：查看远端文件是会话旁路操作，右栏不挤走会话；与 source-control 的右栏选择一致。
- **把预览做成点击后才加载**：用户明确要求悬浮查看；点击固定作为补充。
- **DOM 注入右栏/设置**：两处都有官方扩展点，不需要越层。

## Consequences

- 新增包 `packages/dsh-remote-dev`（Host + Client 同包，纯 ESM JS、无构建）。0.2.0 起 `node --test` 64 项：设备存储/校验、SSH/WSL argv、帧协议（在真实 bash 上跑帧、分块、防伪标记、语法错误恢复）、常驻 shell 池（cwd 保持/独立 agent/超时重启/stderr）、fs 操作（写读/陈旧写/截断/编辑）、`rd_*` 工具、路由（存取/列表/读取/探测/错误/回环/方法/ssh-config/生效连接）、ssh config 解析。
- 执行面 0.3.0 起基本齐备，0.4.0 补齐官方 Files 面板与终端：常驻 shell、`rd_*` 显式工具、挂载、Remote SSH 会话模式（标准工具名在 preset 作用域）、官方工作区文件面板与终端跟随远端。仍缺：变更监听/内容搜索、目录选择器与官方 workspace 流程的深度集成、后台任务、危险命令护栏、删除旧桥。
- 真机验证：Windows OpenSSH（`wsl-openEuler` 别名）下 `rd_bash` 的 cwd 保持、stderr、退出码，`rd_read/write/edit` 的 sha 往返均通过；0.2.2-rc.5 实例真机跑通 `/probe`（含生效连接）与 `/ssh-config`；`dsh --dump-config` 验证 `remote-ssh` preset 与 `remote-dev/world` 行组合成功；workspaceFiles 包装与终端 argv 由临时服务/本地 bash 单测覆盖。
- 设备配置是实例级（DSH_HOME），不跟会话；不含密钥，因此文件本身可备份/迁移。
- 协议能力差异被显式暴露：非 Windows 主机上 WSL 协议会报 `wsl.exe` 不存在；SSH 协议跨平台可用。
- 悬停预览的字节/行数/轮询常量在客户端（`PREVIEW_BYTES`、`PREVIEW_LINES`、`PREVIEW_DELAY_MS`），服务端字节上限由行配置 `maxPreviewBytes` 兜底；改大预览需要同时调整两者。
