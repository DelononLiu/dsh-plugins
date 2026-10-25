#!/usr/bin/env bash
# dsh 实例一键启停/重启：实例清单读**注册表**，不扫描目录。见 AGENTS.md「测试环境」。
#
# 权威源（约定）：`~/.dsh-home/registry.json`（覆盖用 DSH_REGISTRY）——实例清单的**唯一入口**，
#   主键 `<host>/<id>`，字段见 scripts/dsh-registry.mjs。运行时**不做目录扫描**：
#   老实例（`~/.dsh-<名>` per-instance 布局、自带安装）由一次显式 `import` 登记；
#   新实例（`~/.dsh-home/instance-<名>`、引用 runtime 池）由创建流程登记。
#   port 从该实例自己的 cordis.patch.yml 读（webserver.config.port）；无 webserver = headless。
#   未在注册表 → 报错退出（不静默别名/不猜）。
#
# 🔴 自操作防护：当前 shell 的 DSH_HOME 就是目标实例时 stop/restart 拒绝
#   （自己杀自己）；在实例环境外（无 DSH_HOME）执行。
# 🔴 会话变量清洗：启动环境剔除 DSH_SESSION_ID/DSH_SESSION_JSONL/DSH_SHELL/
#   DSH_WEB_URL/DSH_WEB_MODE（调用方 env 与旧进程继承两条路径都过滤）——这类变量
#   由 DSH 在 agent 会话内注入，带进别的实例会让它指向别的实例的会话与 home，
#   破坏「测试环境目录隔离」。
# ✅ 进程定位 = argv 形态扫（pgrep）+ 端口占用者反查（`ss -ltnp`）双路，占用者仍要过
#   home+profile 双匹配；官方 `dsh web` 进程不设 DSH_HOME，按默认 ~/.dsh 认。
# ✅ restart 等待就绪：**本次 spawn 的 pid 存活** 且 **该端口占用者就是这个 pid**
#   （headless 只看 spawn 的 pid）；spawn 退出立即判失败（或超时）后打印日志尾部
#   并非零退出——别人占着端口答 200/401 不算自己的就绪（杜绝"假重启"）。
# 🔴 永不触碰正式 ~/.dsh（3080 禁令，见 AGENTS.md）——**例外**：`web` 与 `daemon`
#   是同一 home（~/.dsh）下的两个 profile（GUI 与 headless 守护），按 profile 启停
#   是正常运维；其余任何实例仍一律拒绝。
#
# 用法：
#   scripts/dsh-profile.sh status                              # 列出注册表内全部实例
#   scripts/dsh-profile.sh import                              # 显式登记现有实例（幂等）
#   scripts/dsh-profile.sh resolve <name>                      # 打印解析结果（排障/测试用）
#   scripts/dsh-profile.sh start|stop|restart <name> [...]     # 操作指定实例（可多个）

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REGISTRY_CLI="$SCRIPT_DIR/dsh-registry.mjs"

# 内核 0.1.7-rc.2 独立 CLI（测试环境不与正式 ~/.dsh 共用内核；覆盖用 DSH_BIN）。
# 旧基线 ~/dsh-alpha5-cli（0.1.2-rc.1）已退役——自研包 peer 已要求 ^0.1.7-rc.2，
# 用旧内核启动会被 peer 闸门禁用插件。
DSH_BIN="${DSH_BIN:-/home/long2015/dsh-017-cli/node_modules/.bin/dsh}"

# 启动后就绪等待上限（秒）：轮询「进程在 + 端口监听」；超时打印日志尾部并非零退出。
READY_TIMEOUT="${READY_TIMEOUT:-20}"

# 禁止触碰的正式 home（3080 禁令）。
OFFICIAL_HOME="$HOME/.dsh"

# 从实例自己 cordis.patch.yml 读 webserver.config.port（该段下第一个 port: N）。
# 返回 0=有 port（echo），1=无 webserver（headless，如 daemon）。
read_instance_port() {
  local home="$1" prof="$2" patch="$home/profiles/$prof/cordis.patch.yml"
  [[ -f "$patch" ]] || return 1
  # webserver 段（"- id: webserver"）到下一顶级 "- id:" 之间的 "port: <n>"。
  # awk 程序整体单引号——双引号内 $0 会被外层 shell 展开成空导致语法错。
  awk -v f=0 '
    /^- id: webserver$/ { f=1; next }
    /^- id:/ { if (f) exit }
    f && /^[[:space:]]*port:[[:space:]]*[0-9]+$/ {
      line=$0; gsub(/[^0-9]/,"",line); print line; exit
    }
  ' "$patch"
}
# 解析实例：<name> → 读注册表（唯一权威，不扫描）→ 校验布局 → 输出
# "home|profile|port(空=headless)|chanId|runtimeVersion(空=自带安装)"
# chanId = 本实例 id 的 env 载体（DSH_CHANNEL_ID，channel 读它认身份）：daemon 特判总控守护
# `host-master`（守护 agent 名规范形态 `host-<id>`）；其它 = 实例名（web3 → DSH_CHANNEL_ID=web3）。
# 返回 0=有效（echo 元数据），1=无效（已打印原因）。
resolve_instance() {
  local name="$1"
  local meta
  if ! meta="$(node "$REGISTRY_CLI" get "$name" --format tsv 2>&1)"; then
    echo "[$name] ✗ $meta" >&2
    echo "        现有实例：$(node "$REGISTRY_CLI" list 2>/dev/null | awk -F'\t' '{printf "%s ", $1}')" >&2
    echo "        新实例先登记：$REGISTRY_CLI import（或由创建流程写入）" >&2
    return 1
  fi
  local home prof host layout role version port status
  IFS=$'\t' read -r home prof host layout role version port status <<< "$meta"
  if [[ "$home" == "$OFFICIAL_HOME" && "$name" != "web" && "$name" != "daemon" ]]; then
    echo "[$name] 🔴 拒绝：正式 home（~/.dsh，3080 禁令）" >&2
    return 1
  fi
  [[ -d "$home" ]] || { echo "[$name] ✗ 目录缺失：$home（注册表有档案但目录不在）" >&2; return 1; }
  [[ -d "$home/profiles/$prof" ]] || {
    echo "[$name] ✗ 布局无效：无 $home/profiles/$prof（注册表的 profileDir=$prof）" >&2
    return 1
  }
  # port：优先读实例自己 webserver 段（注册表里的 port 是登记时的快照，可能过期）。
  local live_port=""
  if [[ -f "$home/profiles/$prof/cordis.patch.yml" ]]; then
    live_port="$(read_instance_port "$home" "$prof" 2>/dev/null || true)"
  fi
  [[ -n "$live_port" ]] || live_port="$port"
  local chanId="$name"
  [[ "$name" == "daemon" ]] && chanId="host-master"
  echo "$home|$prof|$live_port|$chanId|${version:-}"
}

# 目标 pid 是否为当前 shell 的祖先（是 → 杀它就是杀自己）。
is_ancestor_of_self() {
  local target="$1" pid="$$" hop=0
  while [[ -n "$pid" && "$pid" != "0" && "$hop" -lt 64 ]]; do
    [[ "$pid" == "$target" ]] && return 0
    pid="$(ps -o ppid= -p "$pid" 2>/dev/null | tr -d '[:space:]' || true)"
    hop=$((hop + 1))
  done
  return 1
}

# 自操作防护：目标进程是当前 shell 的**祖先**时 stop/restart 拒绝（自己杀自己）。
# 判据用祖先链而非 DSH_HOME：一个 home 下可有多个 profile（~/.dsh 的 web 与 daemon），
# 「DSH_HOME 相等」不再等价于「就是自己」——老判据会把同 home 的另一个 profile 也
# 误判成自己而拒绝（实测：守护迁入 ~/.dsh 后，从 GUI 会话里 stop daemon 被误拒）。
# pid 未知（目标没在跑）时回落到老判据：home 相等 → 保守拒绝。
guard_no_self_operate() {
  local name="$1" home="$2" pid="${3:-}"
  local why=""
  if [[ -n "$pid" ]]; then
    if is_ancestor_of_self "$pid"; then
      why="目标是当前 shell 的祖先进程（pid=$pid）"
    fi
  elif [[ -n "${DSH_HOME:-}" && "$home" == "$DSH_HOME" ]]; then
    why="当前 shell 的 DSH_HOME（$DSH_HOME）就是目标 home（进程未在跑，按老判据保守拒绝）"
  fi
  if [[ -n "$why" ]]; then
    echo "[$name] 🔴 自操作拒绝：$why——"
    echo "        stop/restart 会杀掉承载当前命令的进程（自己杀自己）。"
    echo "        请在实例环境外（无 DSH_HOME 的终端）执行，或改用 start/status。"
    return 1
  fi
  return 0
}

# —— 旧进程 env 继承（restart 用）——
# 只继承「实例作用域配置 + provider 凭证」（GUI 模型路由依赖凭证，脚本不硬编码），
# 一律**不继承会话/宿主作用域**变量：DSH_SESSION_ID / DSH_SESSION_JSONL / DSH_SHELL /
# DSH_WEB_URL 由 DSH 在 agent 会话内注入，带进另一个实例会让它把别的实例的会话当成
# 自己的（实测：web3 带着 web2 的 DSH_SESSION_JSONL → 它派生的 shell 指向
# ~/.dsh-web2/sessions/…，破坏「测试环境目录隔离」）；CLAUDE_/VSCODE_/WSL/XDG_/DBUS_
# 等宿主噪声同理。
# 注意：前缀项必须写成 `PREFIX.*`——锚定的 `^PREFIX=` 只匹配完全同名变量
#（旧过滤器写成 `^(…|CLAUDE_|XDG_|DBUS_)='`，于是 CLAUDE_CODE_XXX / XDG_RUNTIME_DIR
# 全部漏过，连 DSH_SESSION_* 也被继承）。
ENV_DENY_EXACT_RE='^(DSH_HOME|DSH_CHANNEL_ID|DSH_RELAY_BROKER_URL|DSH_RELAY_SECRET|DSH_SESSION_ID|DSH_SESSION_JSONL|DSH_SHELL|DSH_WEB_URL|DSH_WEB_MODE|PWD|OLDPWD|SHLVL|_|PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_ALL|TERM|HOSTNAME|NAME|MAIL|HOSTTYPE|MACHTYPE|OSTYPE|PAGER|GIT_PAGER|NO_COLOR|COLORTERM|COLUMNS|LINES|HISTFILE|HISTCONTROL|HISTSIZE|LS_COLORS|TMPDIR|GOPROXY|VIPSHOME|WSLENV|WSL_DISTRO_NAME|WSL_INTEROP|PULSE_SERVER|WAYLAND_DISPLAY|DISPLAY)='
ENV_DENY_PREFIX_RE='^(DSH_SESSION_|CLAUDE|VSCODE|COPILOT|OPENWIKI|WSL|XDG_|DBUS_|GIT_|SSH_|PULSE_|WAYLAND_)'

# 收集可继承的 env（stdout：`VAR=value` 行）。
collect_inherit_env() {
  local pid="$1" env_file="/proc/$pid/environ"
  [[ -r "$env_file" ]] || return 0
  { tr '\0' '\n' < "$env_file"; } 2>/dev/null \
    | grep -E '^[A-Za-z_][A-Za-z0-9_]*=' \
    | grep -vE "$ENV_DENY_EXACT_RE" \
    | grep -vE "$ENV_DENY_PREFIX_RE" \
    || true
}

# 端口是否在监听（与 status 同一判据）。
port_listening() {
  ss -tln 2>/dev/null | grep -q ":$1 "
}

# 该端口的**占用者** pid（LISTEN 进程，可能多个）。`ss -ltnp` 的
# `users:(("MainThread",pid=123,fd=21))` 里取 pid=NNN。无权限看到 uid 时可能为空。
port_owner_pids() {
  ss -ltnp 2>/dev/null | grep ":$1 " | grep -oE 'pid=[0-9]+' | cut -d= -f2 | sort -u
}

# 进程存活（排除僵尸）：launch_instance 的 spawn 是当前脚本的**子进程**，退出后在
# 被 wait 前保持僵尸态，而 `kill -0 <僵尸>` 仍返回 0——不排除会把"已死"当"还活着"。
pid_alive() {
  local pid="$1" st
  [[ -n "$pid" ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  st="$(grep -m1 '^State:' "/proc/$pid/status" 2>/dev/null || true)"
  [[ "$st" == *Z* ]] && return 1
  return 0
}

# pid 的 home：读 environ 的 DSH_HOME；**没有**该变量 = 官方 `dsh web` 启动形态
# （官方 CLI 不显式设 DSH_HOME，默认 home = 该进程自己的 $HOME/.dsh）。少了这条回落，
# 3080 的 `node …/dsh web` 进程会因 home 匹配不上而被判"未在运行"；回落必须用**进程
# 自己**的 HOME（读它的 environ），不能用当前 shell 的 $HOME——否则沙箱/多用户下会把
# 别人的 `dsh web` 认成自己的。
proc_home() {
  local pid="$1" env_file="/proc/$pid/environ" dump="" dsh_home="" ph=""
  if [[ -r "$env_file" ]]; then
    dump="$( { tr '\0' '\n' < "$env_file"; } 2>/dev/null | grep -E '^(DSH_HOME|HOME)=' || true )"
  fi
  dsh_home="$(printf '%s\n' "$dump" | grep -m1 '^DSH_HOME=' || true)"; dsh_home="${dsh_home#DSH_HOME=}"
  if [[ -n "$dsh_home" ]]; then printf '%s' "$dsh_home"; return 0; fi
  ph="$(printf '%s\n' "$dump" | grep -m1 '^HOME=' || true)"; ph="${ph#HOME=}"
  if [[ -n "$ph" ]]; then printf '%s' "$ph/.dsh"; return 0; fi
  printf '%s' "$OFFICIAL_HOME"
}

# 启动实例并等待就绪：spawn 的 pid 存活 +（web）该端口占用者就是它 + HTTP 有应答；
# headless 只看 spawn 的 pid。spawn 退出或超时都打印日志尾部并非零退出。
# 参数：<name> <home> <profile> <port|空=headless> <chanId> <runtimeVersion|空> [额外 env VAR=value ...]
# 返回 0=就绪，1=未就绪（失败）。
launch_instance() {
  local name="$1" home="$2" profile="$3" port="$4" chanId="$5" ver="${6:-}"; shift 6
  local log="/tmp/dsh-$name.log"
  echo "[$name] 启动：DSH_HOME=$home dsh --profile $profile（port ${port:-headless}）"
  # 启动环境 = 调用方 env（`env` 只叠加、不清除）→ 必须先踢掉会话/宿主作用域变量，
  # 否则从 agent shell 里执行 start/restart 时，**调用方自己的** DSH_SESSION_ID /
  # DSH_SESSION_JSONL / DSH_SHELL / DSH_WEB_URL 会随 env 传进实例（与旧进程继承是
  # 两条独立泄漏路径）。
  # web 实例带 --no-open：否则每次启动都会在主机上尝试打开浏览器（headless profile
  # 不认该旗标，故仅在读到 webserver port 时传）。
  local -a launch_args=(--profile "$profile")
  [[ -n "$port" ]] && launch_args+=(--no-open)
  # 内核版本优先取**档案里的 runtime 池版本**（与守护 daemonStart 同一判据）：池内
  # `<ver>/node_modules/.bin/dsh` 在就用它。写死单 CLI 会把 rc.2 的 CLI 顶到 rc.3 的
  # 引用上——内核错配的失败信息毫无指向性（`xxx is not a function`），且看起来像"起不来"。
  local pool_root="${DSH_RUNTIMES:-$HOME/.dsh-runtimes}"
  local launch_bin="$DSH_BIN"
  if [[ -n "$ver" && -x "$pool_root/$ver/node_modules/.bin/dsh" ]]; then
    launch_bin="$pool_root/$ver/node_modules/.bin/dsh"
  fi
  echo "[$name] 启动 CLI = $launch_bin（档案版本 ${ver:-未登记}）"
  env -u DSH_SESSION_ID -u DSH_SESSION_JSONL -u DSH_SHELL -u DSH_WEB_URL -u DSH_WEB_MODE \
    DSH_HOME="$home" \
    "DSH_CHANNEL_ID=$chanId" \
    "$@" \
    nohup "$launch_bin" "${launch_args[@]}" > "$log" 2>&1 &
  # 就绪必须绑到**本次 spawn 的 pid**（nohup/env 都是 exec 接力，$! 就是最终进程）：
  # 「某进程活着 + 端口在听 + HTTP 有应答」会被占着该端口的**旧进程**骗过——旧进程答
  # 的 200/401 就是假就绪（2026-09-26 与 2026-10-04 两次事故的同一误报面）。
  local spawned=$!
  local deadline=$((SECONDS + READY_TIMEOUT)) http_code="" owner=""
  while (( SECONDS < deadline )); do
    # spawn 已退出（bind 失败/EADDRINUSE）→ 立即判失败，不留到超时；日志尾部就是真因。
    if ! pid_alive "$spawned"; then
      echo "[$name] ✗ 启动进程已退出（pid=$spawned，${port:+端口 $port }未就绪）——日志尾部 $log：" >&2
      tail -n 20 "$log" 2>/dev/null | sed 's/^/    /' >&2 || true
      return 1
    fi
    if [[ -z "$port" ]]; then
      echo "[$name] 就绪 pid=$spawned（headless）"
      return 0
    fi
    # 端口监听 ≠ 应用就绪：实测启动窗口期内端口已监听，但应用仍返回 404。
    # 因此再探一次 HTTP：200/303/401 都说明应用在服务（401 = 未登录的正常应答），
    # 404/000 视为未就绪，继续等。
    if port_listening "$port"; then
      # 该端口的占用者**必须**是本次 spawn 的 pid；别人在听就不是我们起来了
      # （旧实例/残余进程），继续等：spawn 要么被 EADDRINUSE 顶掉退出（下一轮判失败），
      # 要么超时——绝不把别人答的 200/401 当自己的就绪。
      owner="$(port_owner_pids "$port" | head -1 || true)"
      if [[ "$owner" == "$spawned" ]]; then
        if command -v curl >/dev/null 2>&1; then
          http_code="$(curl -s -o /dev/null -m 2 -w '%{http_code}' "http://127.0.0.1:$port/" || true)"
          if [[ "$http_code" == "200" || "$http_code" == "303" || "$http_code" == "401" ]]; then
            echo "[$name] 就绪 pid=$spawned port=$port（HTTP $http_code）"
            print_login_url "$name"
            return 0
          fi
        else
          echo "[$name] 就绪 pid=$spawned port=$port（监听；无 curl，未做 HTTP 探测）"
          print_login_url "$name"
          return 0
        fi
      fi
    fi
    sleep 0.5
  done
  echo "[$name] ✗ 未就绪（${READY_TIMEOUT}s 内${port:+ 端口 $port 占用者 ${owner:-无} ≠ spawn pid $spawned}${http_code:+，最后 HTTP $http_code}）——日志尾部 $log：" >&2
  tail -n 20 "$log" 2>/dev/null | sed 's/^/    /' >&2 || true
  return 1
}

# 打印该实例的登录链接（dsh web 每次启动打印新 token；重启会让旧标签页过期，
# 这里直接把新链接给出来，省得用户去翻日志）。
print_login_url() {
  local name="$1" log="/tmp/dsh-$name.log" url
  url="$(grep -oE 'http://[^[:space:]]+/\?token=[A-Za-z0-9_-]+' "$log" 2>/dev/null | tail -1 || true)"
  [[ -n "$url" ]] && echo "[$name] 登录链接（旧标签页需重新打开）：$url"
  return 0
}

# 该 pid 是否就是「本实例」的进程：argv 形态（两种启动形态之一）+ home 双匹配。
#   形态一 `node …/dsh --profile <p> …`——脚本与 console 拉起（web2/web3/web5/daemon）。
#   形态二 `node …/dsh web …`——正式实例 3080 的官方启动形态（`dsh web` 的默认
#     profile 就是 web，命令行不带 --profile）。漏掉形态二，3080 的进程就对
#     status/stop/restart 隐形：`restart web` 杀不掉它，新进程 bind 3080 失败退出，
#     而就绪判据只看「端口在听 + HTTP 200」——旧进程答的 200 把失败误报成「就绪」。
# 形态判据用 argv 精确解析（首参 == --profile <p> 或 web），不用宽松的 `*dsh*`
# glob：`dsh web2` 也会命中 `*dsh*web*`，那样 `status web` 会张冠李戴。
pid_is_instance() {
  local pid="$1" home="$2" profile="$3"
  local cmdline="/proc/$pid/cmdline"
  # 候选 pid 可能在 pgrep 与本次读取之间退出（ENOENT）：**跳过继续扫**，不当成
  # "没匹配"，也不打印报错。`< "$cmdline"` 的重定向失败是 shell 报的，`2>/dev/null`
  # 吞不掉，故先判可读，并把整块 stderr 重定向兜住 TOCTOU 窗口。
  [[ -r "$cmdline" ]] || return 1
  local cmd
  cmd="$( { tr '\0' ' ' < "$cmdline"; } 2>/dev/null || true )"
  # 剥掉 argv[0]（node）与入口脚本，只看头两个参数定形态；入口必须是 dsh 本体
  #（.bin/dsh 符号链接或 lib/bin.js），借此排除 bash 包装/gateway 子进程等
  # 同样继承 DSH_HOME、命令行里也含 dsh 的旁支。
  [[ "$cmd" == node\ * ]] || return 1
  # 逐条 local 赋值（`local a=… b=${a}` 的实参在 local 执行前就展开，set -u 下报 unbound）。
  local rest="${cmd#node }"
  local bin="${rest%% *}"
  rest="${rest#* }"
  local first="${rest%% *}"
  local cmd_profile=""
  case "$bin" in
    */dsh | */dsh.js | */bin.js) ;;
    *) return 1 ;;
  esac
  case "$first" in
    --profile)
      cmd_profile="${rest#--profile }"; cmd_profile="${cmd_profile%% *}"
      ;;
    web) cmd_profile="web" ;;
    *) return 1 ;;
  esac
  # profile 必须精确同名（`--profile web` 不得命中 `--profile web2`）：一个 home 下
  # 可有多个 profile（~/.dsh 的 web 与 daemon），只按 home 匹配会把 GUI 与守护混为
  # 一谈——`stop daemon` 可能命中 3080 GUI。
  [[ "$cmd_profile" == "$profile" ]] || return 1
  [[ "$(proc_home "$pid")" == "$home" ]] || return 1
  return 0
}

# 按 argv 形态扫候选 pid（pgrep 等）。
is_running() {
  local home="$1" profile="$2" pid
  for pid in $(pgrep -f 'dsh' 2>/dev/null || true); do
    pid_is_instance "$pid" "$home" "$profile" && { echo "$pid"; return 0; }
  done
  return 1
}

# 定位本实例正在运行的 pid：先按 argv 形态扫（pgrep），再用**端口占用者**反查兜底。
# 端口占用是不可绕过的证据（pgrep 可能漏、argv 形态可能不认，但 3080 在听就一定有人
# 占着）；占用者仍要过 pid_is_instance（home+profile 双匹配），防止把别人的实例误认成
# 自己的。start/stop/restart/status 一律用它，不再只靠 pgrep。
find_instance_pid() {
  local home="$1" profile="$2" port="${3:-}" pid
  if pid="$(is_running "$home" "$profile")"; then echo "$pid"; return 0; fi
  if [[ -n "$port" ]]; then
    for pid in $(port_owner_pids "$port"); do
      if pid_is_instance "$pid" "$home" "$profile"; then echo "$pid"; return 0; fi
    done
  fi
  return 1
}

start_one() {
  local name="$1"
  local info; info="$(resolve_instance "$name")" || return 1
  IFS='|' read -r home profile port chanId version <<< "$info"
  local pid; pid="$(find_instance_pid "$home" "$profile" "$port" || true)"
  if [[ -n "$pid" ]]; then
    echo "[$name] 已在运行 pid=$pid（$home）"
    return 0
  fi
  # 实例 id 由 launch_instance 注入（DSH_CHANNEL_ID；broker 已退场，多机走 hub/worker 出站拉取）。
  launch_instance "$name" "$home" "$profile" "$port" "$chanId" "$version"
}

stop_one() {
  local name="$1"
  local info; info="$(resolve_instance "$name")" || return 1
  IFS='|' read -r home profile port chanId version <<< "$info"
  local pid; pid="$(find_instance_pid "$home" "$profile" "$port" || true)"
  # 先定位 pid 再判自操作（祖先链判据需要 pid；见 guard_no_self_operate）。
  guard_no_self_operate "$name" "$home" "$pid" || return 1
  if [[ -n "$pid" ]]; then
    echo "[$name] 停止 pid=$pid"
    kill "$pid"
    # 等待退出（webserver 端口释放）后再返回，避免紧跟的 start 竞态 bind 失败。
    # 判据用端口占用者反查——只看 pid 存活不够：残余进程可能仍占着端口，而端口
    # 没释放时新进程必定 EADDRINUSE。
    for _ in $(seq 1 40); do
      find_instance_pid "$home" "$profile" "$port" >/dev/null 2>&1 || break
      sleep 0.5
    done
  else
    echo "[$name] 未在运行"
  fi
}

# 重启：保留旧进程的**实例作用域** env（KILO_API_KEY 等 provider 凭证——GUI LLM provider
# 依赖，脚本不硬编码），过滤掉会话/宿主作用域变量（见 ENV_DENY_*），stop 后以继承的 env
# 重启并等待就绪。避免 restart 后 GUI 模型失效（早期手动带 key 启动的原因）。
restart_one() {
  local name="$1"
  local info; info="$(resolve_instance "$name")" || return 1
  IFS='|' read -r home profile port chanId version <<< "$info"
  local pid; pid="$(find_instance_pid "$home" "$profile" "$port" || true)"
  local -a inherit=()
  if [[ -n "$pid" ]]; then
    local total kv
    total="$( { tr '\0' '\n' < "/proc/$pid/environ"; } 2>/dev/null | grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' || true)"
    while IFS= read -r kv; do inherit+=("$kv"); done < <(collect_inherit_env "$pid")
    # 只打印变量名：值可能含 provider 凭证（KILO_API_KEY 等），不进终端回滚缓冲。
    local names=""
    for kv in ${inherit[@]+"${inherit[@]}"}; do names+="${names:+,}${kv%%=*}"; done
    echo "[$name] 继承旧进程 env：${names:-（无）}（${#inherit[@]} 项；已过滤 $(( ${total:-0} - ${#inherit[@]} )) 项会话/宿主变量）"
  fi
  stop_one "$name"
  launch_instance "$name" "$home" "$profile" "$port" "$chanId" "$version" ${inherit[@]+"${inherit[@]}"}
}

# 注册表内的实例名（唯一权威；不含墓碑，按名排序）。运行时**不扫描目录**。
list_instances() {
  node "$REGISTRY_CLI" list 2>/dev/null | awk -F'\t' 'NF {print $1}' | sort
}

status() {
  echo "实例状态（读注册表 $(node "$REGISTRY_CLI" path)，见 AGENTS.md「测试环境」）："
  local any=0 name
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    any=1
    local info
    if ! info="$(resolve_instance "$name" 2>&1)"; then
      echo "  $name: 不可用 —— $(printf '%s' "$info" | head -1)"
      continue
    fi
    local home profile port chanId
    IFS='|' read -r home profile port chanId version <<< "$info"
    local pid; pid="$(find_instance_pid "$home" "$profile" "$port" || true)"
    local port_txt="port=headless"
    if [[ -n "$port" ]]; then
      port_txt="port=$port$(ss -tln 2>/dev/null | grep -q ":$port " && echo ' (监听)' || echo ' (未监听)')"
    fi
    if [[ -n "$pid" ]]; then
      echo "  $name: RUNNING pid=$pid $port_txt  $home"
    else
      echo "  $name: stopped  $port_txt  $home"
    fi
  done < <(list_instances)
  [[ $any -eq 1 ]] || echo "  （注册表为空：先跑 $0 import 登记现有实例，或由创建流程写入）"
}

main() {
  local cmd="${1:-status}"
  shift || true
  local targets=("$@")
  case "$cmd" in
    start | stop | restart | resolve)
      # 破坏性/定点操作**必须显式点名**：无参时注册表内可能包含开发实例（web5 等），
      # 一把操作会误碰一片（2026-09 用户定）。
      if [[ ${#targets[@]} -eq 0 ]]; then
        echo "✗ 必须显式点名实例（无参操作已禁用——注册表内可能含开发实例）" >&2
        echo "  在册实例：$(list_instances | tr '\n' ' ')" >&2
        echo "  例：$0 $cmd web2" >&2
        exit 2
      fi
      ;;
  esac
  case "$cmd" in
    start | stop | restart)
      # 单个实例失败不中断其余（注册表里可能有过期/被拒条目）——最后统一非零退出。
      local failed=0 t
      for t in "${targets[@]}"; do
        "${cmd}_one" "$t" || { failed=$((failed + 1)); echo "[$t] ✗ $cmd 失败（继续其余实例）" >&2; }
      done
      [[ $failed -eq 0 ]] || { echo "✗ 有 $failed 个实例操作失败" >&2; exit 1; }
      ;;
    status)
      status
      ;;
    import)
      # 显式登记现有实例（唯一允许扫描目录的动作）；幂等，不改已有条目。
      node "$REGISTRY_CLI" import
      ;;
    resolve)
      for t in "${targets[@]}"; do resolve_instance "$t"; done
      ;;
    *)
      echo "用法: $0 {start|stop|restart|status|import|resolve} <实例名> [...]" >&2
      echo "      实例清单权威源 = 注册表（$REGISTRY_CLI path）；import = 登记现有实例。" >&2
      echo "      start/stop/restart/resolve 必须点名实例（无参禁用）；status 列出全部。" >&2
      exit 2
      ;;
  esac
}

main "$@"
