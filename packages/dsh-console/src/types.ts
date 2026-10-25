/**
 * dsh-console 公共类型子路径（./types）——Remote 边界类型必须从非根
 * 子路径导出（typert generator 规则），供跨包消费与类型契约。
 */

/** 实例特殊类型（可扩展枚举，已定）。 */
export type InstanceType = 'normal' | 'shared' | 'host'

/** 实例管理档案：在通信层实例身份上扩展管理概念。 */
export interface InstanceRecord {
  /** 稳定实例 id。 */
  id: string
  /** 展示名。 */
  name: string
  /** 可达地址。 */
  addr: string
  /** 在线状态。 */
  status: 'online' | 'offline'
  /** 健康状态（可选）。 */
  health?: string
  /** 归属者用户 id（全部实例皆 personal）。 */
  owner: string
  /** 实例类型（normal/shared/host）。 */
  type: InstanceType
  /** 所在主机 id。 */
  host: string
  /** 已部署的发行包版本。 */
  version: string
  /** shared 实例授权（owner 授权其他用户：read/full）。 */
  sharedAuth?: Record<string, 'read' | 'full'>
}

/** 主机档案（部署单元）。 */
export interface HostRecord {
  /** 主机 id（内部键，可能为 agent 名——UI 不直接展示）。 */
  id: string
  /** 机器地址（守护控制/访问地址，内部用；IP 展示见 ip）。 */
  addr: string
  /** 机器友好名（launch hosts.name；如"本机开发机"）。 */
  name?: string
  /** 机器 IP（launch hosts.ip；如 192.168.1.5）。 */
  ip?: string
  /** 在线状态（聚合自其下实例心跳）。 */
  status: 'online' | 'offline'
  /** 已部署的发行包版本。 */
  version: string
}

/** 控制指令结果。 */
export interface ControlResult {
  ok: boolean
  error?: string
  /** 已下发指令的幂等 id。 */
  commandId?: string
  /** 人类可读的结果说明（导入/删除这类同步动作）。 */
  detail?: string
}

/** runtime 池视图（@Remote 边界）：池内可用版本 + 引用它们的实例。 */
export interface RuntimePoolView {
  /** 池根目录（`~/.dsh-runtimes`，`$DSH_RUNTIMES` 可覆盖）。 */
  poolPath: string
  versions: Array<{
    version: string
    /** 引用该版本的实例 id（非空时禁止删除）。 */
    inUseBy: string[]
    /** 池内容自检（版本与目录是否一致）。 */
    ok: boolean
    error?: string
  }>
}

/** 内核新版本检测结果（@Remote 边界，**只读**：只报告，不触发升级）。 */
export interface KernelUpdateInfo {
  /** 本机 runtime 池最高内核版本（池为空/不可读 → null = 未知，不是"最新"）。 */
  local: string | null
  /** 池内全部版本（降序）。 */
  pooled: string[]
  /** 官方 npm dist-tags（latest/next/alpha…）。 */
  distTags: Record<string, string>
  /**
   * 官方最新**发布版本**：dist-tags 与已发布版本清单的并集里 semver 最大者
   * （**不按 tag 名取**——`latest` 只在新正式版发布时推进，会落后于 `next`）。
   * 检测失败为 null。
   */
  latest: string | null
  /** `latest` 命中的 dist-tag 名（如 `next`；没有任何 tag 指向它时为 null）。 */
  latestTag: string | null
  /** 官方最新是否高于本机池最高版本（两边都有值才可能 true）。 */
  updateAvailable: boolean
  /** 本次检测时间（ISO）。 */
  checkedAt: string
  /** 结果是否来自 TTL 内缓存。 */
  cached: boolean
  /** 检测失败原因（有值 = 没查到，**不得**当成"已是最新"）。 */
  error?: string
}

/** 实例列表视图元素（管理面板：独立于档案的展示形态——host/self/离线覆盖）。 */
export interface ConsoleInstanceViewItem {
  /** 稳定实例 id。 */
  id: string
  /** 展示名。 */
  name: string
  /** 可达地址（launch 配置补充，跳转用）。 */
  addr: string
  /** 在线状态（含离线覆盖）。 */
  status: 'online' | 'offline'
  /**
   * 实例**自报的运行内核版本**（管理端探测实例 `/api/channel/identity` 取得；仅在线有值，
   * 离线为 undefined）。显示顺序：自报优先，缺了才回退 {@link runtimeVersion}。
   */
  version?: string
  /**
   * 该实例**磁盘上实际挂的 runtime 池版本**（读 profile 目录的池软链；实例自带安装时为
   * undefined）。与 `version`（实例自报，仅在线有）不同，这个**离线也算得出来**——
   * 只作离线兜底，不是权威来源。
   */
  runtimeVersion?: string
  /** 归属者用户 id（全部实例皆 personal）。 */
  owner?: string
  /** 实例类型。 */
  type?: 'normal' | 'shared' | 'host'
  /** 所属主机名（launch 配置补充）。 */
  host?: string
  /** 当前实例（管理端自己，UI 跳转排除）。 */
  self?: boolean
}

/** 实例列表视图（管理面板：实例 + 主机守护分开）。 */
export interface ConsoleInstanceView {
  /** 实例列表（不含 host-* 守护）。 */
  instances: ConsoleInstanceViewItem[]
  /** 主机守护（host<id>，UI 分别呈现）。 */
  hosts: HostRecord[]
}

/** 新主机引导结果（半自动部署：生成部署物 + SSH 引导命令，用户执行）。 */
export interface BootstrapResult {
  ok: boolean
  error?: string
  /** 实例令牌（32 hex；仅引导前可见一次）。 */
  token?: string
  /** 实例 id（agent-<id> 部署物名）。 */
  instanceId?: string
  /** 主机别名（可选；写入部署物 .dsh-alias，随引导命令传到目标机）。 */
  alias?: string
  /** 生成的 agent profile 目录名。 */
  profileDir?: string
  /** SSH 引导命令序列（scp 推 profile → ssh 起 headless daemon → 注册）。 */
  sshCommands?: string[]
}

/** 升级批次条目结果（单实例；console 编排视角：下发/路由结果）。 */
export interface UpgradeItemResult {
  /** 实例 id。 */
  instanceId: string
  /** 下发/路由是否成功（ok=true 仅代表已交给守护执行；完成经实例状态/事件呈现）。 */
  ok: boolean
  /** 失败原因（未路由/守护不可达等）。 */
  error?: string
}

/** 统一升级批次结果（一次选多个实例 → 各实例下发结果）。 */
export interface UpgradeBatchResult {
  results: UpgradeItemResult[]
}

/**
 * 部署新实例请求（console → daemon，期望状态声明）。
 * daemon 复用本地已装发行包：建 dshHome + patch 实例化 + daemonStart。
 */
export interface DeployInstanceRequest {
  /** 目标 daemon 的 relay agent 名（如 host1）。 */
  host: string
  /** 新实例 id（如 web6）。 */
  instanceId: string
  /** 实例展示名（缺省 = instanceId）。 */
  name?: string
  /** 发行包版本（实例 profile 版本引用）。 */
  version: string
  /** 实例 profile 名（如 web）。 */
  profile: string
  /** 实例 DSH_HOME 目录（如 ~/.dsh-web6）。 */
  dshHome: string
  /** 实例访问地址（跳转用，如 http://127.0.0.1:3086）。 */
  addr?: string
  /** 实例访问端口（webserver；如 3086）。 */
  port?: number
  /** 实例令牌（32 hex，注册/心跳校验；daemon 写入实例 patch）。 */
  token: string
  /** 额外环境变量（如 DSH_CHANNEL_ID/DSH_CONSOLE_ADDR）。 */
  env?: Record<string, string>
}

/** 日志文件元信息（listLogFiles 元素）。 */
export interface LogFileMeta {
  /** 日志标识（实例 id 或 'daemon'）。 */
  id: string
  /** 文件路径（debug/展示用；非读取接口参数）。 */
  path: string
  /** 文件大小（字节）。 */
  size: number
  /** 最后修改时间（epoch ms）。 */
  mtime: number
}

/** 日志读取目标：守护自身 or 指定实例（白名单由 role.instances/launch 校验）。 */
export type LogTarget =
  | { kind: 'daemon' }
  | { kind: 'instance'; instanceId: string }

/** 日志读取选项。 */
export interface LogReadOptions {
  /** 从文件尾部倒推 N 行（默认 200，0=全文）。 */
  tail?: number
  /** 最大字节数（默认 512KB，0=不限）。 */
  maxBytes?: number
}

/** 日志级别（结构化日志，降序优先级）。 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** 单条结构化日志记录（JSONL 落盘 / readLog 返回）。 */
export interface LogRecord {
  /** ISO 时间戳。 */
  ts: string
  /** 记录来源角色。 */
  role: 'console' | 'daemon' | 'instance'
  /** 日志级别（文本日志宽松解析时为 null）。 */
  level: LogLevel | null
  /** 日志域/模块（如 'console' / 'daemon' / 实例 id）。 */
  scope: string
  /** 来源实例 id（实例 stdout 记录专用；daemon/console 一般为空）。 */
  instanceId?: string
  /** 记录类别（如 'admin' = 管理事件：状态变更与失败异常；缺省 = 运行日志）。 */
  category?: string
  /** 日志正文。 */
  msg: string
}

/** 日志读取结果。 */
export interface LogReadResult {
  /** 解析后的记录列表（tail 取最后 N 条）。 */
  records: LogRecord[]
  /** 跨实例转发/读取失败的原因（有值 = 本次读取没成功，别当"没有日志"）。 */
  error?: string
  /** 文件中非空行总数。 */
  total: number
  /** 是否被 maxBytes 截断（true=内容不全）。 */
  truncated: boolean
}

/** 日志列表视图：守护 + 实例（实例列表由 launch 顺序稳定）。 */
export interface LogFileList {
  /** 守护自身日志（如有；可能 null = 未生成过）。 */
  daemon: LogFileMeta | null
  /** 实例日志列表（按 launch 配置顺序；缺日志文件 = 跳过）。 */
  instances: LogFileMeta[]
}

/** 升级事务步骤（进度展示顺序）。 */
export type UpgradeStep =
  | 'snapshot'   // 快照（升级前状态 = 回滚点）
  | 'align'      // 对齐守护发行包源
  | 'restart'    // 滚动重启
  | 'health'     // 健康探测
  | 'rollback'   // 失败回滚
  | 'done'       // 完成（成功或失败终态）

/** 升级状态（daemon 落盘 + console @Remote 查询）。 */
export interface UpgradeStatus {
  /** 实例 id。 */
  instanceId: string
  /** 当前步骤（进度条用）。 */
  step: UpgradeStep
  /** 步骤是否完成。 */
  done: boolean
  /** 目标版本。 */
  version: string
  /** 是否成功（终态）。 */
  ok?: boolean
  /** 错误/回滚信息（失败时）。 */
  error?: string
  /** 是否已回滚。 */
  rolledBack?: boolean
  /** 本步骤开始时间（epoch ms）。 */
  ts: number
  /** 最近事件消息（过程日志用，如"快照完成"）。 */
  message: string
}

// 通信面（原 dsh-channel）出现在 @Remote 签名里的边界类型：typert generator 要求
// 边界类型从公共非根子路径导出（本文件即 `./types`），故在此转发。
export type { InstanceIdentity } from './channel/types.js'
