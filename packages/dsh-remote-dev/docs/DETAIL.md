# 远程开发（dsh-remote-dev）

把 WSL 与 SSH 统一成**远程设备（remote device）**一个模型：协议是设备的一个字段，不是两个插件。当前版本提供**设备配置**与**远程文件浏览**，核心（SSH 传输、一次性命令层、base64 路径）从 `dsh-ssh-bridge` 派生；后续在同一模型上补执行面，替代 ssh 桥与 wsl 桥。

## 功能

### 设置 → 远程开发

- 设备列表：名称、协议徽标（SSH / WSL）、连接目标、默认目录、启用状态；顶部显示本机协议可用性（`ssh` 是否存在、是否 Windows/WSL）。
- **添加 / 编辑**：名称、协议（SSH ⇄ WSL 切换字段组）、启用、默认目录。SSH 字段：主机（`~/.ssh/config` 别名或 `user@host`）、端口、私钥路径、ProxyJump；WSL 字段：发行版（留空 = 默认发行版）、远程用户。
- **测试连接**：对已保存设备或编辑中的草稿执行一次远端探测，显示 `user@host · uname`。
- **删除**：二次确认。
- **浏览文件**：在该设备的右侧边栏标签页中打开文件浏览器（已打开同一标签页时切换设备），随后关闭设置。

### SSH 连接能力

- **从 ~/.ssh/config 导入**：设置页一键列出 `Host` 别名（多别名、通配/否定模式、`Include` 字面路径、`Host *` 默认值、首值获胜）；勾选后批量建 SSH 设备（设备只存别名，连接事实继续由 ssh config / 密钥 / agent 提供，避免双份漂移）。
- **连接诊断**：测试连接返回远端探测（`user@host · uname`）与**生效连接**（用 `ssh -G <alias>` 离线解析出的 `user@hostname:port`、identityFile、ProxyJump），便于确认「配置里写的」和「实际连的」是否一致。
- 主机指纹走 OpenSSH 的 `StrictHostKeyChecking=accept-new`；不支持密码交互（`BatchMode=yes`），需要密码的场景请先用密钥/agent 配置好。

### 执行面：rd_* 工具

- `rd_bash`：每个「会话 × 设备」一个**常驻 bash**（`ssh … bash -l -s` / `wsl.exe … bash -l -s`），命令按帧串行执行，`cd`/`export` 跨调用保留；超时杀 shell，下一次调用自动重启并在结果里提示。
- `rd_read` / `rd_write` / `rd_edit` / `rd_list`：一次性脚本执行（不干扰常驻 shell 的 cwd）；写入用临时文件 + rename 原子替换，`expectedSha256` 做陈旧写保护；内容以 base64 走 stdin。
- `rd_devices`：列出设备 id/名称/协议/目标/默认目录/启用状态，作为其它工具的 device 参数来源。
- stdout/stderr 分道返回，末尾附 `[exit code: N]`；帧协议用随机 nonce 防伪造结束标记，命令的语法错误不会把 shell 写死。

### Remote 会话模式（remote-ssh preset，显示名 Remote）

- 两种方式把远端目录打开成工作区：
  - **添加工作区**对话框：home 列表直接列出已配置设备（按设备名，不再有「远程设备」包装层）→ 点进设备默认进入**远端 HOME**（不是设备默认目录）→ 逐级进入远端目录并确认；
  - 右侧边栏**远程文件**浏览器：导航到目录后点「打开为工作区」。
  两种方式都会在 `~/.dsh-remote-dev/<deviceId>/<远程路径>` 建镜像目录，作为普通工作区注册。
- **内核 ≥0.3 的「添加工作区」入口**：0.3 把该入口拆成三个 directory-flow 洞，由 `dsh-host-directory-picker-auto` 的浏览器半边填充；本部署禁用 adaptive 行（它采样出的 `native` 列不出远端树），因此改由本插件的客户端面自己注册统一 Factory `directory.browser` + 三个洞的 occupant，把 in-app browse 对话框（含设备行）接回入口；页面全局 `__DSH_DIRECTORY_PICKER_BACKEND__` 存在时自动让位。
- 在该工作区新建会话（仍为空会话时）会自动切到 **Remote** 模式；也可在模式选择器手动选。一个 preset 服务所有设备——**会话 cwd 里的 deviceId 决定设备**。
- 会话里的标准 `bash/read/write/edit/grep/glob` 全部执行在远端；相对路径按会话的远端工作区解析，挂载路径会被翻译成远端 POSIX 路径。
- **`host_exec`（宿主侧出口）**：preset 把文件与 shell 全部绑到远端后，宿主本机就没有工具了；`host_exec` 用宿主 `spawn(command, { shell: true })` 跑一条命令，默认工作目录是宿主 home（`workdir` 必须是宿主绝对路径），输出上限 256 KiB、超时即杀，返回与其它工具相同的 envelope。它**看不到远端文件**（会话工作区只是空镜像），只用于宿主侧的事：打开本地应用、跑本机工具链、查宿主文件系统。
- 本地镜像目录**故意保持为空**：它只为让 DSH 校验 cwd 存在；真正的读写都走远端。
- preset 与文件浏览/设置共用同一份 `devices.json`；没有挂载 cwd 且未配置 `device` 的会话会明确报错，不会在错误目录执行。


### 官方「工作区文件」与终端跟随会话

- 会话工作区是 remote-dev 挂载时，右侧边栏**官方 Files 面板**直接显示远端目录：宿主 `workspaceFiles` Remote 服务的 `list/stat/read/readBytes/search` 在挂载路径上改由远端设备应答，其余路径仍走原实现；文件预览与 resource 系统因此也能读远端内容。
- 在该工作区打开的**侧边栏终端**直接进入远端世界：SSH 设备走传输层（默认 ssh2）的远端 PTY（`exec { pty }`，终端即通道本身，没有本地 `ssh -t` 子进程）；ssh2 不可用或连接失败时退回 `ssh -t <target> "cd -- <远端> && exec bash -l"`；WSL 用 `wsl.exe --cd <远端> -e bash -l`。非挂载 cwd 的终端不受影响。
- 两处都是对活动服务做原型方法包装，插件卸载/停用时恢复；只对挂载根下的路径生效。

### 右侧边栏：远程文件（独立浏览器）

- 设备选择器、刷新、面包屑与上一级。
- 目录按需读取：目录在前、文件其次、链接/其他在后（服务端排序）；显示文件大小 / “文件夹” / “链接”，超过 500 条截断并提示。
- **悬停预览**：悬停文件 220ms 后读取最多 64 KiB，弹层显示前 60 行（等宽字体）；二进制文件与空文件显示提示；超出预算提示“已截断，共 X”。弹层优先出现在行右侧，空间不足时翻到左侧并限制在视口内。
- **点击固定**：点击文件把预览固定，移开鼠标不消失；Esc、滚动或关闭按钮取消。
- 侧边栏「+」引导页**不再**单列“远程文件”入口（远程文件面板仍可从设置页「浏览文件」或「作为工作区打开」打开）。

### 旧桥工作区

- 旧桥注册过的工作区路径（`~/.dsh-ssh/ssh-<host>/...` 或 `\wsl.localhost\<distro>\...`）仍由 world 的 `legacyMountOf` 解析：按 SSH host、`user@host`、设备名/id 或 WSL 发行版匹配设备，重新打开该工作区后新会话直接跑在对应设备上。
- 兼容 preset id（`ssh` / `wsl`）**不再注册**：旧会话不保证 resume，重新打开远端工作区即可。


## 数据与协议

- 设备档案保存在 `$DSH_HOME/remote-dev/devices.json`（无 `DSH_HOME` 时 `~/.dsh/remote-dev/devices.json`）；可用插件行配置 `dataFile` 改路径。写盘为临时文件 + rename，保存串行化，避免并发覆盖。
- **不保存任何密钥**：SSH 的凭据来自 `~/.ssh/config` 的 identity 文件与 OpenSSH agent，WSL 走发行版用户。
- 远程路径只接受绝对 POSIX 路径、≤4096 字符、无 NUL/换行；路径以 base64 嵌入脚本，文件名无法改变命令。所有路由**仅回环**。
- **`ctx.fs` 按 mount 路由**：`resolve/stat/lstat/readText/readBytes/streamText/listDir/contains/processPath/fileUrl` 对 mount 路径与 `remote-dev:<device>:<path>` target 走设备；`writeText/editText` 走远端临时文件 + rename，写 intent/version 由内核 target version 约束，edit 另加 sha256 防线；其它路径逐字节委托本地 provider。因此宿主侧命令（如 `dsh-ai-project` 的 `/task`）看到的是远端项目，而不是空镜像。
- **`processPath` 返回 mount 路径（宿主拼写），不是远端 POSIX 路径**：内核 ≥0.3 用 `processPath(resolve(cwd))` 作为新会话 header 记录的 cwd（`SessionHeader.cwd`），而工作区注册表用本机 `realpath` 校验该 header；远端拼写在本机不存在，新建会话必然 `session/workspace-attach-failed`（`its cwd '/home/…' does not resolve`）。远端世界靠 target key 访问设备、不依赖这个拼写；需要「宿主路径 → 远端路径」的地方用 `processPathFromHostPath`。
- 协议层：SSH 由设备 `transport` 决定——
  - `auto`（默认）：预检决定，`ssh -G` 展开出 hostname/user/port/identityfile/proxyjump/proxycommand 后，有 ProxyJump / ProxyCommand / 只有加密私钥且无 agent 时落回系统 `ssh`，否则走 ssh2；决定在连接前做出，不做事后重试，每设备记录一次原因。
  - `ssh2`：进程内 ssh2 客户端，一设备一条连接（keepalive + 断线重连），`exec` / 常驻 shell / 远端 PTY 都是该连接上的 channel；主机密钥按 `known_hosts` 校验（支持 hashed 条目），`accept-new` 才记录新主机，不匹配一律失败。
  - `system`：系统 `ssh` 客户端（`-o BatchMode=yes` + `exec bash -lc '<script>'`），即引入传输层之前的行为。
- WSL 协议始终用 `wsl.exe [-d distro] [-u user] -e bash -lc '<script>'`。

## 限制

- `ctx.fs` 已按 mount 路由；`subprocess` 仍未替换：本地 LSP、依赖宿主二进制的搜索/构建仍看宿主世界，远端操作请用会话内工具或远程文件浏览器。
- 悬停预览是文本预览：不做语法高亮、不支持图片/PDF 渲染；二进制只提示不展示。
- 文件浏览器不监听远端文件系统变化，刷新靠手动/重新进入目录。
- WSL 协议只能在 Windows 主机上运行（`wsl.exe`）；Linux/macOS 上该协议会明确报“command not found”，SSH 协议跨平台可用。
- SSH 需要系统 `ssh` 与可用的 `~/.ssh/config`/密钥；不处理密码交互（BatchMode），没有 askpass/密码输入；主机密钥是新指纹时按 `accept-new` 自动接受（不交互确认）。
- `rd_*` 工具与远程会话的 `bash` 当前**不做后台任务**（没有 `runInBackground`），长命令请用 `timeoutMs` 并在远端自行 `nohup`；也没有危险命令护栏/沙箱，权限即远端账户权限。
- 挂载目录不会随远端删除而清理；本地镜像残留可由用户手动删除。
- composite fs 的 remote `listDir` 受 `maxListEntries`（默认 500）截断且没有 `truncated` 信号；超过该数量时调用方会看到不完整目录。
- remote `writeText` 的 `createIfAbsent` 是 stat-then-write（极小竞态窗口）；`replaceIfVersion` 另有 version + 内容 sha256 防线。
- bridge 抛出的错误带 `FsError` 形状的 `name`/`code`，但不是内核 `FsError` 的实例；依赖 `instanceof FsError` 的消费者不会分类。当前 `dsh-ai-project` 按 code 处理。
- 官方 Files 面板的**变更监听**仍是本地镜像（空目录），远端外部改动不会自动推送；需要手动刷新面板。面板搜索只做文件名/相对路径子串匹配（不读 .gitignore、不搜索内容）。文件文本预览按 1-based 行页返回，但当前实现每次读取整个文件（受 `maxFileBytes` 限制）后再切页。
- 修改 `mountRootName` 配置会改变挂载路径；已建工作区需重新挂载。
- 每个（会话×设备）一个常驻 shell；进程退出后下一次调用自动重开（此前 `cd`/export 丢失并在结果里提示）。
- 设备档案按实例（DSH_HOME）共享，不跟随会话；文件中不存密钥，因此跨机器共享该文件不会带出凭证。
