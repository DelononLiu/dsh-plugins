/**
 * dsh-console：管理组件（纯服务端）——主机/实例档案、生命周期、部署编排、
 * inbox/投递、总览数据。控制面：决策与编排在此，执行在远端。
 *
 * 一个包三角色，角色 = 部署位置（见
 * .agents/notes/proposed/architecture/2026-08-22-daemon-host-supervisor.md）：
 * - console（默认）：管理端——档案/inbox/HTTP API/编排（决策面）；
 * - daemon：主机守护——spawn/kill/追踪本机实例（执行面）；
 * - instance：实例自退兜底——收到 stop/restart 退出进程（执行面）。
 *
 * 实例管理服务提供者：`InstanceRecord` 在 channel 的 `InstanceIdentity` 上
 * 扩展 owner/type/host/version；消费者（如 dsh-quick-nav；当前未随任何 profile
 * 加载）经 type-only import + Typert ctx.remote 消费（运行时零依赖）。
 *
 * v1 为**进程内实现**：档案与 inbox 存内存（持久化后续）；生命周期指令经
 * channel.sendControl 下发（console 编排，daemon/instance 执行）。
 * @module dsh-console
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import ChannelService, {
  Config as ChannelConfigSchema,
  hostAgentId,
  instanceIdFromEnv,
  isHostAgent,
  type Config as ChannelConfig,
  type ControlCommand,
  type ControlOutcome,
  type InstanceIdentity,
  type WorkerInstanceReport,
  type WorkerReport,
} from './channel/index.js'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { randomUUID, randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer } from 'node:http'
import { execFileSync, spawn, exec, type ChildProcess } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, resolve, sep } from 'node:path'
import { join } from 'node:path'
import { connect } from 'node:net'
import {
  findInstance as findRegistryInstance,
  hostId,
  instancesUsingVersion,
  listInstances as listRegistryInstances,
  loadRegistry,
  registryPath,
  saveRegistry,
  upsertInstance,
  type InstanceEntry,
  type Registry,
} from './registry.js'
import { currentRuntimeVersion, kernelVersionAt, linkRuntimeInto, runtimeReady } from './runtimes.js'
import { importRuntime, installKernelFromNpm, listRuntimes, poolRoot, removeRuntime, runtimeDir, verifyRuntime } from './runtimes.js'
import { resolveKernelVersion } from './kernel-version.js'
import { detectKernelUpdate } from './kernel-update.js'
import { archiveInstance, deleteGuard, restoreInstance } from './lifecycle.js'

// Remote 边界类型从 ./types 子路径导出（typert generator 规则）——唯一来源，
// index 本地引用经 import type，re-export 供外部消费。
import type {
  BootstrapResult, ControlResult, ConsoleInstanceView, DeployInstanceRequest, HostRecord, InstanceRecord, InstanceType,
  KernelUpdateInfo,
  LogFileList, LogFileMeta, LogLevel, LogReadOptions, LogReadResult, LogRecord, LogTarget,
  RuntimePoolView, UpgradeBatchResult, UpgradeItemResult, UpgradeStatus, UpgradeStep,
} from './types.ts'
export type * from './types.ts'
export type { BootstrapResult, ControlResult, ConsoleInstanceView, HostRecord, InstanceRecord, InstanceType } from './types.ts'

/** 系统事件消息（inbox，聚焦系统级消息——升级/任务/健康/部署）。 */
export interface InboxMessage {
  /** 消息 id。 */
  id: string
  /** 归属用户（owner 隔离）。 */
  owner: string
  /** 来源实例 id。 */
  sender: string
  /** 消息类型（upgrade.done / task.result / health.alert / deploy.event…）。 */
  type: string
  /** 标题。 */
  title: string
  /** 正文。 */
  body: string
  /** 产生时间（epoch ms）。 */
  ts: number
  /** 已读。 */
  read: boolean
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    console: ConsoleService
  }
}

/** 实例启动规格（守护拉起离线实例用；console 端经 host 寻址目标守护）。 */
export interface LaunchSpec {
  /** 目标主机守护的 relay agent 名（如 host-lab1；console 端填写，daemon 端忽略）。 */
  host?: string
  /** 实例访问地址（跳转用，如 http://127.0.0.1:3083；channel 发现的 addr 为空时填充）。 */
  addr?: string
  /** DSH_HOME 目录（实例数据根）。 */
  dshHome: string
  /** profile 名（如 web）。 */
  profile: string
  /** 端口（记录/校验用，可选）。 */
  port?: number
  /** 额外环境变量（如 DSH_CHANNEL_ID / DSH_CONSOLE_ADDR）。 */
  env?: Record<string, string>
  /** 引用的 runtime 池版本（内核版本；空 = 实例自带安装，见 runtime 池模型）。 */
  version?: string
  /**
   * console 端：本机守护自启（只对 host-* 条目有意义）——管理端启动后该守护
   * 控制面不可达即按 {@link profile} 拉起。守护与 web 是**同一 DSH_HOME 下的两个
   * profile**（`dsh --profile daemon`），故 DSH_HOME 缺省继承管理端本进程。
   * 缺省 false：不自启（多机守护由目标主机自行常驻）。
   */
  autoStart?: boolean
}

/**
 * 插件角色（部署位置）：console=管理端 / daemon=主机守护 / instance=实例自退 /
 * agent=被引导的执行面主机（只提供通信面，不启管理面）。
 */
export type ConsoleRole = 'console' | 'daemon' | 'instance' | 'agent'

/** 插件配置。 */
export interface Config {
  /** 角色：console（管理端，默认）/ daemon（主机守护）/ instance（实例自退）。 */
  role?: ConsoleRole
  /** console 端：实例启动规格（instanceId → 拉起信息；start 且实例离线时经目标守护拉起）。 */
  launch?: Record<string, LaunchSpec>
  /** daemon 端：本机主机 id（守护 agent 名 = host-<hostId>）。 */
  hostId?: string
  /** daemon 端：本机实例清单（守护只管理清单内的实例）。 */
  instances?: Record<string, LaunchSpec>
  /** daemon 端：本机控制 HTTP 端口（headless 也有 addr，管理端可直连；缺省不开）。 */
  controlPort?: number
  /**
   * daemon 端：实例模板 dshHome（deploy 新实例的复制源——含已装发行包
   * node_modules + profile 骨架）。测试/开发机 = 同机一个完整 dshHome
   * （如 ~/.dsh-web3）；生产 = 发行包预置的模板 home。
   */
  templateHome?: string
  /**
   * 通信面（原 dsh-channel 的 Config）：`role: 'agent'` 时只挂这一面。
   * 合并后本包同时提供 `ctx.channel`（通信）与 `ctx.console`（管理）。
   */
  channel?: ChannelConfig
}

/** 运行时 schema。 */
export const Config = z.object({
  role: z.union([z.const('console'), z.const('daemon'), z.const('instance'), z.const('agent')]).default('console'),
  launch: z.any().default(undefined),
  hostId: z.string().default(''),
  instances: z.any().default(undefined),
  controlPort: z.number().default(0),
  templateHome: z.string().default(''),
  // 通信面（原 dsh-channel 的 Config）：嵌套一层，与角色同为该 profile 条目的配置。
  channel: ChannelConfigSchema.default({}),
}) as z<Config>

/** 解析控制指令的动作（可测纯函数）：exit=重启/停止；running=已在运行；pending=v1 占位。 */
export function resolveControlAction(command: ControlCommand): 'exit' | 'running' | 'pending' {
  switch (command.type) {
    case 'restart':
    case 'stop':
      return 'exit'
    case 'start':
      return 'running'
    case 'upgrade':
    case 'deploy':
      return 'pending'
    default:
      return 'pending'
  }
}

/** 控制路由（console 决策面）：给定在线状态与守护配置，确定执行路径。 */
export type ControlRoute =
  | { action: 'noop' }
  | { action: 'daemon'; daemonAgent: string; command: 'start' | 'stop' | 'restart' }
  | { action: 'instance'; command: 'stop' | 'restart' }
  | { action: 'error'; reason: string }

/** 解析控制路由（可测纯函数）：start 有守护→守护（守护侧幂等，绕开 broker TTL 滞后）；
 * stop/restart 有守护→守护；无守护在线→实例自退兜底。 */
export function resolveControlRoute(
  command: 'stop' | 'start' | 'restart',
  online: boolean,
  daemonAgent: string | undefined,
): ControlRoute {
  switch (command) {
    case 'start':
      // 有守护配置一律发守护：守护侧幂等（已在运行则忽略）；不依赖 broker 在线判断
      // （进程死后 90s TTL 内 broker 仍标 online，会导致 start 误判 noop 不投递）。
      if (daemonAgent) return { action: 'daemon', daemonAgent, command: 'start' }
      if (online) return { action: 'noop' }
      return { action: 'error', reason: '实例离线且无守护配置' }
    case 'stop':
      if (!online) return { action: 'noop' }
      if (daemonAgent) return { action: 'daemon', daemonAgent, command: 'stop' }
      return { action: 'instance', command: 'stop' }
    case 'restart':
      if (daemonAgent) return { action: 'daemon', daemonAgent, command: 'restart' }
      if (online) return { action: 'instance', command: 'restart' }
      return { action: 'error', reason: '实例离线且无守护配置' }
  }
}

/** per-instance 操作状态（busy 锁：防并发指令交错；start/restart/upgrading 共用）。 */
type InstanceOp = 'starting' | 'restarting' | 'upgrading'

/** 等待毫秒。 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 端口是否空闲（无监听者）；连接失败/超时视为空闲。 */
function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port })
    const done = (free: boolean): void => {
      socket.destroy()
      resolve(free)
    }
    socket.once('connect', () => done(false))
    socket.once('error', () => done(true))
    socket.setTimeout(2000, () => done(true))
  })
}

/** 离线覆盖（UI 即时显示）：op=stop/restart 发出后标记；restart 窗口超时或实例真离线时过期。 */
export interface OfflineOverride {
  op: 'stop' | 'restart'
  ts: number
}

/**
 * 应用离线覆盖到实例状态（可测纯函数）：broker 对下线判定有 TTL 滞后
 * （默认 90s），stop/restart 发出后本地强制显示 offline 直到覆盖过期。
 * @returns expired=true 表示覆盖可清除（实例真离线，或 restart 窗口已过）。
 */
export function applyOverrideStatus(
  status: 'online' | 'offline',
  override: OfflineOverride | undefined,
  now: number,
  restartOverrideMs: number,
): { status: 'online' | 'offline'; expired: boolean } {
  if (override === undefined) return { status, expired: false }
  if (override.op === 'stop') {
    // 实例真离线（broker TTL 判定）→ 覆盖不再必要，可清除。
    if (status === 'offline') return { status: 'offline', expired: true }
    return { status: 'offline', expired: false }
  }
  // restart：窗口内显示离线（重启中），窗口后清除并回到 channel 状态。
  if (now - override.ts > restartOverrideMs) return { status, expired: true }
  return { status: 'offline', expired: false }
}

/**
 * 管理服务（实例管理服务提供者 + 生命周期执行者）：档案、生命周期编排、inbox。
 * 角色决定执行面：console 决策编排；daemon 本机进程管理；instance 自退。
 */
export class ConsoleService extends TypertRemoteService {
  static Config = Config
  /** 注入通信面：`ctx.channel` 由本包入口（合并后的通信面）先挂载；webServer 经 ctx.inject 等待（daemon/instance 角色不装也能加载）。 */
  static inject = ['channel']
  /** 停止宽限（ms）：SIGTERM 后仍未退出则 SIGKILL。 */
  private static readonly KILL_GRACE_MS = 5000
  /** 重启看门狗（ms）：kill 后进程始终不退则解锁，防 busy 锁永久泄漏。 */
  private static readonly RESTART_WATCHDOG_MS = 20000
  /** 非守护实例自退等待（ms，port 未知时）：覆盖实例收件周期（默认 30s）+ 自退 + 余量。 */
  private static readonly STOP_SELF_EXIT_WAIT_MS = 35000
  /** 端口释放轮询上限（500ms/轮，共 30s）。 */
  private static readonly STOP_POLL_LIMIT = 60
  /** restart 离线覆盖窗口（ms）：重启中显示离线，窗口后回到 channel 状态。 */
  private static readonly RESTART_OVERRIDE_MS = 15000
  /** 实例启动控制宽限（ms）：启动窗口内忽略 stop/restart——broker 消息队列
   * 持久补投，迟到的旧指令会在"起来就被杀"循环里杀死刚拉起的实例。
   * 需覆盖 relay recv 周期（5s）与首轮积压消费的余量。 */
  private static readonly STARTUP_CONTROL_GRACE_MS = 45_000
  /** 管理端直连探测周期（ms）：需小于 channel heartbeatTimeoutMs（30s），
   * 否则在线实例在探测间隙被 sweep 误标离线。 */
  private static readonly PROBE_INTERVAL_MS = 15_000
  /** 直连探测请求超时（ms）：目标 hang 时中止，避免挂起请求堆积。 */
  private static readonly PROBE_TIMEOUT_MS = 5_000
  /** 宿主状态同步周期（ms）：拉取守护本机视图并入实例表（同机 local 模式的状态来源）。 */
  private static readonly HOST_SYNC_INTERVAL_MS = 5_000
  /** 本机守护自启：补齐检查周期（ms）——探活失败即尝试拉起（幂等，见 spawn 宽限）。 */
  private static readonly DAEMON_ENSURE_INTERVAL_MS = 10_000
  /** 本机守护自启：spawn 后视为"启动中"的宽限（ms）——窗口内探活失败不重复拉起
   * （守护要装插件、开控制端口、注册，启动不是瞬时的；不设宽限 = 拉起风暴）。 */
  private static readonly DAEMON_START_GRACE_MS = 30_000
  /** 本机守护自启：拉起前必须从本进程 env 剔除的变量（同 `dsh-profile.sh` 的纪律）。
   * DSH_CHANNEL_ID = 本实例身份（守护继承会顶掉管理端 id，而守护必须是 `host-<hostId>`，
   * 故剔除后重设）；DSH_SESSION_ID 等会话变量与 DSH_SHELL/DSH_WEB_URL/DSH_WEB_MODE
   * 宿主变量 = 带过守护会让它派生的 shell 指向管理端的会话与 home。 */
  private static readonly DAEMON_ENV_DENY = [
    'DSH_CHANNEL_ID',
    'DSH_SESSION_ID',
    'DSH_SESSION_JSONL',
    'DSH_SHELL',
    'DSH_WEB_URL',
    'DSH_WEB_MODE',
  ] as const
  /** 升级：快照保留份数（滚动删旧；最新一份即回滚点）。 */
  private static readonly UPGRADE_SNAPSHOT_KEEP = 3
  /** 升级：kill 旧进程后等待退出的宽限（ms），超时补 SIGKILL。 */
  private static readonly UPGRADE_EXIT_MS = 8_000
  /** 升级：重启后健康探测轮询上限（500ms/轮，共 40s）。 */
  private static readonly UPGRADE_PROBE_LIMIT = 80
  /** 升级：无端口实例 spawn 后视为健康的等待宽限（ms）。 */
  private static readonly UPGRADE_HEALTH_GRACE_MS = 15_000

  /** spawn 实现（测试可替换为伪子进程；生产 = node:child_process.spawn）。 */
  static spawnImpl: typeof spawn = spawn
  /** lsof 执行实现（测试可替换；生产 = node:child_process.exec）。 */
  static execImpl: typeof exec = exec
  /** 端口空闲探测实现（测试可替换为确定性实现；生产 = isPortFree）。 */
  static portFreeImpl: (port: number) => Promise<boolean> = isPortFree
  /**
   * 实例自报运行版本探测（测试可替换）：GET `/api/channel/identity` → `version`。
   * 拿不到（未应答/老实例无此端点）返回 null——不编造版本。
   */
  static identityProbeImpl: (port: number) => Promise<string | null> = async (port) => {
    try {
      const res = await ConsoleService.fetchImpl(`http://127.0.0.1:${port}/api/channel/identity`, {
        signal: AbortSignal.timeout(2_000),
      })
      if (!res.ok) return null
      const body = (await res.json()) as { version?: unknown }
      return typeof body.version === 'string' ? body.version : null
    } catch {
      return null
    }
  }
  /** 测试钩子：快照后/应用前抛错，验证升级失败自动回滚（生产不设置）。 */
  static upgradeApplyError?: Error
  /**
   * 实例依赖安装实现（可注入，测试用）：默认在实例 profile 目录跑 `npm install`。
   * 模板只带三件套（package.json + patch + lock），**不含 node_modules**——不装依赖
   * 的实例起不来（实机验收发现）。装完再链接池，保证官方作用域由池覆盖。
   */
  /** 直连守护控制面的 HTTP 实现（可注入，测试用；默认全局 fetch）。 */
  static fetchImpl: typeof fetch = fetch
  /** 内核 runtime 安装实现（可注入，测试用）：默认 npm 安装到池内 staging 再导入。 */
  static kernelInstallImpl: typeof installKernelFromNpm = installKernelFromNpm

  /** 删除前等待实例进程退出的上限（超时即放弃归档，绝不归档活实例）。 */
  static DELETE_STOP_TIMEOUT_MS = 5_000

  static installImpl: (profileDir: string) => void = (profileDir) => {
    // 优先 pnpm（本仓库的包管理语义：link:/peer 宽松）；不在 PATH 时回退 npm +
    // --legacy-peer-deps（我们的包声明官方 peer，npm 默认严格校验会 ERESOLVE——实测）。
    try {
      execFileSync('pnpm', ['install', '--prefer-offline', '--reporter=silent'], { cwd: profileDir, stdio: 'pipe' })
      return
    } catch (pnpmError) {
      try {
        execFileSync('npm', ['install', '--no-audit', '--no-fund', '--legacy-peer-deps', '--loglevel', 'error'], { cwd: profileDir, stdio: 'pipe' })
        return
      } catch (npmError) {
        throw new Error(`pnpm 与 npm 均失败：pnpm=${pnpmError instanceof Error ? pnpmError.message : String(pnpmError)}；npm=${npmError instanceof Error ? npmError.message : String(npmError)}`)
      }
    }
  }

  /**
   * 解析本进程启动用的 dsh 命令（daemon 拉起实例时用它，保证同内核版本）。
   * daemon 是 `node <dsh-bin> --profile <p>` 启动——process.argv[1] 即 dsh bin
   * 路径（shebang 可执行，可直接 spawn）。判定：argv[1] 路径片段含 'dsh'
   * （如 .../.bin/dsh 或 .../@deepseek-ai/dsh/lib/bin.js）；测试直调时 argv[1]
   * 是测试文件（无 dsh）→ fallback 'dsh'（PATH，测试里 spawnImpl 已 mock）。
   * 用自身 dsh 避免 PATH 全局旧版（rc.2）拉起实例版本错配。
   */
  static selfDshCommand(): string {
    const argv1 = process.argv[1]
    if (argv1 !== undefined) {
      // basename 或路径含 dsh 标记 → 视为 dsh bin。
      const base = argv1.split(/[\\/]/).pop() ?? ''
      if (base.includes('dsh')) return argv1
    }
    return 'dsh'
  }

  /** 主机档案表。 */
  private readonly hosts = new Map<string, HostRecord>()
  /** 实例档案表（含管理扩展）。 */
  private readonly instances = new Map<string, InstanceRecord>()
  /** inbox：owner → 消息列表（实例级，按 owner 隔离）。 */
  private readonly inboxes = new Map<string, InboxMessage[]>()
  /** 订阅 channel task 平面（系统事件 → inbox）的 disposer。 */
  private readonly unsubscribe: () => void
  /** 控制指令接收（daemon/instance 角色）的 disposer。 */
  private unsubscribeControl: (() => void) | undefined
  /** daemon 角色：追踪的子进程（instanceId → 守护拉起的进程）。 */
  private readonly children = new Map<string, ChildProcess>()
  /** console 角色：本机守护自启——已拉起的主机（host agent 名 → spawn 时刻 ms），防重拉风暴。 */
  private readonly daemonSpawns = new Map<string, number>()
  /** console 角色：自启检查是否在途（异步探活期间不重入）。 */
  private ensuringDaemons = false
  /**
   * daemon 角色：运行时实例清单（deploy 动态加入；初始 = config.instances 静态）。
   * 只读处经 {@link instanceSpec} 查询（静态 + 动态合并）。deploy 出来的实例
   * 落盘 `<daemon root>/instances.json`，daemon 重启时经 {@link loadDeployedInstances}
   * 恢复；启动对账结果见 {@link reconcileResult}。
   */
  private readonly runtimeInstances = new Map<string, LaunchSpec>()
  /** daemon 角色：本机控制端口是否真的在监听（false = 同机直连控制不可用）。 */
  private controlServerUp = false
  /** daemon 角色：控制端口绑定失败原因（空 = 正常）。 */
  private controlServerError = ''
  /** daemon 角色：启动对账结果（{@link reconcileInstances} 写入）。 */
  private reconcileReport: Array<{ id: string; state: 'online' | 'offline' | 'orphan'; detail: string }> = []
  /** daemon 角色：启动对账任务（端口探测最长 2s/实例，异步；{@link reconcileReady} 可等）。 */
  private reconcileTask: Promise<void> | undefined
  /** per-instance 操作锁（start/restart 进行中；防积压指令交错 spawn）。 */
  private readonly ops = new Map<string, InstanceOp>()
  /** UI 离线覆盖（stop/restart 发出后即时显示 offline，绕开 broker TTL 滞后）。 */
  private readonly offlineOverride = new Map<string, OfflineOverride>()
  /** 实例进程启动时刻（启动窗口过滤用）。 */
  private readonly startedAt = Date.now()
  /** 本进程正在跑的内核版本（管理端自己即同进程实例的自报值；拿不到为空）。 */
  private readonly selfKernelVersion: string | undefined = resolveKernelVersion()

  /**
   * 关键事件落盘：terminal console.log + 进程内日志双写。
   * - console.log(msg)：终端可见（daemon/instance 自身进程输出）；
   * - Logger.record(role, …)：结构化 JSONL 落盘（ts/role/level/scope/msg，可搜索/过滤）；
   * - Logger.append(role, msg)：保留纯文本 `[ISO] msg` 镜像（老 .log 读取器兼容）。
   * 落盘路径由 {@link Logger.resolvePath} 按 role 决定（daemon → daemon.log、
   * console → console.log；instance 不落盘——stdin/out 已被守护收集）。
   * level 缺省按字面标记表 {@link deriveLogLevel} 推导（本库消息为固定中文串）。
   * @param msg - 日志正文。
   * @param extra - 结构化附加字段（level 覆盖推导；scope 标记模块/域，缺省 'console'）。
   */
  /**
   * 管理事件落盘（结构性事实，不是调试日志）：状态变更操作与其失败异常。
   * 与运行日志同一条 JSONL（`category: 'admin'`），复用现有查看器；
   * 判据：**只记改变状态的操作 + 失败/异常**，只读动作（查看/刷新/跳转）不记。
   */
  private adminEvent(action: string, target: string, ok: boolean, actor: string, detail = '', state?: 'ok' | 'accepted'): void {
    const role = this.config.role === 'daemon' ? 'daemon' : 'console'
    // 「已受理」≠ 成功：下发型操作（异步）只记受理，真实结果由执行面另记一条（review 阻塞 3）。
    const verdict = !ok ? '失败' : (state === 'accepted' ? '已受理' : '成功')
    Logger.record(role, {
      level: ok ? 'info' : 'error',
      scope: 'admin-event',
      category: 'admin',
      msg: `${actor} ${action} ${target} → ${verdict}${detail !== '' ? `（${detail}）` : ''}`,
    })
  }

  private log(msg: string, extra?: { level?: LogLevel; scope?: string; instanceId?: string }): void {
    console.log(msg)
    const role = this.config.role ?? 'console'
    const level = extra?.level ?? deriveLogLevel(msg)
    const scope = extra?.scope ?? 'console'
    Logger.record(role, {
      level,
      scope,
      msg,
      ...(extra?.instanceId !== undefined ? { instanceId: extra.instanceId } : {}),
    })
    // 纯文本镜像：JSONL 语义与历史 .log 读取/外部工具双轨共存（不静默丢 append）。
    Logger.append(role, msg)
  }

  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'console')
    // 管理端即实例发现权威源：launch 配置（实例矩阵）逐条注册进 channel；
    // daemon 角色把 instances 清单（本机管理实例）同样注册——否则 daemon 的
    // channel 实例表为空（去 broker 发现后无 peers），在线判定恒 false，
    // restart 走"离线直接拉起"不杀旧进程 → 端口冲突。
    // 有 addr → callRemote 直连优先；无 addr（守护/NAT 后）→ 注册留空 addr，
    // daemon 角色：先恢复部署清单（deploy 出来的实例落盘 instances.json）——
    // 恢复后与静态清单一起 declare/探测，重启不再是"清单丢、进程变孤儿"。
    if (config.role === 'daemon') this.loadDeployedInstances()
    // callRemote 自动走 broker 兜底（若无 broker 则不可达，属预期）。
    const specs = config.launch ?? (config.role === 'daemon' ? this.allInstanceSpecs() : config.instances)
    if (specs) {
      for (const [id, spec] of Object.entries(specs)) {
        // 管理端用配置 addr；daemon 本机实例用 127.0.0.1:port 构造 addr（同机直连）。
        const addr = config.launch
          ? (spec.addr ?? '')
          : (typeof spec.port === 'number' ? `http://127.0.0.1:${spec.port}` : '')
        // declare（管理端声明）：不校验 agent token（register 的 token 校验是
        // agent 自证身份契约；配置清单声明不受 tokens 配置影响）。
        // 初始 online（声明即身份 + 直连前提）——但构造尾部立即首轮 probe，
        // 不可达实例马上被 setStatus(offline)，消除"重启即全绿"的假在线窗口。
        // 状态口径：有可探测地址才敢报在线；无端口的条目（headless/legacy 未登记端口）
        // 不可验证 → 记离线，不做乐观在线（实测：未运行的 web 曾因"声明即在线"而假绿）。
        const status = addr !== '' ? 'online' as const : 'offline' as const
        ctx.channel.declare({ id, name: id, addr, status })
      }
    }
    // 直连状态探测（管理端 launch / daemon 本机 instances 通用）：可达 → heartbeat
    // 续期 online；**不可达 → setStatus(offline) 立即离线**（不等 sweep 超时——
    // 否则声明即 online 后，实例挂了要 heartbeatTimeoutMs 才转灰，UI 假绿）。
    // declare 后立即首轮 probe（不等 setInterval 首拍 15s），重启瞬间即反映真实状态。
    if (config.launch || config.instances !== undefined || (config.role === 'daemon' && this.runtimeInstances.size > 0)) {
      this.probeLaunch()
      const probeTimer = setInterval(() => this.probeLaunch(), ConsoleService.PROBE_INTERVAL_MS)
      probeTimer.unref?.()
      ctx.effect(() => () => clearInterval(probeTimer))
    }
    // daemon 启动对账（异步；报告端口占用与疑似孤儿，不阻塞启动）。任务句柄留存：
    // 端口探测每实例最长 2s，消费方（注册上报/测试/UI）应 await reconcileReady()
    // 而不是猜时间窗。
    if (config.role === 'daemon') this.reconcileTask = this.reconcileInstances()
    // 系统事件消息：订阅 channel task 平面，落入各 owner 的 inbox。
    this.unsubscribe = ctx.channel.subscribe('task', (event) => {
      if (event.type.startsWith('system.')) {
        this.postSystemMessage(event.type, event.payload as Record<string, unknown>)
        // 升级结果事件 → 同步档案版本（守护完成/回滚后的权威结果）。
        // 注意：事件仅进程内可达（channel 事件不跨 relay）——跨进程结果以实例
        // 在线状态 + 实例 profile .dsh-upgrade-result.json 为准（见 emitUpgradeResult）。
        if (event.type === 'system.upgrade.result') {
          const payload = (event.payload ?? {}) as { instanceId?: string; ok?: boolean; version?: string; error?: string; rolledBack?: boolean }
          this.log(`[dsh-console] 收到升级结果事件（进程内）: ${payload.instanceId ?? '?'} ok=${String(payload.ok)} version=${payload.version ?? ''}${payload.rolledBack ? '（已回滚）' : ''}${payload.error ? ` error=${payload.error}` : ''}`, { scope: 'upgrade' })
          if (typeof payload.instanceId === 'string' && typeof payload.version === 'string') {
            const record = this.getInstanceRecord(payload.instanceId)
            if (record) {
              this.setInstanceRecord({
                ...record,
                version: payload.version,
                health: payload.ok ? 'upgraded' : (record.health ?? 'rollback'),
              })
            }
          }
        }
      }
    })
    ctx.effect(() => this.unsubscribe)
    switch (config.role) {
      case 'daemon':
        // 主机守护：处理 start/stop/restart，本地 spawn/kill 清单内实例。
        this.unsubscribeControl = ctx.channel.onControl((command, from) => this.handleDaemonControl(command, from))
        ctx.effect(() => this.unsubscribeControl!)
        // 多机：向 hub 上报本机实例状态（周期注册即保活；指令经长轮询取回本地执行）。
        if (ctx.channel.channelMode === 'worker') {
          const disposeReport = ctx.channel.setWorkerReport(() => this.workerReport())
          ctx.effect(() => disposeReport)
        }
        // 本机控制端口（headless 也有 addr）——管理端经 launch 配置的 daemon addr 直连
        // （官方 client-request 信封，与 callRemote 直连路径一致；无 broker 也能管理本机实例）。
        if (config.controlPort) this.startControlServer(config.controlPort)
        break
      case 'instance':
        // 实例自退兜底：收到 stop/restart 退出进程（重启由守护拉起）。
        this.unsubscribeControl = ctx.channel.onControl((command, from) => this.handleInstanceControl(command, from))
        ctx.effect(() => this.unsubscribeControl!)
        break
      default: {
        // console 角色（多机 hub）：worker 注册落档案（归属 + 状态）并入 inbox。
        const unsubscribeRegister = ctx.channel.onRegister((report) => this.handleWorkerRegister(report))
        ctx.effect(() => unsubscribeRegister)
        // 状态同步（同机 local 模式）：本管理端看不到的实例（新模型创建、不在 launch 表）
        // 的状态由宿主守护给出——直连守护控制端口拉它的本机视图，避免 UI 把在跑的实例
        // 一律显示离线。多机 hub 模式下由 worker 注册载荷上报，两条路径互补。
        void this.syncHostStatuses()
        const hostSyncTimer = setInterval(() => void this.syncHostStatuses(), ConsoleService.HOST_SYNC_INTERVAL_MS)
        hostSyncTimer.unref?.()
        ctx.effect(() => () => clearInterval(hostSyncTimer))
        // 本机守护自启：管理端起来了就保证执行面（守护）在跑——launch 表里 autoStart
        // 的 host-* 条目探活失败即拉起（守护是同一 DSH_HOME 下的另一个 profile）。
        // 不等人手先起守护：否则 UI 的 start 离线实例没有执行面，只能一直转圈。
        void this.ensureLocalDaemons()
        const daemonEnsureTimer = setInterval(() => void this.ensureLocalDaemons(), ConsoleService.DAEMON_ENSURE_INTERVAL_MS)
        daemonEnsureTimer.unref?.()
        ctx.effect(() => () => clearInterval(daemonEnsureTimer))
        // 等 webServer 服务可用后挂 HTTP 端点（ctx.inject 原生等待；
        // daemon/instance 角色部署的无 webserver profile 不会走到这里）。
        // 注意用注入后的 ctx（webServer 只在注入 fiber 的 scope 可见）。
        ctx.inject(['webServer'], (injected) => {
          // 启动注册是固定动作非审计事件——仅终端可见，不落盘（避免噪音刷屏审计日志）。
          console.log('[dsh-console] console 角色：webServer 可用，注册控制端点')
          const disposers = [
            injected.webServer.register({
              kind: 'exact',
              path: '/api/console/instances',
              handler: (req, res) => this.handleInstancesRoute(req, res),
            }),
            injected.webServer.register({
              kind: 'exact',
              path: '/api/console/control',
              handler: (req, res) => this.handleControlRoute(req, res),
            }),
          ]
          injected.effect(() => () => { for (const dispose of disposers) dispose() })
        })
      }
    }
  }

  /**
   * 实例列表视图（typert @Remote）：实例 + 主机守护分开返回（UI 分别呈现）。
   * 复用原 /api/console/instances 路由逻辑（进程内数据面）。
   */
  @Remote
  listInstances(): ConsoleInstanceView {
    let instances = this.ctx.channel.list()
    // 过滤已删除实例（墓碑）：注册表是权威源，channel 的实例表不会因删除自动收敛
    // ——不过滤就会把删掉的实例当活跃实例显示（幽灵行，实测踩到）。
    // 同时滤掉**守护档案**（role: daemon，下方合并处同规则）：它不是实例——没有
    // webserver/port/addr，存活证据在 `hosts` 一侧。两条路径都会把它带进来：
    // ① 注册表合并；② `syncHostStatuses` 把守护上报的本机视图并进 channel。只滤一条，
    // UI 仍会多出一行恒离线的 daemon（真机实测：只改①时幽灵行仍在）。
    try {
      const reg = loadRegistry()
      const gone = new Set(
        listRegistryInstances(reg, { includeDeleted: true })
          .filter((i) => i.status === 'deleted' || i.role === 'daemon')
          .map((i) => i.id),
      )
      if (gone.size > 0) instances = instances.filter((i) => !gone.has(i.id))
    } catch {
      /* 注册表不可读时不隐藏任何实例（宁可多显示，也不静默吞掉） */
    }
    // 加本机实例（console 端自己，channel 发现的是远端）。
    const self = this.ctx.channel.instanceId
    if (self !== undefined && !instances.some((i) => i.id === self)) {
      instances = [{ id: self, name: self, addr: '', status: 'online' as const }, ...instances]
    }
    // 注册表是实例清单的**权威源**：并入注册表内（非墓碑）但尚未向 channel 注册的实例。
    // 否则 UI 只显示 channel 发现过的实例（UI 自验实测：注册表 6 个、界面只 3 个）。
    // 状态记 offline（未注册 = 本管理端看不到它的心跳；不做乐观在线）。
    // 守护（role: daemon）除外：它是**执行面自身**（主机角色，无 webserver/port/addr），
    // 存活证据在 `hosts` 一侧（主机守护页由控制端口探活给出），并进实例表就只是一行
    // 恒离线的幽灵行（实测：注册表里的守护档案让 UI 多出一行永远"离线"的 daemon）。
    {
      const seen = new Set(instances.map((i) => i.id))
      try {
        const reg = loadRegistry()
        for (const e of listRegistryInstances(reg)) {
          if (e.role === 'daemon' || seen.has(e.id)) continue
          instances = [...instances, { id: e.id, name: e.name, addr: e.addr ?? '', status: 'offline' as const }]
          seen.add(e.id)
        }
      } catch { /* 注册表不可读：保持 channel 视图（不让 UI 空掉） */ }
    }
    const now = Date.now()
    // 应用离线覆盖（stop/restart 后即时显示 offline，绕开 broker TTL 滞后）；过期项清除。
    // 注册表兜底：不在 launch / 部署清单里的实例（例如纯 channel 注册的外部实例、
    // 或注册表并入但配置未列的离线行）也能算出磁盘 runtime 版本。读失败不影响列表。
    let registryForRuntime: Registry | undefined
    try { registryForRuntime = loadRegistry() } catch { registryForRuntime = undefined }
    const view = instances.map((inst) => {
      // 实例访问地址（channel 发现为空 → launch 配置 addr 补充，跳转用）与所属主机：
      // 归属以注册声明为准（多机），launch 配置回落（期望态/同机部署）。
      const spec = this.config.launch?.[inst.id]
      const host = this.ctx.channel.hostOf(inst.id) ?? spec?.host
      const withHost = host ? { ...inst, host } : inst
      // runtime 池版本**离线兜底**（不并入 spec）：launch 缺省时 daemon 的部署清单也能算出，
      // 再缺则查注册表；addr/host 的既有回落语义不变。三者都没有 → 不填。
      // 注意与 `version`（实例自报，探测 identity 写入；离线为空）是两个来源。
      const registryEntry = registryForRuntime === undefined ? undefined : findRegistryInstance(registryForRuntime, inst.id)
      const runtimeVersion = this.readInstanceRuntimeVersion(
        spec ?? this.instanceSpec(inst.id)
        ?? (registryEntry === undefined ? undefined : { dshHome: registryEntry.home, profile: registryEntry.profileDir }),
      )
      const withRuntime = {
        ...withHost,
        ...(runtimeVersion === undefined ? {} : { runtimeVersion }),
        // 管理端自己 = 同进程实例：进程内解析的运行版本即自报版本（自己无 addr 可探测）。
        ...(inst.id === self && withHost.version === undefined && this.selfKernelVersion !== undefined
          ? { version: this.selfKernelVersion }
          : {}),
      }
      const launchAddr = spec?.addr
      const withAddr = launchAddr ? { ...withRuntime, addr: launchAddr } : withRuntime
      // 标记当前实例（管理端自己）：UI 跳转时排除。
      const withSelf = self !== undefined && inst.id === self ? { ...withAddr, self: true as const } : withAddr
      const override = this.offlineOverride.get(inst.id)
      if (override === undefined) return withSelf
      const applied = applyOverrideStatus(inst.status, override, now, ConsoleService.RESTART_OVERRIDE_MS)
      if (applied.expired) this.offlineOverride.delete(inst.id)
      return applied.status === inst.status ? withSelf : { ...withSelf, status: applied.status }
    })
    // 主机守护（host<hostId>）与普通实例分开返回，UI 分别呈现。
    // HostRecord.version 必填，但守护经 broker peers 发现（无版本信息）→ 补默认空串（未知）。
    // 主机条目带机器名/IP（launch 的 host 键条目配 name/ip——UI 呈现机器，
    // 不暴露 agent id）。HostRecord.version 必填，守护无版本信息补空串。
    const hosts = view
      .filter((i) => isHostAgent(i.id))
      .map((h) => {
        const hostSpec = this.config.launch?.[h.id] as { name?: string; ip?: string } | undefined
        return {
          ...h,
          version: h.version ?? '',
          name: hostSpec?.name,
          ip: hostSpec?.ip,
        }
      })
    const instanceList = view.filter((i) => !isHostAgent(i.id))
    return { instances: instanceList as unknown as InstanceRecord[], hosts: hosts as unknown as HostRecord[] }
  }

  /** 直连状态探测：对管理端 launch / daemon 本机 instances 的 addr 发轻量请求，
   * 可达 → 心跳续期（保持 online）；不可达 → 不续期（sweep 会标离线）。
   * 探测带 5s 超时（目标 hang 时不积累挂起请求）。
   * 探测目标 = 实例的 `/api/channel/identity`：同一请求既判可达，又取回实例**自报的
   * 运行内核版本**（老实例无该端点 → 拿到非 JSON/404，仍按可达处理，版本留空）。
   * hub 模式下跳过已注册目标（worker 与其上报实例的存活证据来自注册/长轮询，
   * 探测会与之抢状态）与非回环地址（跨机探测不是本进程的职责）。 */
  private probeLaunch(): void {
    const specs = this.config.launch ?? this.allInstanceSpecs()
    const hub = this.ctx.channel.channelMode === 'hub'
    for (const [id, spec] of Object.entries(specs)) {
      // 管理端用配置 addr；daemon 本机实例用 127.0.0.1:port（与注册一致）。
      const addr = this.config.launch
        ? spec.addr
        : (typeof spec.port === 'number' ? `http://127.0.0.1:${spec.port}` : undefined)
      if (!addr) continue
      if (hub && (!isLoopbackAddr(addr) || this.ctx.channel.hostOf(id) !== undefined)) continue
      fetch(`${addr.replace(/\/+$/, '')}/api/channel/identity`, { signal: AbortSignal.timeout(ConsoleService.PROBE_TIMEOUT_MS) })
        .then(async (res) => {
          try { this.ctx.channel.heartbeat(id, '') } catch { /* 未注册 */ }
          // 自报版本：实例进程内解析的运行内核版本（身份端点）。拿不到不改动——
          // 离线/老实例回退磁盘池软链（runtimeVersion）。
          if (!res.ok) return
          const identity = await res.json().catch(() => null) as { version?: unknown } | null
          if (typeof identity?.version === 'string') this.ctx.channel.setVersion(id, identity.version)
        })
        .catch(() => {
          // 不可达/超时：立即标离线（不续期等 sweep）——探测结果驱动状态，
          // 避免"进程已停仍绿 heartbeatTimeoutMs"的假在线。
          try { this.ctx.channel.setStatus(id, 'offline') } catch { /* 未注册 */ }
        })
    }
  }

  /**
   * daemon 角色：本机实例状态上报（多机 worker 的注册载荷）。状态取本进程
   * channel 实例表（daemon 构造时已 declare 清单并周期探测本机端口），
   * 运行时 deploy 出来的实例同样纳入。
   */
  private localInstanceReport(): WorkerInstanceReport[] {
    const specs = this.allInstanceSpecs()
    return Object.keys(specs).map((id) => {
      const version = this.readInstanceVersion(specs[id])
      return {
        id,
        status: this.ctx.channel.get(id)?.status === 'online' ? 'online' : 'offline',
        ...(version !== undefined ? { version } : {}),
      }
    })
  }

  /** daemon 角色：本机实例上报（含守护自身发行包版本）。 */
  private workerReport(): WorkerReport {
    // 守护自报名 = host-<hostId>（规范形态，id 为字符串：hostId '1' → 'host-1'）。
    // 必须与 launch 的 host 键同形，否则 console 按键路由判定"目标守护未注册"。
    const id = this.ctx.channel.instanceId ?? (this.config.hostId ? hostAgentId(this.config.hostId) : 'daemon')
    const version = this.readDaemonPackageVersion()
    return {
      id,
      ...(version !== undefined ? { version } : {}),
      instances: this.localInstanceReport(),
    }
  }

  /**
   * console 角色：处理 worker 注册（多机 hub）——把上报实例的归属与状态写进档案，
   * 并向 inbox 投一条系统消息（新主机上线可见）。归属冲突由 channel 侧拒绝，
   * 这里只消费被受理的部分。
   */
  private handleWorkerRegister(report: WorkerReport): void {
    const host = report.id
    for (const inst of report.instances) {
      const record = this.getInstanceRecord(inst.id)
      if (record !== undefined) {
        this.setInstanceRecord({
          ...record,
          host,
          status: inst.status,
          ...(inst.version !== undefined ? { version: inst.version } : {}),
        })
        continue
      }
      this.setInstanceRecord({
        id: inst.id,
        name: inst.id,
        addr: '',
        status: inst.status,
        owner: 'admin',
        type: 'normal',
        host,
        version: inst.version ?? '',
      })
    }
    // 主机档案 upsert：**首次注册即建**（此前只更新已存在档案 → 首次注册的守护
    // 在主机表里不存在、版本列永远空）；带守护上报的发行包版本（升级编排依据）。
    const hostRecord = this.getInstanceRecord(host)
    if (hostRecord !== undefined) {
      this.setInstanceRecord({
        ...hostRecord,
        status: 'online',
        ...(report.version !== undefined ? { version: report.version } : {}),
      })
    } else {
      this.setInstanceRecord({
        id: host,
        name: host,
        addr: '',
        status: 'online',
        owner: 'admin',
        type: 'normal',
        host,
        version: report.version ?? '',
      })
    }
    this.postSystemMessage('system.host.register', {
      owner: 'admin',
      sender: host,
      title: `主机 ${host} 已注册`,
      body: `主机 ${host}${report.version !== undefined ? `（发行包 ${report.version}）` : ''} 上报实例：${report.instances.map((i) => `${i.id}(${i.status}${i.version !== undefined ? `/${i.version}` : ''})`).join('、') || '（无）'}`,
    })
    this.log(`[dsh-console] worker ${host} 注册：实例 ${report.instances.map((i) => i.id).join(',') || '（无）'}`, { scope: 'control' })
  }

  /**
   * 从各宿主守护拉取本机实例状态并入 channel 实例表（状态来源 = 拥有主机相对事实的
   * 守护）。目标 = launch 表里带 addr 的守护条目（同机 local 模式即其控制端口）；
   * 守护不可达则保留上一轮结论，下一轮重试（不做乐观在线）。
   */
  private async syncHostStatuses(): Promise<void> {
    if (this.ctx.channel.channelMode === 'hub') return
    const selfId = this.ctx.channel.instanceId
    for (const [id, spec] of Object.entries(this.config.launch ?? {})) {
      if (!isHostAgent(id) || id === selfId) continue
      const addr = spec.addr
      if (addr === undefined || addr === '') continue
      try {
        const res = await fetch(`${addr.replace(/\/+$/, '')}/api/console/listInstances`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            type: 'client-request',
            rpcId: randomUUID(),
            method: 'console/listInstances',
            payload: { args: {} },
          }),
          signal: AbortSignal.timeout(ConsoleService.PROBE_TIMEOUT_MS),
        })
        const data = await res.json() as {
          result?: { ok?: boolean; value?: { instances?: Array<{ id: string; addr?: string; status?: string; version?: string }> } }
        }
        const reported = data.result?.value?.instances
        if (data.result?.ok !== true || reported === undefined) continue
        for (const item of reported) {
          if (item.id === selfId || isHostAgent(item.id)) continue
          const status = item.status === 'online' ? 'online' as const : 'offline' as const
          const version = typeof item.version === 'string' ? item.version : undefined
          if (this.ctx.channel.get(item.id) === undefined) {
            this.ctx.channel.declare({ id: item.id, name: item.id, addr: item.addr ?? '', status, ...(version !== undefined ? { version } : {}) })
          } else {
            this.ctx.channel.setStatus(item.id, status)
            this.ctx.channel.setVersion(item.id, version)
          }
        }
      } catch {
        // 守护不可达/超时：保留上一轮结论（下一轮重试）。
      }
    }
  }

  /**
   * console 角色：确保本机守护在线（launch 表里 `autoStart === true` 的 host-* 条目）。
   * 守护 = 同一 DSH_HOME 下的另一个 profile（缺省 `daemon`，与 `web` 平级）——管理端
   * 只负责把执行面叫起来，实例仍由守护拉。幂等两重：在途检查不重入；spawn 后
   * {@link DAEMON_START_GRACE_MS} 内不重复拉起（守护启动非瞬时，没宽限就是拉起风暴）。
   */
  private async ensureLocalDaemons(): Promise<void> {
    if (this.ensuringDaemons) return
    this.ensuringDaemons = true
    try {
      for (const [id, spec] of Object.entries(this.config.launch ?? {})) {
        if (!isHostAgent(id) || spec.autoStart !== true) continue
        const addr = spec.addr
        // 无 addr = 无从判定它在不在跑 → 不猜（既不乐观在线，也不盲拉）。
        if (addr === undefined || addr === '') continue
        if (await this.hostReachable(addr)) {
          this.daemonSpawns.delete(id)
          continue
        }
        const spawnedAt = this.daemonSpawns.get(id)
        if (spawnedAt !== undefined && Date.now() - spawnedAt < ConsoleService.DAEMON_START_GRACE_MS) continue
        this.spawnLocalDaemon(id, spec)
      }
    } finally {
      this.ensuringDaemons = false
    }
  }

  /** 守护控制面可达性（与 {@link syncHostStatuses} 同一判据：POST client-request 信封）。 */
  private async hostReachable(addr: string): Promise<boolean> {
    try {
      const res = await ConsoleService.fetchImpl(`${addr.replace(/\/+$/, '')}/api/console/listInstances`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: randomUUID(),
          method: 'console/listInstances',
          payload: { args: {} },
        }),
        signal: AbortSignal.timeout(ConsoleService.PROBE_TIMEOUT_MS),
      })
      return res.ok
    } catch {
      return false
    }
  }

  /**
   * console 角色：拉起本机守护（detached；stdout/stderr 落 `<守护 home>/logs/daemon.log`，
   * 与实例 stdout 收集同一约定；日志查看器按实例白名单列日志、不扫目录，故这份
   * 守护 stdout 不会被当成某个"daemon 实例"的日志）。
   * 环境 = 本进程 env 剔除**会话/宿主作用域**与**本实例身份**后叠加守护配置：
   * DSH_CHANNEL_ID 必须按守护 agent 名重设——继承管理端的 id（如 `web`）会让守护
   * 顶掉管理端自己的身份（守护必须是 `host-<hostId>`）。DSH_HOME 缺省继承本进程
   * （守护与 web 同 home、不同 profile），显式配 `dshHome` 才换根。
   */
  private spawnLocalDaemon(hostIdName: string, spec: LaunchSpec): void {
    const profile = typeof spec.profile === 'string' && spec.profile !== '' ? spec.profile : 'daemon'
    const home = typeof spec.dshHome === 'string' && spec.dshHome !== ''
      ? spec.dshHome
      : (process.env.DSH_HOME ?? roleDataRoot('console'))
    const bin = ConsoleService.selfDshCommand()
    // 先记账再 spawn：spawn 抛错（bin 不存在等）同样要吃掉宽限窗口，否则每轮都重试。
    this.daemonSpawns.set(hostIdName, Date.now())
    try {
      const logDir = join(home, 'logs')
      mkdirSync(logDir, { recursive: true })
      const fd = openSync(join(logDir, 'daemon.log'), 'a')
      const env: NodeJS.ProcessEnv = { ...process.env }
      for (const key of ConsoleService.DAEMON_ENV_DENY) delete env[key]
      env.DSH_HOME = home
      env.DSH_CHANNEL_ID = hostIdName
      for (const [key, value] of Object.entries(spec.env ?? {})) env[key] = value
      const child = ConsoleService.spawnImpl(bin, ['--profile', profile], {
        env,
        detached: true,
        stdio: ['ignore', fd, fd],
      })
      child.unref()
      this.log(`[dsh-console] 本机守护 ${hostIdName} 未在线 → 已拉起（${bin} --profile ${profile}，DSH_HOME=${home}）`, { scope: 'daemon' })
    } catch (error) {
      this.log(`[dsh-console] 本机守护 ${hostIdName} 拉起失败：${error instanceof Error ? error.message : String(error)}`, { scope: 'daemon', level: 'error' })
    }
  }

  /**
   * 解析请求发起者（审计用）：dsh-user 可得则取用户 id（网关注入头/cookie/静态
   * 配置），否则 `system`。控制指令的 actor 随台账条目落盘。
   */
  private resolveActor(req: IncomingMessage): string {
    const user = this.ctx.get('user') as { current(headers?: Record<string, string | undefined>): { id: string } } | undefined
    if (user === undefined) return 'system'
    try {
      return user.current(req.headers as Record<string, string | undefined>).id
    } catch {
      return 'system'
    }
  }

  /** GET /api/console/instances：实例列表 + 守护 peers（host-* 前缀，UI 分别呈现）。 */
  private handleInstancesRoute(_req: IncomingMessage, res: ServerResponse): void {
    const view = this.listInstances()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(view))
  }

  /** POST /api/console/control：下发控制指令（body: {instanceId, command}）。 */
  private handleControlRoute(req: IncomingMessage, res: ServerResponse): void {
    let body = ''
    req.on('data', (chunk) => { body += String(chunk) })
    req.on('end', () => {
      try {
        const { instanceId, command } = JSON.parse(body || '{}') as { instanceId?: string; command?: 'stop' | 'start' | 'upgrade' | 'restart' | 'delete' | 'restore' }
        if (typeof instanceId !== 'string' || !instanceId) throw new Error('instanceId required')
        if (!command || !['stop', 'start', 'upgrade', 'restart', 'delete', 'restore'].includes(command)) throw new Error(`unsupported command: ${String(command)}`)
        const result = this.controlInstanceAs(instanceId, command, {}, this.resolveActor(req))
        res.writeHead(result.ok ? 200 : 400, { 'content-type': 'application/json' })
        res.end(JSON.stringify(result.ok ? { ok: true, instanceId, command } : { ok: false, instanceId, command, error: result.error }))
      } catch (error) {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      }
    })
  }

  /**
   * daemon 角色：本机控制 HTTP 端口（127.0.0.1:controlPort）。处理官方
   * client-request 信封（与 channel.callRemote 直连路径一致）：POST
   * /api/console/{method} → 本地执行 @Remote 方法 → server-response 回执。
   * headless 守护由此获得可直连 addr，管理端无 broker 也能控制本机实例。
   */
  private startControlServer(port: number): void {
    const server = createServer((req, res) => {
      if (req.method !== 'POST' || !req.url?.startsWith('/api/')) {
        res.writeHead(404, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ok: false }))
        return
      }
      let body = ''
      req.on('data', (chunk) => { body += String(chunk) })
      req.on('end', () => {
        try {
          const frame = JSON.parse(body || '{}') as {
            type?: string; rpcId?: string; method?: string; payload?: { args?: Record<string, unknown> }
          }
          if (frame.type !== 'client-request' || !frame.rpcId || !frame.method) {
            res.writeHead(400, { 'content-type': 'application/json' })
            res.end(JSON.stringify({
              type: 'server-response',
              rpcId: frame?.rpcId ?? 'invalid-request',
              result: { ok: false, error: { code: 'bad-request', message: 'invalid client-request message', details: {} } },
            }))
            return
          }
          const [namespace, method] = frame.method.split('/')
          if (namespace !== 'console' || method === undefined) {
            res.writeHead(404, { 'content-type': 'application/json' })
            res.end(JSON.stringify({
              type: 'server-response',
              rpcId: frame.rpcId,
              result: { ok: false, error: { code: 'not-found', message: `unknown method: ${frame.method}`, details: {} } },
            }))
            return
          }
          let result: unknown
          if (method === 'controlInstance') {
            const { instanceId, command, payload } = (frame.payload?.args ?? {}) as {
              instanceId: string; command: 'stop' | 'start' | 'upgrade' | 'restart' | 'delete' | 'restore'; payload?: { version?: string }
            }
            result = this.controlInstance(instanceId, command, payload ?? {})
          } else if (method === 'listInstances') {
            result = this.listInstances()
          } else if (method === 'listLogFiles') {
            // 守护日志面（console 角色经 callRemote 直连本机时）：无参数。
            result = this.listLogFiles()
          } else if (method === 'readLog') {
            // 守护日志面：{ target, opts }（LogTarget 判别联合 + 读取选项）。
            // async @Remote（跨实例转发要 await）→ 异步回执。
            const { target, opts } = (frame.payload?.args ?? {}) as { target: LogTarget; opts: LogReadOptions }
            void this.readLog(target, opts).then((value) => {
              res.writeHead(200, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: true, value } }))
            }).catch((err) => {
              res.writeHead(400, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: false, error: { code: 'internal', message: err instanceof Error ? err.message : String(err), details: {} } } }))
            })
            return
          } else if (method === 'deployInstance') {
            // 部署（同步受理）：{ request }（DeployInstanceRequest）
            const { request } = (frame.payload?.args ?? {}) as { request: DeployInstanceRequest }
            result = this.deployInstance(request)
          } else if (method === 'controlServerStatus') {
            result = this.controlServerStatus()
          } else if (method === 'listRuntimePool') {
            result = this.listRuntimePool()
          } else if (method === 'listTemplates') {
            result = this.listTemplates()
          } else if (method === 'listDeletedInstances') {
            result = this.listDeletedInstances()
          } else if (method === 'importRuntimeVersion') {
            // async（本机没有该版本时要跑 npm 安装，可能几分钟）→ 异步回执，勿把 Promise 当结果。
            const { version, source } = (frame.payload?.args ?? {}) as { version: string; source?: string }
            void this.importRuntimeVersion(version, source).then((value) => {
              const ok = value.ok !== false
              res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: ok ? { ok: true, value } : { ok: false, error: { code: 'control-error', message: value.error ?? '导入失败', details: {} } } }))
            }).catch((err) => {
              res.writeHead(500, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: false, error: { code: 'internal', message: err instanceof Error ? err.message : String(err), details: {} } } }))
            })
            return
          } else if (method === 'removeRuntimeVersion') {
            const { version } = (frame.payload?.args ?? {}) as { version: string }
            result = this.removeRuntimeVersion(version)
          } else if (method === 'deleteInstance') {
            // 删除是 async（要等进程退出再归档）→ 异步回执；拒绝原因必须回传。
            const { instanceId } = (frame.payload?.args ?? {}) as { instanceId: string }
            void this.deleteInstance(instanceId).then((value) => {
              const ok = (value as { ok?: boolean }).ok !== false
              res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: ok ? { ok: true, value } : { ok: false, error: { code: 'control-error', message: (value as { error?: string }).error ?? '删除失败', details: {} } } }))
            }).catch((err) => {
              res.writeHead(500, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: false, error: { code: 'internal', message: err instanceof Error ? err.message : String(err), details: {} } } }))
            })
            return
          } else if (method === 'restoreInstance') {
            // 恢复（CLI 入口）：归档移回 + 档案转回 active。
            const { instanceId } = (frame.payload?.args ?? {}) as { instanceId: string }
            result = this.restoreInstance(instanceId)
          } else if (method === 'checkKernelUpdate') {
            // 内核新版本检测：async @Remote（打网络）——Promise 结果异步回执。
            const { refresh } = (frame.payload?.args ?? {}) as { refresh?: boolean }
            void this.checkKernelUpdate(refresh ?? false).then((value) => {
              res.writeHead(200, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: true, value } }))
            }).catch((err) => {
              res.writeHead(400, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: false, error: { code: 'internal', message: err instanceof Error ? err.message : String(err), details: {} } } }))
            })
            return
          } else if (method === 'getUpgradeStatus') {
            // 升级状态查询：async @Remote——Promise 结果异步回执。
            const { instanceId } = (frame.payload?.args ?? {}) as { instanceId: string }
            void this.getUpgradeStatus(instanceId).then((st) => {
              res.writeHead(200, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: true, value: st } }))
            }).catch((err) => {
              res.writeHead(400, { 'content-type': 'application/json' })
              res.end(JSON.stringify({ type: 'server-response', rpcId: frame.rpcId, result: { ok: false, error: { code: 'internal', message: err instanceof Error ? err.message : String(err), details: {} } } }))
            })
            return
          } else {
            res.writeHead(404, { 'content-type': 'application/json' })
            res.end(JSON.stringify({
              type: 'server-response',
              rpcId: frame.rpcId,
              result: { ok: false, error: { code: 'not-found', message: `unsupported method: ${method}`, details: {} } },
            }))
            return
          }
          const ok = (result as { ok?: boolean }).ok !== false
          res.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            type: 'server-response',
            rpcId: frame.rpcId,
            result: ok
              ? { ok: true, value: result }
              : { ok: false, error: { code: 'control-error', message: (result as { error?: string }).error ?? '控制失败', details: {} } },
          }))
        } catch (error) {
          res.writeHead(500, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            type: 'server-response',
            result: { ok: false, error: { code: 'internal', message: error instanceof Error ? error.message : String(error), details: {} } },
          }))
        }
      })
    })
    // **只有真的 listening 才宣告就绪**：此前是"listen 后就打印就绪"的乐观日志，
    // 端口被占（实测 daemon 的 3089 与官方 jsonrpc 面撞车）时上层完全看不出来。
    server.on('listening', () => {
      this.controlServerUp = true
      this.log(`[dsh-console/daemon] 本机控制端口就绪 http://127.0.0.1:${port}`, { scope: 'daemon' })
    })
    server.on('error', (error: NodeJS.ErrnoException) => {
      this.controlServerUp = false
      this.controlServerError = `${error.code ?? 'error'}：${error.message}`
      // 响亮报错（不静默吞）：控制端口不可用 = 同机直连控制这条路径失效，
      // 必须让部署者立刻看见，并指明多半是端口冲突。
      this.log(`[dsh-console/daemon] 🔴 本机控制端口 ${port} 绑定失败（${this.controlServerError}）——同机直连控制不可用；` +
        `若为 EADDRINUSE 请给 daemon 的 controlPort 换一个空闲端口（官方 jsonrpc 面也可能占用该端口）`, { scope: 'daemon', level: 'error' })
    })
    server.listen(port, '127.0.0.1')
    server.unref?.()
    this.ctx.effect(() => () => server.close())
  }

  /** daemon 角色：处理控制指令（只认本机清单内的实例；指令载荷携带 instanceId）。 */
  private handleDaemonControl(command: ControlCommand, from: string): ControlOutcome {
    const payload = (command.payload ?? {}) as Record<string, unknown>
    // deploy：新实例部署（payload 是完整 DeployInstanceRequest，不走本机清单检查）。
    if (command.type === 'deploy') {
      return this.daemonDeploy(payload as unknown as DeployInstanceRequest)
    }
    const instanceId = typeof payload.instanceId === 'string' ? payload.instanceId : ''
    const spec = this.instanceSpec(instanceId)
    if (spec === undefined) {
      this.log(`[dsh-console/daemon] 收到 ${from} 的 ${command.type} 指令，但 ${instanceId || '(空)'} 不在本机清单（拒绝）`, { scope: 'control' })
      return { ok: false, error: `实例 ${instanceId || '(空)'} 不在本机清单` }
    }
    switch (command.type) {
      case 'start':
        // busy 锁：操作进行中（如重启等待窗口）拒绝，防并发 spawn 端口冲突。
        if (!this.opBegin(instanceId, 'starting')) {
          this.log(`[dsh-console/daemon] ${instanceId} 有操作进行中，忽略 start`, { scope: 'control' })
          return { ok: false, error: `${instanceId} 有操作进行中（busy）` }
        }
        try {
          this.daemonStart(instanceId, spec)
        } finally {
          this.opEnd(instanceId)
        }
        return { ok: true, detail: '已拉起' }
      case 'stop':
        this.daemonStop(instanceId)
        return { ok: true, detail: '已发停止' }
      case 'delete': {
        // 删除（执行面）：停进程 → **确认退出** → 目录归档 → 档案转墓碑（守卫在 daemonDeleteLocal 内）。
        // 异步执行（要等进程退出）：受理回执立即返回，真实结果落 admin 事件与档案。
        void this.daemonDeleteLocal(instanceId, spec).then((outcome) => {
          if (!outcome.ok) this.adminEvent('delete', instanceId, false, 'daemon', outcome.error ?? '')
        }).catch((e: unknown) => {
          this.adminEvent('delete', instanceId, false, 'daemon', e instanceof Error ? e.message : String(e))
        })
        return { ok: true, detail: '删除已受理（异步：停进程 → 归档）' }
      }
      case 'restore': {
        const r = restoreInstance(instanceId)
        if (!r.ok) return { ok: false, error: r.error }
        this.runtimeInstances.delete(instanceId)
        this.log(`[dsh-console/daemon] 已恢复 ${instanceId}（目录移回 ${r.home ?? ''}）；重启守护或重新 deploy 后拉起`, { scope: 'deploy' })
        return { ok: true, detail: `已恢复 ${instanceId}（待拉起）` }
      }
      case 'restart':
        if (!this.opBegin(instanceId, 'restarting')) {
          this.log(`[dsh-console/daemon] ${instanceId} 有操作进行中，忽略 restart`, { scope: 'control' })
          return { ok: false, error: `${instanceId} 有操作进行中（busy）` }
        }
        this.daemonRestart(instanceId, spec)
        return { ok: true, detail: '已发重启' }
      case 'upgrade': {
        // 统一升级：daemon 事务执行（快照→对齐发行包源→滚动重启→健康探测→失败回滚）。
        const version = typeof payload.version === 'string' ? payload.version : ''
        void this.daemonUpgrade(instanceId, spec, version)
        // 事务异步：回执 = 已受理；完成态经在线状态 + .dsh-upgrade-result.json。
        return { ok: true, detail: `升级已受理（目标 ${version || '当前发行包源'}，异步事务）` }
      }
      default:
        console.log(`[dsh-console/daemon] 收到 ${from} 的 ${command.type} 指令（v1 占位）`)
        return { ok: false, error: `未知指令 ${command.type}` }
    }
  }

  /** 查询实例启动规格：静态 config.instances 优先，其次运行时清单（deploy 动态加的）。 */
  private instanceSpec(instanceId: string): LaunchSpec | undefined {
    return this.config.instances?.[instanceId] ?? this.runtimeInstances.get(instanceId)
  }

  /**
   * 本机全部实例清单（静态 config.instances + 运行时 deploy 出来的，后者已落盘
   * `instances.json`）。daemon 的探测/日志白名单/端口定位统一读这里，避免
   * "静态清单之外看不见"（部署出的实例曾因此无状态、停不掉）。
   */
  private allInstanceSpecs(): Record<string, LaunchSpec> {
    const merged: Record<string, LaunchSpec> = {}
    for (const [id, spec] of Object.entries(this.config.instances ?? {})) merged[id] = spec
    for (const [id, spec] of this.runtimeInstances) merged[id] = spec
    return merged
  }

  /**
   * 实例清单文件 = **注册表**（唯一权威，`~/.dsh-home/registry.json`；`$DSH_REGISTRY` 可覆盖）。
   * 此前是 daemon 私有的 `instances.json`——与脚本、console 各持一份，版本/布局双轨后必然分叉。
   */
  private deployedInstancesFile(): string {
    return registryPath()
  }

  /** 注册表条目 → 启动规格（env/token 不进注册表：从实例 patch + 实例 id 重建）。 */
  private specFromEntry(entry: InstanceEntry): LaunchSpec {
    return {
      dshHome: entry.home,
      profile: entry.profileDir,
      addr: entry.addr ?? undefined,
      port: entry.port ?? undefined,
      env: { DSH_CHANNEL_ID: entry.id },
      version: entry.version ?? undefined,
    }
  }

  /** 读注册表到运行时清单（daemon 启动时调用；文件缺失/损坏即空清单）。 */
  private loadDeployedInstances(): void {
    try {
      const reg = loadRegistry()
      for (const entry of listRegistryInstances(reg)) {
        // 只恢复本机实例：注册表可含其它主机的条目（多机），本机守护不认领。
        if (entry.host !== hostId() && entry.host !== 'localhost') continue
        // 守护档案（role: daemon）不是实例，是**执行面自身**（无 webserver/port/addr）：
        // 纳入清单会让守护把它当实例对账（`reconcile daemon: offline（无端口信息）`）
        // 并随本机视图上报，管理端再并进 channel → UI 多一行恒离线的幽灵行（用户报障）。
        if (entry.role === 'daemon') continue
        this.runtimeInstances.set(entry.id, this.specFromEntry(entry))
      }
      this.log(`[dsh-console/daemon] 注册表恢复 ${this.runtimeInstances.size} 个实例（${registryPath()}）`, { scope: 'deploy' })
    } catch (error) {
      this.log(`[dsh-console/daemon] 注册表读取失败（按空清单继续）：${error instanceof Error ? error.message : String(error)}`, { scope: 'deploy' })
    }
  }

  /** 落盘运行时清单到注册表（upsert；失败不致命，仅丢失重启恢复能力）。 */
  private persistDeployedInstances(): void {
    try {
      const reg = loadRegistry()
      for (const [id, spec] of this.runtimeInstances) {
        const prev = findRegistryInstance(reg, id)
        upsertInstance(reg, {
          id,
          host: prev?.host ?? hostId(),
          home: spec.dshHome,
          profileDir: spec.profile,
          port: spec.port ?? null,
          addr: spec.addr ?? null,
          version: spec.version ?? prev?.version ?? null,
          template: prev?.template ?? spec.profile,
          layout: prev?.layout ?? 'home',
        })
      }
      saveRegistry(reg)
    } catch (error) {
      this.log(`[dsh-console/daemon] 注册表落盘失败：${error instanceof Error ? error.message : String(error)}`, { scope: 'deploy' })
    }
  }

  /**
   * 落盘**某实例的档案版本**（null = 未登记），其余字段原样保留。
   *
   * 为什么不能复用 {@link persistDeployedInstances}：它对 `spec.version === undefined`
   * 会用 `prev.version` 兜底（正常语义：没动版本就别覆盖），于是"升级失败把版本回退成
   * 未登记"会被兜底成升级前的目标版本——实测：回滚后档案仍写着 0.2.1-rc.3，下次守护
   * 重启就会拿目标内核的 CLI 去拉旧内核的实例。回退必须显式写 null。
   */
  private persistInstanceVersion(instanceId: string, spec: LaunchSpec, version: string | null): void {
    try {
      const reg = loadRegistry()
      const prev = findRegistryInstance(reg, instanceId)
      if (prev === undefined) {
        // 静态配置里的实例还没有档案条目：建一条
        upsertInstance(reg, {
          id: instanceId,
          host: hostId(),
          home: spec.dshHome,
          profileDir: spec.profile,
          port: spec.port ?? null,
          addr: spec.addr ?? null,
          template: spec.profile,
          layout: 'home',
        })
        const created = findRegistryInstance(reg, instanceId)
        if (created !== undefined) created.version = version
      } else {
        // 直接改字段：upsertInstance 的 `input.version ?? prev.version` 会把 null 兜底成旧值，
        // 清不掉上一轮写进去的版本。
        prev.version = version
      }
      saveRegistry(reg)
    } catch (error) {
      this.log(`[dsh-console/daemon] 档案版本回退失败：${error instanceof Error ? error.message : String(error)}`, { scope: 'upgrade' })
    }
  }

  /**
   * daemon 启动对账（reconcile）：报告清单内实例的端口占用情况，以及"日志存在但
   * 不在清单"的疑似孤儿（清单丢失/手工起的实例），让半完成状态可见而不是静默。
   * 结果同时供注册上报与 `getReconcileReport()` 查询。
   */
  private async reconcileInstances(): Promise<void> {
    const report: Array<{ id: string; state: 'online' | 'offline' | 'orphan'; detail: string }> = []
    for (const [id, spec] of Object.entries(this.allInstanceSpecs())) {
      const port = typeof spec.port === 'number' ? spec.port : undefined
      if (port === undefined) {
        report.push({ id, state: 'offline', detail: '无端口信息（无法探测）' })
        continue
      }
      const free = await isPortFree(port)
      report.push({ id, state: free ? 'offline' : 'online', detail: free ? `端口 ${port} 空闲` : `端口 ${port} 被占用` })
    }
    // 疑似孤儿：日志目录里有 <id>.log，但既不在静态清单也不在部署清单。
    try {
      const logDir = join(roleDataRoot('daemon'), 'logs')
      if (existsSync(logDir)) {
        const known = new Set(Object.keys(this.allInstanceSpecs()))
        for (const file of readdirSync(logDir)) {
          if (!file.endsWith('.log')) continue
          const id = file.slice(0, -4)
          if (known.has(id)) continue
          report.push({ id, state: 'orphan', detail: '有实例日志但不在清单（清单丢失或手工启动）' })
        }
      }
    } catch {
      // 日志目录不可读：跳过孤儿检查（不影响主流程）。
    }
    this.reconcileReport = report
    for (const item of report) {
      this.log(`[dsh-console/daemon] reconcile ${item.id}: ${item.state}（${item.detail}）`, { scope: 'daemon' })
    }
  }

  /** 启动对账结果（reconcile 完成后可查；未跑过为空数组）。 */
  reconcileResult(): Array<{ id: string; state: 'online' | 'offline' | 'orphan'; detail: string }> {
    return [...this.reconcileReport]
  }

  /**
   * 等待启动对账完成（daemon 角色；端口探测每实例最长 2s，故异步）。
   * 非 daemon 角色立即 resolve。
   * @returns 对账完成（结果经 {@link reconcileResult} 读）。
   */
  reconcileReady(): Promise<void> {
    return this.reconcileTask ?? Promise.resolve()
  }

  /** 读实例发行包版本（instance home 的 profile package.json；不可读返回 undefined）。 */
  private readInstanceVersion(spec: LaunchSpec): string | undefined {
    const candidate = resolve(spec.dshHome, 'profiles', spec.profile, 'package.json')
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as { version?: unknown }
      return typeof parsed.version === 'string' ? parsed.version : undefined
    } catch {
      return undefined
    }
  }

  /**
   * 实例磁盘上实际挂的 runtime 池版本（读 `<dshHome>/profiles/<profile>` 的池软链）。
   * 自带安装（软链非池内）/无 dshHome/无 profile → undefined。
   */
  private readInstanceRuntimeVersion(spec: { dshHome?: string; profile?: string } | undefined): string | undefined {
    if (spec === undefined) return undefined
    const { dshHome, profile } = spec
    if (typeof dshHome !== 'string' || dshHome === '' || typeof profile !== 'string' || profile === '') return undefined
    return currentRuntimeVersion(join(dshHome, 'profiles', profile)) ?? undefined
  }

  /**
   * 守护本地发行包版本（模板基目录下的 profile package.json；不可读返回 undefined）。
   * 基目录按 {@link templatesBase} 的布局感知解析（两种 templateHome 布局都对）。
   */
  private readDaemonPackageVersion(): string | undefined {
    const base = this.templatesBase()
    if (base === null) return undefined
    try {
      for (const name of readdirSync(base)) {
        try {
          const parsed = JSON.parse(readFileSync(join(base, name, 'package.json'), 'utf8')) as { version?: unknown }
          if (typeof parsed.version === 'string') return parsed.version
        } catch {
          // 非 profile 目录/不可读/无 version → 跳过
        }
      }
    } catch {
      return undefined
    }
    return undefined
  }

  /**
   * daemon 角色：部署新实例（deploy 指令落地）。复用本地已装发行包：
   * 1. 动态加入运行时清单（静态 config 之外新实例）；
   * 2. 确保 dshHome 就绪（建 profile 骨架目录）；
   * 3. daemonStart 拉起（DSH_HOME=<dshHome> dsh --profile <profile>）。
   * node_modules 复用 daemon 本地发行包（pnpm workspace 同 tree/link）——
   * 与测试环境 web2/3/4（同一发行包不同 DSH_HOME）同模式。
   */
  private daemonDeploy(req: DeployInstanceRequest): ControlOutcome {
    const { instanceId, profile, dshHome, port, token, env, version } = req
    if (this.config.role !== 'daemon') {
      this.log(`[dsh-console] deploy ${instanceId} 目标非 daemon（role=${this.config.role}），忽略`, { scope: 'deploy' })
      return { ok: false, error: `目标非 daemon（role=${this.config.role}）` }
    }
    // 已存在（静态清单或已在跑）→ 幂等忽略。
    if (this.instanceSpec(instanceId) !== undefined) {
      this.log(`[dsh-console/daemon] ${instanceId} 已在清单，忽略重复 deploy`, { scope: 'deploy' })
      return { ok: true, detail: `${instanceId} 已在清单（幂等忽略）` }
    }
    const spec: LaunchSpec = {
      dshHome,
      profile,
      addr: req.addr,
      port,
      env: { ...env, DSH_CHANNEL_ID: env?.DSH_CHANNEL_ID ?? instanceId },
      version,
    }
    // 动态加入运行时清单（instanceSpec 后续命中）。
    this.runtimeInstances.set(instanceId, spec)
    // 令牌注入：patch 实例化由 daemon 落地时写（见 ensureInstanceHome）。
    try {
      this.ensureInstanceHome(dshHome, profile, instanceId, token ?? '', port, version)
    } catch (error) {
      this.runtimeInstances.delete(instanceId)
      this.log(`[dsh-console/daemon] ${instanceId} 建 dshHome 失败: ${error instanceof Error ? error.message : String(error)}`, { scope: 'deploy' })
      return { ok: false, error: `建 dshHome 失败：${error instanceof Error ? error.message : String(error)}` }
    }
    // 清单落盘：daemon 重启后据此恢复（否则进程在跑却不在清单 = 孤儿）。
    this.persistDeployedInstances()
    this.log(`[dsh-console/daemon] 部署 ${instanceId}（DSH_HOME=${dshHome}，port=${String(port)}）`, { scope: 'deploy' })
    // 拉起（busy 锁；拉起后 channel 注册 → console 列表 online）。
    if (!this.opBegin(instanceId, 'starting')) {
      this.log(`[dsh-console/daemon] ${instanceId} 有操作进行中，部署后稍后拉起`, { scope: 'deploy' })
      return { ok: false, error: `${instanceId} 有操作进行中（busy），已入清单未拉起` }
    }
    try {
      this.daemonStart(instanceId, spec)
    } finally {
      this.opEnd(instanceId)
    }
    this.adminEvent('deploy', instanceId, true, 'daemon', `port=${String(port)}`)
    return { ok: true, detail: `${instanceId} 已部署并拉起` }
  }

  /**
   * 确保实例 dshHome 就绪：建 profile 骨架目录 + patch 实例化。
   * 复用**本地已装发行包**（node_modules 不动——web3/web4 同模式：同一
   * node_modules 不同 DSH_HOME）。profile 骨架 = package.json 引用已装
   * 发行包 + cordis.yml + patch（端口/身份/令牌）。
   * @param dshHome - 实例数据根（如 ~/.dsh-web6）。
   * @param profile - profile 名（如 web）。
   * @param instanceId - 实例 id（身份 env 用）。
   * @param token - 实例令牌（channel patch 注入，注册/心跳校验）。
   * @param port - webserver 端口（可选）。
   */
  /**
   * 确保实例 dshHome 就绪：**优先复制模板 dshHome**（config.templateHome，
   * 含已装发行包 node_modules + profile 骨架——Docker 镜像模型），再实例化
   * patch（端口/身份/令牌）。无模板 → 退化写最小骨架（仅当 dshHome 已由
   * 其他方式备好发行包时可用，否则实例起不来）。
   * @param dshHome - 实例数据根（如 ~/.dsh-web6）。
   * @param profile - profile 名（如 web）。
   * @param instanceId - 实例 id（身份 env 用）。
   * @param token - 实例令牌（channel patch 注入，注册/心跳校验）。
   * @param port - webserver 端口（可选）。
   */
  /**
   * 模板基目录解析（**兼容两种布局**，避免配置语义二义——实测踩到：模板清单为空、
   * 创建静默走后备骨架）：
   * - `<templateHome>/profiles` 存在 → 它是**含 profiles/ 的 home**（老配置，如 \`~/.dsh-web3\`）；
   * - 否则把 `templateHome` 本身当作**模板目录**（工程 \`profiles/\`，每个子目录一个模板）。
   * 返回 null = 未配置。
   */
  private templatesBase(): string | null {
    const t = this.config.templateHome
    if (t === undefined || t === '') return null
    const asHome = join(t, 'profiles')
    return existsSync(asHome) ? asHome : t
  }

  /**
   * 是否为**完整发行包 profile**：`package.json` 与补丁 `cordis.patch.yml`
   * 同时在（发行包三件套的载体）。缺任一 → 不算整包，不作为发行包源。
   */
  private isReleaseProfile(dir: string): boolean {
    return existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'cordis.patch.yml'))
  }

  /** 模板目录里可用的模板名（每个含 package.json 的子目录）。 */
  private templateNames(): string[] {
    const base = this.templatesBase()
    if (base === null) return []
    try {
      return readdirSync(base, { withFileTypes: true })
        .filter((d) => d.isDirectory() && existsSync(join(base, d.name, 'package.json')))
        .map((d) => d.name)
        .sort()
    } catch {
      return []
    }
  }

  private ensureInstanceHome(dshHome: string, profile: string, instanceId: string, token: string, port?: number, version?: string): void {
    const homeProfile = join(dshHome, 'profiles', profile)
    const templatesBase = this.templatesBase()
    const templateProfile = templatesBase !== null ? join(templatesBase, profile) : ''
    // 新布局实例（`~/.dsh-home/instance-*`，以注册表所在目录为新布局根）**必须**引用池；
    // 老布局/任意 dshHome 的历史部署保持旧语义（版本仅登记，不强制在池）——老实例不动。
    const newLayoutRoot = dirname(registryPath())
    const isNewLayout = homeProfile.startsWith(`${newLayoutRoot}${sep}`)
    const inPool = version !== undefined && version !== '' && runtimeReady(version)
    if (isNewLayout && !inPool) {
      throw new Error(`新布局实例必须引用池内 runtime 版本（收到 ${String(version ?? '')}，池内：${listRuntimes().join(', ') || '空'}）`)
    }
    if (templateProfile !== '' && existsSync(templateProfile) && !existsSync(homeProfile)) {
      // 复制模板 profile（含 node_modules/package.json/cordis.yml/patch 骨架）。
      mkdirSync(dshHome, { recursive: true })
      cpSync(templateProfile, homeProfile, { recursive: true })
      this.log(`[dsh-console/daemon] ${instanceId} 从模板复制发行包: ${templateProfile}`, { scope: 'deploy' })
    } else {
      // 无模板或已存在 → 确保目录 + 最小骨架。
      mkdirSync(homeProfile, { recursive: true })
      const pkgPath = join(homeProfile, 'package.json')
      if (!existsSync(pkgPath)) {
        writeFileSync(pkgPath, JSON.stringify({
          name: `dsh-distro-${instanceId}`,
          private: true,
          version: '0.0.0',
          dependencies: {},
          dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-focus-session'] } },
        }, null, 2) + '\n')
      }
      const cordisPath = join(homeProfile, 'cordis.yml')
      if (!existsSync(cordisPath)) writeFileSync(cordisPath, '[]\n')
    }
    // profile 根入口列表（模板不带它；缺了实例起不来——boot $DSH_HOME/profiles/<名> 需要）。
    const rootCordis = join(homeProfile, 'cordis.yml')
    if (!existsSync(rootCordis)) writeFileSync(rootCordis, '[]\n')
    // patch 实例化：端口/身份/令牌（覆盖模板 patch 的实例化值）。
    const patchLines = ['# 实例 patch（deploy 生成）：身份/端口/令牌。']
    if (port !== undefined) patchLines.push(`- id: webserver\n  config: { host: '127.0.0.1', port: ${port} }`)
    if (token !== '') patchLines.push(`- { "id": "dsh-console", "config": { "channel": { "tokens": { "${instanceId}": "${token}" } } } }`)
    writeFileSync(join(homeProfile, 'cordis.patch.yml'), patchLines.join('\n') + '\n')
    // 依赖落地：模板只带三件套，实例要能跑就得把 package.json 里的自研/社区依赖装上。
    // **顺序**：先装依赖，再链接池——否则 npm install 会把池的软链覆盖成真目录。
    const pkgPath = join(homeProfile, 'package.json')
    let declaredDeps = 0
    try {
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { dependencies?: Record<string, string> }
        declaredDeps = Object.keys(pkg.dependencies ?? {}).length
      }
    } catch {
      declaredDeps = 0
    }
    // 依赖协议规范化：模板里的 \`link:\` 是 pnpm 专有协议，npm 会直接报
    // EUNSUPPORTEDPROTOCOL（实测）。\`file:\` 两种包管理器都认，且语义一致（本地目录）。
    if (declaredDeps > 0) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { dependencies?: Record<string, string> }
        let changed = 0
        for (const [name, spec] of Object.entries(pkg.dependencies ?? {})) {
          if (spec.startsWith('link:')) {
            pkg.dependencies![name] = `file:${spec.slice('link:'.length)}`
            changed += 1
          }
        }
        if (changed > 0) {
          writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`)
          this.log(`[dsh-console/daemon] ${instanceId} 依赖协议规范化：${changed} 个 link: → file:`, { scope: 'deploy' })
        }
      } catch { /* 解析失败就原样交给安装器报错 */ }
    }
    if (declaredDeps > 0) {
      try {
        ConsoleService.installImpl(homeProfile)
        this.log(`[dsh-console/daemon] ${instanceId} 已安装 ${declaredDeps} 个模板声明依赖`, { scope: 'deploy' })
      } catch (e) {
        // 装不上就是装不上：显式失败，不留"目录在但起不来"的半成品
        throw new Error(`实例依赖安装失败（${declaredDeps} 个声明依赖）：${e instanceof Error ? e.message : String(e)}`)
      }
    }
    // 引用 runtime 池：把官方包软链到池（自研/社区包仍随实例安装）。
    // 创建即建立引用 → 之后升级 = 切软链，不再重拷发行包。
    if (inPool) {
      const linked = linkRuntimeInto(homeProfile, version!)
      if (!linked.ok) throw new Error(linked.error ?? `建立 runtime 引用失败（${String(version)}）`)
      this.log(`[dsh-console/daemon] ${instanceId} 引用 runtime ${String(version)}（软链 ${String(linked.linked ?? 0)} 个官方包）`, { scope: 'deploy' })
    }
  }

  /** 尝试占用实例操作锁；已被占用返回 false（调用方忽略新指令）。 */
  private opBegin(instanceId: string, op: InstanceOp): boolean {
    if (this.ops.has(instanceId)) return false
    this.ops.set(instanceId, op)
    return true
  }

  /** 释放实例操作锁。 */
  private opEnd(instanceId: string): void {
    this.ops.delete(instanceId)
  }

  /**
   * 落盘升级状态到实例 home 的 .dsh-upgrade-status.json（进度 UI 轮询读）。
   * daemon 执行面每步完成调用；console 经 @Remote getUpgradeStatus 跨实例查询。
   */
  private writeUpgradeStatus(spec: LaunchSpec, instanceId: string, status: Omit<UpgradeStatus, 'instanceId' | 'ts'>): void {
    try {
      const path = join(spec.dshHome, '.dsh-upgrade-status.json')
      writeFileSync(path, JSON.stringify({ instanceId, ...status, ts: Date.now() }, null, 2) + '\n', 'utf8')
    } catch {
      // 状态落盘失败不阻断升级事务。
    }
  }

  // --- daemon 角色：统一升级事务（快照 → 对齐发行包源 → 滚动重启 → 健康探测 → 失败自动回滚） ---

  /**
   * 升级实例发行包（daemon 执行面，handleDaemonControl 'upgrade' 入口）。事务语义：
   * 1. 快照实例 profile 发行包（滚动保留 {@link UPGRADE_SNAPSHOT_KEEP} 份，最新一份即回滚点）；
   * 2. reconcile：从守护发行包源（config.templateHome 对应 profile）重拷发行包
   *    （package.json/cordis.yml/node_modules…），**保留实例 patch**
   *    （cordis.patch.yml——端口/令牌/身份不动），写版本标记 .dsh-release.json；
   * 3. 滚动重启实例 + 健康探测（有端口 → 探测监听；无端口 → 固定宽限）；
   * 4. 任一步失败 → 自动回滚最近快照；应用已改动时回滚后重启。
   * 结果落盘实例 profile `.dsh-upgrade-result.json` + 事件（仅进程内可达——
   * channel 事件不跨 relay，跨进程 UI 完成态以实例在线状态为准，见
   * {@link emitUpgradeResult}）。
   * busy 锁全程持有（upgrade/restart/start 对同实例互斥）。
   */
  private async daemonUpgrade(instanceId: string, spec: LaunchSpec, version: string): Promise<void> {
    if (!this.opBegin(instanceId, 'upgrading')) {
      this.log(`[dsh-console/daemon] ${instanceId} 有操作进行中，忽略 upgrade`, { scope: 'upgrade' })
      return
    }
    const homeProfile = join(spec.dshHome, 'profiles', spec.profile)
    try {
      if (!existsSync(homeProfile)) {
        this.log(`[dsh-console/daemon] 升级 ${instanceId} 失败：实例 home 不存在（${homeProfile}）`, { scope: 'upgrade' })
        return
      }
      // 升级 = 切内核引用（R7）：目标版本在池里就切软链。
      // **老实例（自带安装、此前未引用池）的首次升级也走这条**——否则会退化成
      // "重拷发行包"，把创建时快照的插件组合换掉，且发行包源不是目标版本时只写了
      // 一个版本号戳（用户实见：控制台报升级完成，实例仍跑旧内核）。
      // 仅当目标不在池里时，才回落到"对齐守护发行包源"（其落地由下面的内核校验兜底）。
      const switchFrom = currentRuntimeVersion(homeProfile)
      const switchTo = version !== '' && runtimeReady(version) ? version : null
      const useSwitch = switchTo !== null && switchFrom !== switchTo
      /** 首次建立池引用：没有旧引用可切回，回滚点必须是快照。 */
      const firstLink = switchFrom === null
      if (version !== '' && switchFrom !== null && switchTo === null) {
        // 明确失败而不是抛异常：本方法由 `void` 调用且外层无 catch，抛出会变成未处理的
        // promise rejection（守护进程带着未处理异常继续跑）。
        const message = `目标 runtime 版本未在池：${version}（先导入该版本再升级）`
        this.log(`[dsh-console/daemon] 升级 ${instanceId} 失败：${message}`, { scope: 'upgrade' })
        this.recordUpgradeResult(homeProfile, instanceId, false, version, message, false)
        this.writeUpgradeStatus(spec, instanceId, { step: 'done', done: true, ok: false, error: message, version, message })
        this.emitUpgradeResult(instanceId, version, false, message, false)
        return
      }
      // 1. 快照（升级前状态 = 回滚点）。池→池切引用时回滚点就是旧引用，不需要拷贝；
      //    首次建立引用（自带安装 → 池）必须拷贝，否则回滚无处可退。
      this.writeUpgradeStatus(spec, instanceId, {
        step: 'snapshot',
        done: false,
        version,
        message: useSwitch && !firstLink ? `记录当前引用（${switchFrom}）…` : '开始升级：快照当前发行包…',
      })
      const snapRoot = join(spec.dshHome, '.dsh-upgrade-snapshots', instanceId)
      const snapshot = useSwitch && !firstLink ? '' : this.saveReleaseSnapshot(snapRoot, homeProfile)
      let applied = false
      try {
        // 2. 应用：切引用 or 对齐守护发行包源。
        this.writeUpgradeStatus(spec, instanceId, { step: 'snapshot', done: true, version, message: '快照完成（保留为回滚点）' })
        this.writeUpgradeStatus(spec, instanceId, {
          step: 'align',
          done: false,
          version,
          message: useSwitch ? `切换到 runtime ${String(switchTo)}…` : '对齐守护发行包源…',
        })
        if (useSwitch) {
          const switched = linkRuntimeInto(homeProfile, switchTo)
          if (!switched.ok) throw new Error(switched.error ?? '切引用失败')
        } else {
          this.applyReleaseFromTemplate(homeProfile, instanceId, spec, version)
        }
        if (ConsoleService.upgradeApplyError) throw ConsoleService.upgradeApplyError
        // 落地校验（切引用路径）：实例重启后**会解析到的内核**必须就是目标——软链没指向
        // 目标、或池内目录不是该版本，都不能记成升级完成。发行包重拷路径不动内核，
        // 那里的 version 是发行包版本（记录值），不做内核比对。
        if (useSwitch) {
          const landed = kernelVersionAt(homeProfile)
          if (landed !== switchTo) {
            throw new Error(`内核落地版本不符：期望 ${String(switchTo)}，实际 ${landed ?? '解不到'}（引用没指向池内该版本）`)
          }
        }
        applied = true
        this.log(
          `[dsh-console/daemon] 升级 ${instanceId}：${useSwitch ? `runtime 引用 ${String(switchFrom)} → ${String(switchTo)}` : `发行包已对齐守护源（version=${version || '当前'}）`}，滚动重启`,
          { scope: 'upgrade' },
        )
        this.writeUpgradeStatus(spec, instanceId, { step: 'align', done: true, version, message: useSwitch ? '引用已切换' : '发行包已对齐守护源' })
        // 2b. 档案先落：滚动重启按**档案版本**选池内 CLI（daemonStart；用旧内核拉起
        //     新包的失败信息毫无指向性）——必须写在重启之前。
        if (useSwitch) {
          spec.version = switchTo ?? undefined
          this.runtimeInstances.set(instanceId, spec)
          this.persistDeployedInstances()
        }
        // 3. 滚动重启 + 健康探测（给目标版本时校验实例自报版本）。
        this.writeUpgradeStatus(spec, instanceId, { step: 'restart', done: false, version, message: '滚动重启实例…' })
        await this.restartAfterUpgrade(instanceId, spec, useSwitch ? version : '')
        this.writeUpgradeStatus(spec, instanceId, { step: 'restart', done: true, version, message: '实例已重启' })
        this.writeUpgradeStatus(spec, instanceId, { step: 'health', done: false, version, message: '健康探测…' })
        // 健康探测结果经 restartAfterUpgrade 内确认；完成后标记 done。
        this.writeUpgradeStatus(spec, instanceId, { step: 'health', done: true, version, message: '健康检查通过' })
        this.recordUpgradeResult(homeProfile, instanceId, true, version)
        this.writeUpgradeStatus(spec, instanceId, { step: 'done', done: true, ok: true, version, message: '升级完成' })
        this.adminEvent('upgrade', instanceId, true, 'daemon', `version=${version || '当前'}${useSwitch ? '（切引用）' : ''}`)
        this.emitUpgradeResult(instanceId, version, true)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.log(`[dsh-console/daemon] 升级 ${instanceId} 失败（${message}），自动回滚`, { scope: 'upgrade' })
        // 4. 失败自动回滚：池→池切引用切回旧引用；首次建立引用/重拷发行包恢复快照。
        try {
          this.writeUpgradeStatus(spec, instanceId, { step: 'rollback', done: false, version, message: `升级失败（${message}），自动回滚…` })
          if (useSwitch && switchFrom !== null) {
            const back = linkRuntimeInto(homeProfile, switchFrom)
            if (!back.ok) throw new Error(back.error ?? '回滚切引用失败')
          } else {
            this.restoreReleaseSnapshot(snapshot, homeProfile)
          }
          if (useSwitch) {
            // 档案跟着回退（首次建立引用 → 回到未登记）。**显式写 null**：persistDeployedInstances
            // 会用 prev.version 兜底，把升级前落的目标版本又留下来。
            spec.version = switchFrom ?? undefined
            this.persistInstanceVersion(instanceId, spec, switchFrom ?? null)
          }
          // 回滚后的重启不校验目标版本（恢复的就是旧内核），只看端口在位。
          if (applied) await this.restartAfterUpgrade(instanceId, spec, '')
          this.recordUpgradeResult(homeProfile, instanceId, false, version, message, true)
          this.writeUpgradeStatus(spec, instanceId, { step: 'rollback', done: true, version, message: '已回滚到升级前版本' })
          this.writeUpgradeStatus(spec, instanceId, { step: 'done', done: true, ok: false, error: message, rolledBack: true, version, message: '升级失败，已回滚' })
          this.adminEvent('upgrade', instanceId, false, 'daemon', `已回滚：${message}`)
          this.emitUpgradeResult(instanceId, version, false, message, true)
        } catch (rollbackError) {
          this.log(`[dsh-console/daemon] 升级 ${instanceId} 回滚也失败: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`, { scope: 'upgrade' })
          this.recordUpgradeResult(homeProfile, instanceId, false, version, `升级失败且回滚失败: ${message}`, false)
          this.writeUpgradeStatus(spec, instanceId, { step: 'done', done: true, ok: false, error: `升级失败且回滚失败: ${message}`, version, message: '升级与回滚均失败' })
          this.emitUpgradeResult(instanceId, version, false, `升级失败且回滚失败: ${message}`, false)
        }
      }
    } finally {
      this.opEnd(instanceId)
    }
  }

  /**
   * 快照实例 profile 发行包到 snapRoot/<ts>/（滚动保留 {@link UPGRADE_SNAPSHOT_KEEP} 份，
   * 按时间戳名排序删最旧）。返回本次快照目录。
   */
  private saveReleaseSnapshot(snapRoot: string, homeProfile: string): string {
    mkdirSync(snapRoot, { recursive: true })
    const target = join(snapRoot, String(Date.now()))
    cpSync(homeProfile, target, { recursive: true })
    const dirs = readdirSync(snapRoot).filter((d) => /^\d+$/.test(d)).sort((a, b) => Number(b) - Number(a))
    for (const stale of dirs.slice(ConsoleService.UPGRADE_SNAPSHOT_KEEP)) {
      rmSync(join(snapRoot, stale), { recursive: true, force: true })
    }
    return target
  }

  /** 回滚：以快照目录整体替换实例 profile（rm + cp）。 */
  private restoreReleaseSnapshot(snapshot: string, homeProfile: string): void {
    rmSync(homeProfile, { recursive: true, force: true })
    mkdirSync(homeProfile, { recursive: true })
    cpSync(snapshot, homeProfile, { recursive: true })
  }

  /**
   * reconcile：从守护发行包源（config.templateHome 的对应 profile）重拷发行包条目到
   * 实例 profile。**跳过实例 patch（cordis.patch.yml）与版本标记**——身份/端口/令牌
   * 属于实例化值，不随发行包更新；无发行包源 → 抛错（触发回滚路径）。
   */
  private applyReleaseFromTemplate(homeProfile: string, instanceId: string, spec: LaunchSpec, version: string): void {
    // 源基目录按模板布局解析（**两种 templateHome 布局**：模板目录本身 / 含 profiles/ 的 home）。
    const base = this.templatesBase()
    // 源 = 基目录下实际存在的完整发行包 profile。不按目标实例名猜
    // （实例 profile 名 = 实例名，守护模板目录只有模板）。
    let source = ''
    if (base !== null && existsSync(base)) {
      const candidates = readdirSync(base).filter((n) => this.isReleaseProfile(join(base, n)))
      // 优先同 spec.profile 名（若守护模板恰好同名），否则取第一个完整发行包。
      source = candidates.includes(spec.profile)
        ? join(base, spec.profile)
        : (candidates.length > 0 ? join(base, candidates[0]) : '')
    }
    if (source === '') {
      throw new Error('守护未配置发行包源（config.templateHome 下无完整发行包 profile）')
    }
    for (const name of readdirSync(source)) {
      if (name === 'cordis.patch.yml' || name === '.dsh-release.json') continue
      const src = join(source, name)
      const dst = join(homeProfile, name)
      rmSync(dst, { recursive: true, force: true })
      cpSync(src, dst, { recursive: true })
    }
    writeFileSync(join(homeProfile, '.dsh-release.json'), JSON.stringify({ version, at: Date.now() }, null, 2) + '\n')
    this.log(`[dsh-console/daemon] ${instanceId} 发行包对齐自 ${source}`, { scope: 'upgrade' })
  }

  /**
   * 升级用滚动重启：停旧进程（守护子进程 kill 等退出；非守护拉起的在线实例走
   * 本机端口定位 kill 等释放）→ 以已对齐的发行包 spawn → 健康确认。
   * @param expectVersion - 健康判据要求的目标内核版本（空 = 不校验自报版本，回滚用）。
   */
  private async restartAfterUpgrade(instanceId: string, spec: LaunchSpec, expectVersion: string): Promise<void> {
    const child = this.children.get(instanceId)
    if (child !== undefined && child.exitCode === null) {
      await this.stopChildWait(instanceId, child)
    } else if (this.isInstanceOnline(instanceId)) {
      const port = spec.port
      if (port === undefined) throw new Error(`实例在线但无端口信息，无法重启（${instanceId}）`)
      this.killPortProcess(instanceId)
      for (let i = 0; i < ConsoleService.STOP_POLL_LIMIT && !(await ConsoleService.portFreeImpl(port)); i++) {
        await sleep(500)
      }
    }
    this.daemonStart(instanceId, spec)
    await this.waitUpgradeHealthy(instanceId, spec, expectVersion)
  }

  /** kill 守护子进程并等退出（SIGTERM → 宽限 SIGKILL → watchdog 兜底解锁，防永久挂起）。 */
  private stopChildWait(instanceId: string, child: ChildProcess): Promise<void> {
    return new Promise((resolve) => {
      if (child.exitCode !== null) {
        resolve()
        return
      }
      const grace = setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL')
      }, ConsoleService.UPGRADE_EXIT_MS)
      grace.unref?.()
      const watchdog = setTimeout(() => {
        clearTimeout(grace)
        this.log(`[dsh-console/daemon] ${instanceId} 升级停旧进程超时（进程未退出），继续回滚路径`, { scope: 'upgrade' })
        resolve()
      }, ConsoleService.RESTART_WATCHDOG_MS)
      watchdog.unref?.()
      child.once('exit', () => {
        clearTimeout(grace)
        clearTimeout(watchdog)
        resolve()
      })
      child.kill('SIGTERM')
    })
  }

  /**
   * 升级后健康确认：有端口 → 轮询「端口在位 **且**（给了目标版本时）实例自报的运行
   * 版本 == 目标」（最多 40s）；无端口 → 固定宽限（落地校验已在应用阶段做过）。
   *
   * 只看端口会把"旧进程还在答"当成升级成功（用户实见：控制台报升级完成，实例网页
   * 还是旧版本）。自报来自实例自己的 `/api/channel/identity`，是"它到底在跑哪个内核"
   * 的唯一权威口径——版本是运行时属性，不是磁盘布局。
   * @param expectVersion - 目标内核版本（空 = 不校验自报版本，如回滚后的重启）。
   */
  private async waitUpgradeHealthy(instanceId: string, spec: LaunchSpec, expectVersion: string): Promise<void> {
    const port = spec.port
    if (port === undefined) {
      await sleep(ConsoleService.UPGRADE_HEALTH_GRACE_MS)
      return
    }
    let lastReported: string | null = null
    for (let i = 0; i < ConsoleService.UPGRADE_PROBE_LIMIT; i++) {
      if (!(await ConsoleService.portFreeImpl(port))) {
        if (expectVersion === '') {
          this.log(`[dsh-console/daemon] ${instanceId} 升级后健康：http://127.0.0.1:${port} 监听中`, { scope: 'upgrade' })
          return
        }
        lastReported = await ConsoleService.identityProbeImpl(port)
        if (lastReported === expectVersion) {
          this.log(`[dsh-console/daemon] ${instanceId} 升级后健康：http://127.0.0.1:${port} 自报 ${expectVersion}`, { scope: 'upgrade' })
          return
        }
        if (i === 0 || i % 10 === 0) {
          this.log(`[dsh-console/daemon] ${instanceId} 升级后等待自报目标版本：期望 ${expectVersion}，当前 ${lastReported ?? '未应答'}`, { scope: 'upgrade' })
        }
      }
      await sleep(500)
    }
    // 不校验版本（发行包重拷路径/回滚重启）：保留"子进程存活即视为健康"的兜底
    // ——监听可能慢于探测窗口；校验版本时**不**兜底，否则又变成看端口猜成功。
    const child = this.children.get(instanceId)
    if (expectVersion === '' && child !== undefined && child.exitCode === null) {
      this.log(`[dsh-console/daemon] ${instanceId} 升级后探测超时但进程存活，视为健康`, { scope: 'upgrade' })
      return
    }
    throw new Error(
      expectVersion === ''
        ? `升级后健康探测超时（http://127.0.0.1:${port} 未监听，进程已退出）`
        : `升级后实例自报版本不是目标：期望 ${expectVersion}，实际 ${lastReported ?? '未应答'}（http://127.0.0.1:${port}）${this.peerGateHint(instanceId)}`,
    )
  }

  /**
   * 升级失败诊断：从实例自己的启动日志里捞 peer 闸门结论。
   *
   * 自报版本"未应答"最常见的成因不是没起来，而是**起来了但自研插件被 peer 闸门禁用**
   * （内核版本与插件 peer 不匹配）：通信面（`/api/channel/identity`）随 dsh-console 一起
   * 消失，外部只能看到"未应答"。把日志里的结论抬进错误文案，故障才可行动。
   * @param instanceId - 实例 id（日志文件名）。
   * @returns 以 `；` 开头的提示片段；日志里没有这类结论时为空串。
   */
  private peerGateHint(instanceId: string): string {
    try {
      const text = readFileSync(join(roleDataRoot('daemon'), 'logs', `${instanceId}.log`), 'utf8').slice(-128 * 1024)
      const names = [...new Set([...text.matchAll(/disabling profile plugin row "([^"]+)"/g)].map((m) => m[1]))]
      return names.length === 0
        ? ''
        : `；实例日志显示这些插件被 peer 闸门禁用（内核与插件 peer 版本不匹配）：${names.join(', ')}`
    } catch {
      return ''
    }
  }

  /**
   * 记录升级结果到实例 profile `.dsh-upgrade-result.json`（权威落盘：ok/回滚/错误
   * 可审计、可被实例目录使用者读取）。跨进程 UI 呈现以实例在线状态为准（见
   * {@link emitUpgradeResult} 的进程内限制说明）。
   */
  private recordUpgradeResult(homeProfile: string, instanceId: string, ok: boolean, version: string, error?: string, rolledBack?: boolean): void {
    try {
      writeFileSync(join(homeProfile, '.dsh-upgrade-result.json'), JSON.stringify({
        instanceId, ok, version, error, rolledBack, at: Date.now(),
      }, null, 2) + '\n')
      this.log(`[dsh-console/daemon] ${instanceId} 升级结果: ok=${String(ok)} version=${version}${rolledBack ? '（已回滚）' : ''}${error !== undefined ? ` error=${error}` : ''}`, { scope: 'upgrade' })
    } catch {
      // 落盘失败不影响主流程（daemon 日志已有完整事务）。
    }
  }

  /**
   * 升级结果经 task 平面事件回流。**注意：channel.emit/subscribe 为进程内实现
   * （事件不投 relay/broker）——跨进程（daemon→管理端 console）不会送达**，仅
   * 本进程订阅者（daemon 自身）可见；跨进程结果呈现依赖：实例在线状态（channel
   * 直连探测）+ 实例 profile 的 `.dsh-upgrade-result.json`（recordUpgradeResult）。
   * 跨进程 task 平面投递 = backlog（需扩展 channel 事件 relay）。
   */
  private emitUpgradeResult(instanceId: string, version: string, ok: boolean, error?: string, rolledBack?: boolean): void {
    try {
      this.ctx.channel.emit('task', 'system.upgrade.result', {
        owner: 'admin',
        sender: this.ctx.channel.instanceId ?? 'daemon',
        instanceId,
        version,
        ok,
        error,
        rolledBack,
        at: Date.now(),
      })
    } catch {
      // 事件面不可用（无订阅/无 relay）：完成态以实例状态（在线/版本）呈现。
    }
  }

  /**
   * daemon 角色：拉起实例。已在运行 → 忽略（幂等，含 busy 锁期间）。
   * spawn 后追踪子进程；exit/error 都清理（error 不清理会让死条目
   * 阻塞后续 start 的幂等判断）。
   */
  private daemonStart(instanceId: string, spec: LaunchSpec): void {
    const existing = this.children.get(instanceId)
    if (existing !== undefined && existing.exitCode === null) {
      this.log(`[dsh-console/daemon] ${instanceId} 已在运行，忽略 start`, { scope: 'daemon' })
      return
    }
    // 实例日志落盘（~/.dsh-daemon/logs/<id>.log，append）——stdio:'ignore'
    // 会让实例崩溃原因无从查起。
    const logDir = join(roleDataRoot('daemon'), 'logs')
    mkdirSync(logDir, { recursive: true })
    const fd = openSync(join(logDir, `${instanceId}.log`), 'a')
    // 拉起实例的 CLI：**实例档案里的 runtime 版本优先**（R7：创建时选的版本必须真的是它跑的内核），
    // 回退到"启动自己的 dsh"（process.argv[1]——daemon 是 `node <dsh-bin> --profile daemon` 起的）。
    // 为什么必须优先池：内核错配的失败信息毫无指向性（实测 rc.2/rc.1 错配报
    // `ctx.userQuestions.registerProvider is not a function`，且以"实例起不来"呈现）。
    const ownBin = ConsoleService.selfDshCommand()
    const version = spec.version
    let dshBin = ownBin
    if (version !== undefined && version !== '' && runtimeReady(version)) {
      const poolBin = join(runtimeDir(version), 'node_modules', '.bin', 'dsh')
      if (existsSync(poolBin)) dshBin = poolBin
      else this.log(`[dsh-console/daemon] 池内版本 ${version} 缺少 .bin/dsh，回退守护自身 CLI（${ownBin}）`, { scope: 'daemon', level: 'warn' })
    }
    this.log(`[dsh-console/daemon] ${instanceId} 启动 CLI = ${dshBin}（档案版本 ${version ?? '未登记'}）`, { scope: 'daemon' })
    const child = ConsoleService.spawnImpl(dshBin, ['--profile', spec.profile], {
      env: { ...process.env, DSH_HOME: spec.dshHome, ...spec.env },
      detached: true,
      stdio: ['ignore', fd, fd],
    })
    child.unref()
    // 状态来源 = channel 实例表（probe 靠 heartbeat 续期）。新拉起的实例必须登记，
    // 否则 heartbeat 抛 unknown instance 被吞 → 状态永远 offline（实测：deploy 出来的
    // 实例端口在应答，总控与守护两侧却都显示离线）。
    this.declareLocalInstance(instanceId, spec)
    this.children.set(instanceId, child)
    const cleanup = (): void => {
      if (this.children.get(instanceId) === child) this.children.delete(instanceId)
    }
    child.on('exit', cleanup)
    child.on('error', cleanup)
    this.log(`[dsh-console/daemon] 已拉起 ${instanceId}（dsh --profile ${spec.profile}，DSH_HOME=${spec.dshHome}）`, { scope: 'daemon' })
  }

  /**
   * daemon 角色：重启实例（三分支，busy 锁由调用方持有、完成时解除）：
   * - 守护拉起的（children 有且运行中）→ kill，等 exit 后拉起（watchdog 防永久锁死）；
   * - 非守护拉起的在线实例 → 发 stop 自退，等端口释放/超时后拉起；
   * - 离线 → 直接拉起。
   */
  private daemonRestart(instanceId: string, spec: LaunchSpec): void {
    const child = this.children.get(instanceId)
    if (child !== undefined && child.exitCode === null) {
      // 分支 1：守护拉起的——kill 后等 exit（SIGTERM → 宽限 SIGKILL），exit 再拉起。
      const watchdog = setTimeout(() => {
        this.log(`[dsh-console/daemon] ${instanceId} 重启超时（进程未退出），解锁（可手动重试）`, { scope: 'daemon' })
        this.opEnd(instanceId)
      }, ConsoleService.RESTART_WATCHDOG_MS)
      watchdog.unref?.()
      child.once('exit', (code, signal) => {
        clearTimeout(watchdog)
        this.log(`[dsh-console/daemon] ${instanceId} 旧进程退出（code=${String(code)} signal=${String(signal)}），拉起`, { scope: 'daemon' })
        try {
          this.daemonStart(instanceId, spec)
        } finally {
          this.opEnd(instanceId)
        }
      })
      this.killChild(child)
      return
    }
    if (this.ctx.channel.get(instanceId)?.status === 'online') {
      // 分支 2：非守护拉起的在线实例——本机端口定位 kill（同机守护能力，
      // 不依赖 relay 投递：目标可能没连 broker），等退出后拉起。
      this.killPortProcess(instanceId)
      this.log(`[dsh-console/daemon] ${instanceId} 非守护拉起，本机端口 kill，等待退出后拉起`, { scope: 'daemon' })
      void this.daemonStartAfterStop(instanceId, spec)
      return
    }
    // 分支 3：离线——直接拉起。
    try {
      this.daemonStart(instanceId, spec)
    } finally {
      this.opEnd(instanceId)
    }
  }

  /**
   * daemon 角色：等非守护拉起的实例自退后拉起（分支 2 的异步等待）。
   * spec.port 已知 → 轮询端口释放（最可靠，不依赖 broker TTL）；未知 → 固定窗口
   * （覆盖实例收件周期 30s + 自退 + 余量）。超时 → 重试 stop 后解锁（不强制拉起，
   * 避免端口冲突）。
   */
  private async daemonStartAfterStop(instanceId: string, spec: LaunchSpec): Promise<void> {
    const port = spec.port
    const finish = (): void => this.opEnd(instanceId)
    if (port === undefined) {
      await sleep(ConsoleService.STOP_SELF_EXIT_WAIT_MS)
      try {
        this.daemonStart(instanceId, spec)
      } finally {
        finish()
      }
      return
    }
    for (let i = 0; i < ConsoleService.STOP_POLL_LIMIT; i++) {
      if (await isPortFree(port)) {
        try {
          this.daemonStart(instanceId, spec)
        } finally {
          finish()
        }
        return
      }
      // 本机 kill 已发 SIGTERM（daemonStop/daemonRestart 分支 2），等端口释放即可；
      // 不再重发 stop（跨进程投递依赖目标实例 relay，且会积压）。
      await sleep(500)
    }
    this.log(`[dsh-console/daemon] ${instanceId} 等待退出超时（端口仍占用），解锁`, { scope: 'daemon' })
    finish()
  }

  /** 向子进程发 SIGTERM，宽限后 SIGKILL（对已退出进程无操作）。 */
  private killChild(child: ChildProcess): void {
    child.kill('SIGTERM')
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL')
    }, ConsoleService.KILL_GRACE_MS)
    timer.unref?.()
  }

  /** daemon 角色：停止实例——守护拉起的直接 kill；否则在线实例自退兜底
   * （有 broker 经指令投递；无 broker 时跨进程指令不可达 → 本机端口定位 kill）。 */
  /**
   * 删除实例（执行面）：守卫 → 停进程 → 目录归档 → 档案墓碑 → 从运行时清单移除。
   * 守卫先判（正式 web / 本机 daemon）——拒绝时**不改任何东西**并给出明确原因。
   */
  private async daemonDeleteLocal(instanceId: string, spec: LaunchSpec): Promise<ControlOutcome> {
    const reg = loadRegistry()
    const entry = findRegistryInstance(reg, instanceId)
    if (entry === undefined) return { ok: false, error: `实例 ${instanceId} 不在注册表，无法删除` }
    const denied = deleteGuard(entry)
    if (denied !== null) return { ok: false, error: denied }
    this.daemonStop(instanceId)
    // **决策 6 的顺序**：先停进程、确认真的退出，再归档——否则活进程会继续往被移走的目录写，
    // 也可能让紧随其后的新实例撞端口（review 实测：原实现停完立刻归档）。
    const gone = await this.waitProcessGone(instanceId, spec)
    if (!gone) {
      return { ok: false, error: `实例 ${instanceId} 在 ${ConsoleService.DELETE_STOP_TIMEOUT_MS}ms 内未退出，已放弃归档（目录与档案保持原样）` }
    }
    const archived = archiveInstance(entry)
    if (!archived.ok) return { ok: false, error: archived.error }
    this.runtimeInstances.delete(instanceId)
    this.ops.delete(instanceId)
    this.log(`[dsh-console/daemon] 已删除 ${instanceId}：目录归档到 ${archived.archivedAt ?? '(无目录)'}，档案转墓碑`, { scope: 'deploy' })
    this.adminEvent('delete', instanceId, true, 'daemon', `归档 ${archived.archivedAt ?? '无目录'}`)
    return { ok: true, detail: `已删除 ${instanceId}（归档 ${archived.archivedAt ?? '无目录'}，可用 restoreInstance 恢复）` }
  }

  /** 等待实例进程真的退出（子进程 exitCode / 端口释放），超时返回 false。 */
  private async waitProcessGone(instanceId: string, spec: LaunchSpec): Promise<boolean> {
    const deadline = Date.now() + ConsoleService.DELETE_STOP_TIMEOUT_MS
    while (Date.now() < deadline) {
      const child = this.children.get(instanceId)
      const childGone = child === undefined || child.exitCode !== null
      const port = spec.port
      const portGone = port === undefined ? true : await isPortFree(port)
      if (childGone && portGone) return true
      await sleep(100)
    }
    return false
  }

  private daemonStop(instanceId: string): void {
    const child = this.children.get(instanceId)
    if (child !== undefined && child.exitCode === null) {
      this.killChild(child)
      this.log(`[dsh-console/daemon] 已向 ${instanceId} 发 SIGTERM（宽限 ${ConsoleService.KILL_GRACE_MS}ms 后 SIGKILL）`, { scope: 'daemon' })
      return
    }
    if (this.ctx.channel.get(instanceId)?.status === 'online') {
      // 本机端口定位 kill（同机守护能力）——不依赖 relay 投递：目标实例可能
      // 没连 broker（混合部署），经 channel 发 stop 会静默丢失。
      this.killPortProcess(instanceId)
      return
    }
    this.log(`[dsh-console/daemon] ${instanceId} 已离线，无进程可停`, { scope: 'daemon' })
  }

  /**
   * 把本机实例登记进 channel 实例表（状态来源；daemon 构造期与运行期共用）。
   * addr 用回环 + 档案端口（主机相对语义——跨机探测不是本进程的职责）。
   */
  private declareLocalInstance(instanceId: string, spec: LaunchSpec): void {
    const addr = typeof spec.port === 'number' ? `http://127.0.0.1:${spec.port}` : ''
    this.ctx.channel.declare({ id: instanceId, name: instanceId, addr, status: 'online' })
  }

  /** 本机端口定位 kill（无 broker 时停非守护拉起实例）：lsof 找占用端口的进程发 SIGTERM。 */
  private killPortProcess(instanceId: string): void {
    const port = this.allInstanceSpecs()[instanceId]?.port
    if (port === undefined) {
      this.log(`[dsh-console/daemon] ${instanceId} 无端口信息，无法本机定位停止`, { scope: 'daemon' })
      return
    }
    // 只定位监听者（-sTCP:LISTEN）——裸 `lsof -ti tcp:<port>` 会同时列出连接方
    // （管理端/守护的探测 fetch 连接），误杀守护自身。
    ConsoleService.execImpl(`lsof -ti tcp:${port} -sTCP:LISTEN`, (error, stdout) => {
      if (error) {
        this.log(`[dsh-console/daemon] ${instanceId} 端口定位失败（lsof: ${error.message}），无法本机停止`, { scope: 'daemon' })
        return
      }
      const pids = stdout.trim().split('\n').filter(Boolean)
      if (pids.length === 0) {
        this.log(`[dsh-console/daemon] ${instanceId} 端口 ${port} 无占用进程（可能已离线）`, { scope: 'daemon' })
        return
      }
      for (const pid of pids) {
        try { process.kill(Number(pid), 'SIGTERM') } catch { /* 已退出 */ }
      }
      this.log(`[dsh-console/daemon] ${instanceId} 无 broker：端口 ${port} 进程 ${pids.join(',')} 已发 SIGTERM`, { scope: 'daemon' })
    })
  }

  /** instance 角色：实例自退执行器（收到 stop/restart 退出进程，重启由守护拉起）。 */
  private handleInstanceControl(command: ControlCommand, from: string): ControlOutcome {
    const action = resolveControlAction(command)
    switch (action) {
      case 'exit':
        // 积压旧指令判定：发送早于本进程启动 → 忽略（broker 持久队列补投的旧
        // stop/restart 会在守护重启链里"起来就被杀"）；当前指令（ts ≥ 启动时刻）
        // 照常执行——ts 精确区分，不误伤刚启动就要重启的合法指令。
        if (command.ts < this.startedAt) {
          console.log(`[dsh-console/instance] 忽略积压旧指令 ${from} 的 ${command.type}（ts=${command.ts} < 启动=${this.startedAt}）`)
          return { ok: true, detail: '积压旧指令已忽略' }
        }
        this.log(`[dsh-console/instance] 收到 ${from} 的 ${command.type} 指令，执行重启/停止（进程退出，守护拉起）`, { scope: 'instance' })
        setTimeout(() => process.exit(0), 300)
        return { ok: true, detail: '进程退出（守护拉起）' }
      case 'running':
        console.log(`[dsh-console/instance] 收到 ${from} 的 start 指令（已在运行）`)
        return { ok: true, detail: '已在运行' }
      case 'pending':
        console.log(`[dsh-console/instance] 收到 ${from} 的 ${command.type} 指令（v1 占位）`)
        return { ok: true, detail: 'v1 占位' }
    }
  }

  /** 实例是否在线（channel 发现的实例状态）。 */
  private isInstanceOnline(instanceId: string): boolean {
    return this.ctx.channel.get(instanceId)?.status === 'online'
  }

  // --- 主机档案 ---

  /** 登记主机（agent 上线/引导后调用）。 */
  registerHost(host: HostRecord): void {
    this.hosts.set(host.id, host)
  }

  /** 列出全部主机。 */
  listHosts(): HostRecord[] {
    return [...this.hosts.values()]
  }

  // --- 实例档案（实例管理服务提供者） ---

  /** 写入/更新实例档案。 */
  setInstanceRecord(record: InstanceRecord): void {
    this.instances.set(record.id, record)
  }

  /** 查询实例档案。 */
  getInstanceRecord(instanceId: string): InstanceRecord | undefined {
    return this.instances.get(instanceId)
  }

  /** 列出全部实例档案。 */
  listInstanceRecords(): InstanceRecord[] {
    return [...this.instances.values()]
  }

  /**
   * 解析"该把指令派给哪个守护"。优先级：
   * 1) channel 归属（多机注册的 host）→ 2) launch 配置里该实例的 host（守护 agent 名）；
   * 3) **本机唯一/在线守护**（launch 里第一个 host-* 键，或 channel 在线的唯一 host agent）——
   *    legacy 实例（`~/.dsh-<名>`）不在 launch 配置里，只有机器标识，靠这一条兜住（实测踩到）；
   * 4) 都不行 → 返回 undefined（调用方给可操作的错误）。
   * ⚠️ 注册表的 host 是**机器标识**（hostname），不是守护 agent 名，不能直接拿去派发。
   */
  private resolveTargetHost(instanceId: string): string | undefined {
    const byOwnership = this.ctx.channel.hostOf(instanceId)
    if (byOwnership !== undefined && byOwnership !== '') return byOwnership
    const fromLaunch = (this.config.launch?.[instanceId] as { host?: string } | undefined)?.host
    if (fromLaunch !== undefined && fromLaunch !== '') return fromLaunch
    const launchHosts = Object.keys(this.config.launch ?? {}).filter((k) => isHostAgent(k))
    const onlineHosts = this.ctx.channel.list().filter((i) => isHostAgent(i.id)).map((i) => i.id)
    const candidates = [...new Set([...onlineHosts, ...launchHosts])]
    return candidates.length === 1 ? candidates[0] : (launchHosts[0] ?? (onlineHosts.length > 0 ? onlineHosts[0] : undefined))
  }

  /** 已知守护清单（失败信息里列出，便于自查）。 */
  private knownHosts(): string[] {
    return [...new Set([
      ...Object.keys(this.config.launch ?? {}).filter((k) => isHostAgent(k)),
      ...this.ctx.channel.list().filter((i) => isHostAgent(i.id)).map((i) => i.id),
    ])]
  }

  /** 查询实例的访问地址（launch 配置 addr，跳转用；未配置返回 undefined）。 */
  getLaunchAddr(instanceId: string): string | undefined {
    return this.config.launch?.[instanceId]?.addr
  }

  // --- 生命周期 / 部署编排（控制面：决策，执行在 daemon/instance） ---

  /**
   * 启停/重启实例（typert @Remote）：按路由决定执行路径（见 resolveControlRoute）——
   * 有守护配置经守护执行（start 离线也可靠），否则在线实例自退兜底；upgrade/deploy
   * 始终投给实例本身（v1 占位）。
   * @param instanceId - 目标实例 id。
   * @param command - 控制指令类型（stop/start/upgrade/restart）。
   * @param payload - 载荷（如 upgrade 的目标版本；缺省空对象）。
   * @returns 下发结果（ok=false 时 error 说明原因）。
   */
  @Remote
  controlInstance(instanceId: string, command: 'stop' | 'start' | 'upgrade' | 'restart' | 'delete' | 'restore', payload: { version?: string }): ControlResult {
    return this.controlInstanceAs(instanceId, command, payload, 'system')
  }

  /**
   * 控制指令实体（审计身份显式传入）：HTTP 面从请求解析用户身份，@Remote 面
   * 暂无身份可得 → `system`。指令经台账派发时 actor 随条目落盘（审计留痕）。
   */
  private controlInstanceAs(
    instanceId: string,
    command: 'stop' | 'start' | 'upgrade' | 'restart' | 'delete' | 'restore',
    payload: { version?: string },
    actor: string,
  ): ControlResult {
    const result = this.controlInstanceCore(instanceId, command, payload, actor)
    // 下发型（细节以「已下发」开头）= 只受理，不记「成功」（与 deleteInstance 包装同口径）
    const dispatched = result.ok && (result.detail ?? '').startsWith('已下发')
    this.adminEvent(command, instanceId, result.ok, actor, result.ok ? (result.detail ?? '') : (result.error ?? ''), dispatched ? 'accepted' : undefined)
    return result
  }

  private controlInstanceCore(
    instanceId: string,
    command: 'stop' | 'start' | 'upgrade' | 'restart' | 'delete' | 'restore',
    payload: { version?: string },
    actor: string,
  ): ControlResult {
    // 目标侧短路（本机即目标实例）：跨实例 RPC 到达这里时直接执行自退，
    // 不再 remoteControl 递归（否则管理端→实例→再调自己→死循环）。
    // **只有 instance 角色**用本机实例 id（DSH_CHANNEL_ID，旧名兼容读）；
    // console/daemon 一律 undefined——它们是控制面/执行面，把自己当目标会自杀
    // （broker 退场前这里是 relay.agent，恒为 undefined；语义必须保持，实测有回归用例）。
    const selfId = this.config.role === 'instance' ? instanceIdFromEnv() : undefined
    if (instanceId === selfId) {
      const action = resolveControlAction({ id: 'rpc', type: command, payload, ts: Date.now() })
      if (action === 'exit') {
        // RPC 帧无发送时间戳（官方协议不加字段）→ 用启动窗口兜底过滤积压帧
        // （积压的旧 RPC）；当前调用（窗口外）照常执行。
        if (Date.now() - this.startedAt < ConsoleService.STARTUP_CONTROL_GRACE_MS) {
          console.log(`[dsh-console/instance] 启动窗口内忽略 RPC 面 ${command} 指令（迟到的旧指令）`)
          return { ok: true }
        }
        this.log(`[dsh-console/instance] 收到控制指令（RPC 面）${command}，进程退出（守护拉起）`, { scope: 'instance' })
        setTimeout(() => process.exit(0), 300)
      }
      return { ok: true }
    }
    // daemon 角色（RPC 面到达）：本机清单内的实例直接本机执行（进程管理在守护侧），
    // 不落入 console 决策路由（否则无 launch 配置 → route=instance → 转发回实例）。
    if (this.config.role === 'daemon' && this.config.instances?.[instanceId] !== undefined) {
      // 转发完整 payload（RPC/HTTP 面到达时保留 version 等载荷——勿只留 instanceId）。
      const outcome = this.handleDaemonControl({ id: 'rpc', type: command, payload: { instanceId, ...payload }, ts: Date.now() }, 'rpc')
      return outcome.ok
        ? { ok: true, ...(outcome.detail !== undefined ? { health: outcome.detail } : {}) }
        : { ok: false, error: outcome.error }
    }
    if (command === 'upgrade') {
      const upgradeHost = this.ctx.channel.hostOf(instanceId) ?? this.config.launch?.[instanceId]?.host
      const target = upgradeHost ?? (this.ctx.channel.channelMode === 'hub' ? undefined : instanceId)
      if (target === undefined) {
        return { ok: false, error: `实例 ${instanceId} 无守护宿主（无法派发升级）` }
      }
      return this.dispatchToHost(target, { type: command, payload: { instanceId, ...payload } }, actor)
    }
    // delete / restore 是**直接动作**（不是"该不该退出/等待"的生命周期路由）→ 直接下发目标守护，
    // 不经过 resolveControlRoute（它只认 start/stop/restart 的 exit/pending 语义）。
    if (command === 'delete' || command === 'restore') {
      // **本机守护就是执行面**：不要求"宿主信息"，本地执行（与 @Remote deleteInstance/restoreInstance 同实现）。
      if (this.config.role === 'daemon') {
        if (command === 'restore') {
          const r = restoreInstance(instanceId)
          if (!r.ok) return { ok: false, error: r.error }
          const entry = findRegistryInstance(loadRegistry(), instanceId)
          if (entry !== undefined) this.runtimeInstances.set(instanceId, this.specFromEntry(entry))
          return { ok: true, detail: `已恢复 ${instanceId}（目录 ${r.home ?? ''}，已重新纳入本机清单，待拉起）` }
        }
        const spec = this.instanceSpec(instanceId)
        if (spec === undefined) return { ok: false, error: `实例 ${instanceId} 不在本机清单` }
        void this.daemonDeleteLocal(instanceId, spec).then((o) => {
          if (!o.ok) this.adminEvent('delete', instanceId, false, 'daemon', o.error ?? '')
        }).catch((e: unknown) => this.adminEvent('delete', instanceId, false, 'daemon', e instanceof Error ? e.message : String(e)))
        return { ok: true, detail: '删除已受理（本机守护执行：停进程 → 确认退出 → 归档）' }
      }
      const targetHost = this.resolveTargetHost(instanceId)
      if (targetHost === undefined) {
        return { ok: false, error: `实例 ${instanceId} 无法确定目标守护——已知守护：${this.knownHosts().join(', ') || '（无）'}` }
      }
      return this.dispatchToHost(targetHost, { type: command, payload: { instanceId } }, actor)
    }
    const online = this.isInstanceOnline(instanceId)
    const daemonAgent = this.ctx.channel.hostOf(instanceId) ?? this.config.launch?.[instanceId]?.host
    const route = resolveControlRoute(command, online, daemonAgent)
    switch (route.action) {
      case 'noop':
        this.log(`[dsh-console] 控制 ${instanceId} ${command} → noop 忽略（${online ? '已在线' : '已离线'}）`, { scope: 'control' })
        return { ok: true }
      case 'daemon': {
        // 守护从未注册（launch.host 拼错，多机下也含"守护未上线"）→ 显式失败。
        if (this.ctx.channel.channelMode !== 'hub' && this.ctx.channel.get(route.daemonAgent) === undefined) {
          this.log(`[dsh-console] 控制 ${instanceId} ${command} → 失败：目标守护 ${route.daemonAgent} 未注册（launch 配置 host 疑错）`, { scope: 'control' })
          return { ok: false, error: `目标守护 ${route.daemonAgent} 未注册（检查 launch 配置 host）` }
        }
        this.log(`[dsh-console] 控制 ${instanceId} ${command} → 下发守护 ${route.daemonAgent}`, { scope: 'control' })
        return this.dispatchToHost(route.daemonAgent, { type: route.command, payload: { instanceId } }, actor)
      }
      case 'instance':
        // 无守护宿主的在线实例：多机下实例不开控制面（生命周期全经本机 daemon），
        // 显式失败；同机 local 模式保留直连自退（原行为）。
        if (this.ctx.channel.channelMode === 'hub') {
          return { ok: false, error: `实例 ${instanceId} 无守护宿主：多机模式下实例不暴露控制面` }
        }
        this.log(`[dsh-console] 控制 ${instanceId} ${command} → 下发实例自退（无守护兜底）`, { scope: 'control' })
        return this.remoteControl(instanceId, { instanceId, command: route.command })
      case 'error':
        this.log(`[dsh-console] 控制 ${instanceId} ${command} → 失败：${route.reason}`, { scope: 'control' })
        return { ok: false, error: route.reason }
    }
  }

  /**
   * 删除实例（typert @Remote）：守卫 → 停进程 → 目录归档（可恢复）→ 档案转墓碑。
   * 守卫（正式 web / 本机 daemon）在本地判定并**同步返回拒绝原因**——这类破坏性操作
   * 不能只回"已下发"（见实例模型 note 的静默失败台账项）。
   * @param instanceId - 目标实例 id。
   */
  @Remote
  async deleteInstance(instanceId: string): Promise<ControlResult> {
    const result = await this.deleteInstanceCore(instanceId)
    // 执行面本地删除（daemon 角色）是**真结果**；派发给守护则是「已下发」（异步）
    const dispatched = result.ok && (result.detail ?? '').startsWith('已下发')
    this.adminEvent('delete', instanceId, result.ok, 'system', result.ok ? (result.detail ?? '') : (result.error ?? ''), dispatched ? 'accepted' : undefined)
    return result
  }

  private async deleteInstanceCore(instanceId: string): Promise<ControlResult> {
    const reg = loadRegistry()
    const entry = findRegistryInstance(reg, instanceId)
    if (entry === undefined) return { ok: false, error: `实例 ${instanceId} 不在注册表，无法删除` }
    if (entry.status === 'deleted') {
      // 重复删除显式拒绝：否则第二次会"再归档一次"并回 ok，掩盖真实状态。
      return { ok: false, error: `实例 ${instanceId} 已是已删除状态（可用 restoreInstance 恢复）` }
    }
    const denied = deleteGuard(entry)
    if (denied !== null) return { ok: false, error: denied }
    if (this.config.role === 'daemon') {
      const spec = this.instanceSpec(instanceId)
      const outcome = await this.daemonDeleteLocal(instanceId, spec ?? { dshHome: entry.home, profile: entry.profileDir })
      return outcome.ok ? { ok: true, detail: outcome.detail } : { ok: false, error: outcome.error }
    }
    // 非 daemon 角色：路由到实例所属守护。host 取值优先级 = launch 配置的 host（部署时登记的
    // **守护 agent 名**，如 host-master）→ channel 归属 → 档案 host。⚠️ 注册表的 host 是**机器标识**
    // （hostname，如 DELONON-THINK），拼成 host-<hostname> 会派发到不存在的守护（review 实测）。
    const host = this.resolveTargetHost(instanceId)
    if (host === undefined) {
      return {
        ok: false,
        error: `实例 ${instanceId} 无法确定目标守护（launch 无该实例、也没有唯一可用的守护）——已知守护：${this.knownHosts().join(', ') || '（无）'}`,
      }
    }
    // 「已下发」不等于成功：异步执行的完成态看实例列表/墓碑，措辞不许写成"成功"（review 第 3 条）。
    const dispatched = this.dispatchToHost(host, { type: 'delete', payload: { instanceId } }, 'system')
    return dispatched.ok
      ? { ok: true, detail: `已下发守护 ${host} 执行删除（异步；完成态见「已删除」列表）` }
      : dispatched
  }

  /**
   * 已删除实例（墓碑）列表（typert @Remote）：UI「已删除」筛选读这里。
   * 墓碑**永久保留在档案里**（审计），但默认不在实例列表显示。
   */
  @Remote
  listDeletedInstances(): Array<{ id: string; host: string; deletedAt: string | null; archivePath?: string; version: string | null }> {
    const reg = loadRegistry()
    return listRegistryInstances(reg, { includeDeleted: true })
      .filter((i) => i.status === 'deleted')
      .map((i) => ({ id: i.id, host: i.host, deletedAt: i.deletedAt, archivePath: i.archivePath, version: i.version }))
  }

  /** 恢复实例（typert @Remote）：归档目录移回 + 档案转回 active（CLI/UI 同一入口）。 */
  @Remote
  restoreInstance(instanceId: string): ControlResult {
    const result = this.restoreInstanceCore(instanceId)
    this.adminEvent('restore', instanceId, result.ok, 'system', result.ok ? '' : (result.error ?? ''))
    return result
  }

  private restoreInstanceCore(instanceId: string): ControlResult {
    const r = restoreInstance(instanceId)
    if (!r.ok) return { ok: false, error: r.error }
    // 恢复后**重新纳入守护运行时清单**：否则守护的内存清单里没有它，紧接着的 start/delete 会
    // 回「不在本机清单」，必须重启守护才行（自测踩到）。
    const entry = findRegistryInstance(loadRegistry(), instanceId)
    if (this.config.role === 'daemon' && entry !== undefined) {
      this.runtimeInstances.set(instanceId, this.specFromEntry(entry))
      this.log(`[dsh-console/daemon] ${instanceId} 已恢复并重新纳入本机清单（待拉起）`, { scope: 'deploy' })
    }
    return { ok: true, detail: `已恢复 ${instanceId}（目录 ${r.home ?? ''}，待拉起）` }
  }

  /** 本机控制端口状态（typert @Remote）：是否真的在监听 + 失败原因。 */
  @Remote
  controlServerStatus(): { up: boolean; error: string } {
    return { up: this.controlServerUp, error: this.controlServerError }
  }

  /**
   * 实例模板清单（typert @Remote）：daemon 的 templateHome 下 profiles/* 目录名。
   * 创建向导的模板下拉读这里——模板 = 创建时快照（见实例模型 note），UI 不硬编码模板名。
   */
  @Remote
  listTemplates(): string[] {
    return this.templateNames()
  }

  /**
   * runtime 池视图（typert @Remote）：池内可用版本 + 引用它们的实例 + 内容自检。
   * UI 的「导入版本」与创建向导的版本下拉都读这里（池是版本的唯一来源）。
   */
  @Remote
  listRuntimePool(): RuntimePoolView {
    const reg = loadRegistry()
    const versions = listRuntimes().map((version) => {
      const check = verifyRuntime(version)
      return {
        version,
        inUseBy: instancesUsingVersion(reg, version),
        ok: check.ok,
        error: check.error,
      }
    })
    return { poolPath: poolRoot(), versions }
  }

  /**
   * 内核新版本检测（typert @Remote，**只读**）：本机 runtime 池最高版本 vs 官方
   * npm dist-tags。只报告——不写实例状态、不预填升级目标，升级仍由人显式发起
   * （{@link upgradeInstances}）。
   * @param refresh - 绕过 TTL 缓存强制重查（UI「检测更新」按钮）。
   * @returns 检测结果；网络/解析失败带 `error`（**不得**当成"已是最新"）。
   */
  @Remote
  async checkKernelUpdate(refresh?: boolean): Promise<KernelUpdateInfo> {
    return detectKernelUpdate({ refresh: refresh === true })
  }

  /** 同一时刻只允许一个 npm 安装（避免并发写 staging / 池）。 */
  private kernelInstallBusy = false

  /**
   * 导入 runtime 版本到池（typert @Remote；UI「导入版本」入口）。
   *
   * 两条路径：
   * 1. **本机已有安装**（默认 `~/dsh-alpha5-cli`，或显式 `source`）→ 直接硬链接导入（快，不联网）。
   * 2. **本机没有该版本**（检测出来的新版本通常属于这类）→ 从 npm 安装到池内 staging 再导入；
   *    安装是异步的（不阻塞宿主事件循环），同一时刻只允许一个。
   * 池不可变：同版本重复导入被拒绝；显式来源版本不符直接报错（不偷偷换来源）。
   * @param version - 目标版本号（= dsh 版本，如 0.2.1-rc.3）。
   * @param source - 来源目录（缺省 = 本机独立 CLI `~/dsh-alpha5-cli`）。
   */
  @Remote
  async importRuntimeVersion(version: string, source?: string): Promise<ControlResult> {
    const v = version.trim()
    if (v === '') return { ok: false, error: '版本号不能为空' }
    const explicitSource = source !== undefined && source !== '' ? source : undefined
    const local = importRuntime({ version: v, source: explicitSource })
    if (local.ok) {
      this.log(`[dsh-console] 导入 runtime ${v}：完成（${local.dir ?? ''}）`, { scope: 'upgrade' })
      this.adminEvent('import-runtime', v, true, 'system', '本地安装导入')
      return { ok: true, detail: `已从本机安装导入 runtime ${v}` }
    }
    // 池内已存在 / 显式来源失败：直接报错，不联网也不偷换来源。
    if (explicitSource !== undefined || (local.error ?? '').startsWith('版本已存在')) {
      this.adminEvent('import-runtime', v, false, 'system', local.error ?? '')
      return { ok: false, error: local.error ?? '导入失败' }
    }
    if (this.kernelInstallBusy) return { ok: false, error: '已有版本正在安装，请稍后再试' }
    this.kernelInstallBusy = true
    this.log(`[dsh-console] 池内没有 ${v}（${local.error ?? ''}），改为从 npm 安装…`, { scope: 'upgrade' })
    try {
      const r = await ConsoleService.kernelInstallImpl({ version: v })
      this.log(`[dsh-console] npm 安装并导入 runtime ${v}：${r.ok ? `完成（${r.dir ?? ''}）` : `失败（${r.error ?? ''}）`}`, { scope: 'upgrade' })
      this.adminEvent('import-runtime', v, r.ok, 'system', r.ok ? 'npm 安装' : (r.error ?? ''))
      return r.ok ? { ok: true, detail: `已从 npm 安装并导入 runtime ${v}` } : { ok: false, error: r.error ?? 'npm 安装失败' }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      this.adminEvent('import-runtime', v, false, 'system', msg)
      return { ok: false, error: `npm 安装异常：${msg}` }
    } finally {
      this.kernelInstallBusy = false
    }
  }

  /** 删除池内 runtime 版本（typert @Remote）：被实例引用时拒绝。 */
  @Remote
  removeRuntimeVersion(version: string): ControlResult {
    const result = this.removeRuntimeVersionCore(version)
    this.adminEvent('remove-runtime', version, result.ok, 'system', result.ok ? '' : (result.error ?? ''))
    return result
  }

  private removeRuntimeVersionCore(version: string): ControlResult {
    const r = removeRuntime(version)
    this.log(`[dsh-console] 删除 runtime ${version}：${r.ok ? '完成' : `拒绝（${r.error ?? ''}）`}`, { scope: 'upgrade' })
    return r.ok ? { ok: true, detail: `已删除 runtime ${version}` } : { ok: false, error: r.error ?? '删除失败' }
  }

  /**
   * 统一升级批次（typert @Remote）：多选实例 → 逐实例路由到其守护宿主
   * （launch.host / 档案 host），下发 'upgrade' 指令（payload 带 instanceId +
   * 目标版本）。守护执行事务（快照→对齐发行包源→滚动重启→失败回滚，见
   * {@link daemonUpgrade}）。ok=true 仅代表已下发——完成态经实例状态呈现
   * （事件仅进程内可达，跨进程以在线状态 + 实例 .dsh-upgrade-result.json 为准）。
   * @param instanceIds - 目标实例 id 列表（普通实例；守护本体/管理端自身排除）。
   * @param version - 目标发行包版本（记录值；守护以本机发行包源为实）。
   */
  @Remote
  upgradeInstances(instanceIds: string[], version: string): UpgradeBatchResult {
    const batch = this.upgradeInstancesCore(instanceIds, version)
    // 批次结果逐项判定：全成功才算成功（`results` 里每项自带 ok）
    const allOk = batch.results.every((r) => r.ok)
    this.adminEvent('upgrade-batch', instanceIds.join(','), allOk, 'system', `version=${version}；${batch.results.filter((r) => !r.ok).length} 项失败`)
    return batch
  }

  private upgradeInstancesCore(instanceIds: string[], version: string): UpgradeBatchResult {
    const selfId = this.ctx.channel.instanceId
    const results: UpgradeItemResult[] = instanceIds.map((instanceId) => {
      if (isHostAgent(instanceId)) {
        return { instanceId, ok: false, error: '守护主机本体不支持升级（v1）：请升级其下实例' }
      }
      if (selfId !== undefined && instanceId === selfId) {
        return { instanceId, ok: false, error: '管理端自身不可升级（v1）' }
      }
      if (version === '') return { instanceId, ok: false, error: '目标版本为空' }
      const record = this.getInstanceRecord(instanceId)
      const daemonAgent = this.ctx.channel.hostOf(instanceId) ?? this.config.launch?.[instanceId]?.host ?? record?.host
      if (daemonAgent === undefined || daemonAgent === '') {
        return { instanceId, ok: false, error: '无守护宿主（launch/档案未配 host）' }
      }
      if (daemonAgent === instanceId) {
        return { instanceId, ok: false, error: '守护不能升级自身（launch 配置 host 指向自己）' }
      }
      // 同机 local 模式：守护必须先被声明（launch 声明或注册）；否则无从直连。
      if (this.ctx.channel.channelMode !== 'hub' && this.ctx.channel.get(daemonAgent) === undefined) {
        return { instanceId, ok: false, error: `目标守护 ${daemonAgent} 未注册` }
      }
      const dispatched = this.dispatchToHost(daemonAgent, { type: 'upgrade', payload: { instanceId, version } }, 'system')
      return dispatched.ok
        ? { instanceId, ok: true }
        : { instanceId, ok: false, error: dispatched.error ?? '派发失败' }
    })
    return { results }
  }

  /**
   * 派发控制指令给守护宿主：多机 hub 模式经 channel 落盘台账（worker 长轮询取走，
   * 未注册目标显式失败）；同机 local 模式走直连 RPC（守护控制端口，原行为）。
   * @param hostId - 目标守护 id。
   * @param command - 指令（不含 id/ts）。
   * @returns 派发结果（ok 仅代表已受理/已下发）。
   */
  private dispatchToHost(hostId: string, command: Omit<ControlCommand, 'id' | 'ts'>, actor: string): ControlResult {
    if (this.ctx.channel.channelMode === 'hub') {
      const dispatched = this.ctx.channel.sendControl(hostId, command, actor)
      this.log(
        dispatched.ok
          ? `[dsh-console] 指令 ${command.type} 已入队守护 ${hostId}（actor=${actor}，commandId=${dispatched.commandId ?? ''}）`
          : `[dsh-console] 指令 ${command.type} 派发守护 ${hostId} 失败：${dispatched.error ?? ''}`,
        { scope: 'control' },
      )
      return dispatched.ok
        ? { ok: true, ...(dispatched.commandId !== undefined ? { commandId: dispatched.commandId } : {}) }
        : { ok: false, error: dispatched.error }
    }
    const payload = command.payload as { instanceId?: string } | undefined
    const instanceId = payload?.instanceId
    // 同机 local 模式：有 addr → 直连守护控制端口；无 addr → 进程内回环（本机守护/
    // 单进程模拟）；两种都能给出生死结论，不留"已下发"的假成功。
    const addr = this.ctx.channel.get(hostId)?.addr
    if (addr === undefined || addr === '') {
      const loopback = this.ctx.channel.sendControl(hostId, command)
      if (!loopback.ok) return { ok: false, error: loopback.error }
      // 同进程回环：接收者同步返回的结论要回传——否则守护明确拒绝（如"版本不在池"）时
      // 上层仍拿到 ok:true（"已下发"），调用方与 UI 都以为成功（台账第 1 条）。
      if (loopback.outcome !== undefined && !loopback.outcome.ok) {
        return { ok: false, error: loopback.outcome.error ?? '目标拒绝执行' }
      }
      return { ok: true, ...(loopback.commandId !== undefined ? { commandId: loopback.commandId } : {}) }
    }
    if (instanceId === undefined) return { ok: false, error: `${command.type} 缺少 instanceId` }
    if (command.type === 'delete' || command.type === 'restore') {
      // delete/restore 不经 controlInstance 的窄联合（那是 stop/start/restart 的生命周期语义）
      return this.remoteLifecycle(hostId, command.type, instanceId)
    }
    if (command.type === 'deploy') {
      // deploy 在守护侧是独立方法（console/deployInstance），local 模式有 addr 时同样直连下发
      // ——否则同机部署根本走不通（实测：UI 新建实例报"需要 hub 模式"）。
      return this.remoteLifecycle(hostId, 'deploy', instanceId, command.payload)
    }
    if (command.type === 'upgrade') {
      // upgrade 与 deploy 同类：守护侧是独立升级事务（handleDaemonControl 'upgrade'），
      // local 模式有 addr 时同样直连下发；载荷必须带目标版本（守护按 payload.version
      // 选池内 runtime，丢了版本就退化成"按当前发行包源重新对齐"）。
      const version = (command.payload as { version?: string } | undefined)?.version
      return this.remoteLifecycle(hostId, 'upgrade', instanceId, { version })
    }
    if (command.type !== 'stop' && command.type !== 'start' && command.type !== 'restart') {
      return { ok: false, error: `${command.type} 需要 hub 模式（多机台账派发）；同机 local 模式只直连 stop/start/restart/delete/restore/deploy/upgrade` }
    }
    return this.remoteControl(hostId, { instanceId, command: command.type })
  }

  /**
   * 经 callRemote 调目标实例/守护的 console.controlInstance（typert 跨实例 RPC，
   * 目标侧本地执行，返回回执）。直连优先、broker 兜底；不可达 → 降级 sendControl。
   */
  /**
   * 经直连 RPC 下发 delete/restore/deploy/upgrade（这些动作不属于 stop/start/restart
   * 的生命周期语义，因此不共用 remoteControl 的窄联合）。语义同 dispatchToHost：ok = 已下发，异步完成。
   */
  private remoteLifecycle(targetId: string, command: 'delete' | 'restore' | 'deploy' | 'upgrade', instanceId: string, payload: unknown = {}): ControlResult {
    // **直接按 addr POST**，不用 channel.callRemote：后者要求目标在 channel 的实例表里且 online，
    // 而守护 agent（host-*）不在那张表 → 会 reject，我此前还把它 catch 掉了 = 静默不生效（实测踩到）。
    // 帧格式与守护控制面一致（`console/<method>`），已有手工验证。
    const launchSpec = this.config.launch?.[targetId] as { addr?: string } | undefined
    const addr = launchSpec?.addr ?? this.ctx.channel.get(targetId)?.addr
    if (addr === undefined || addr === '') {
      return { ok: false, error: `守护 ${targetId} 无可直连 addr，无法下发 ${command}` }
    }
    const method = command === 'deploy' ? 'deployInstance' : 'controlInstance'
    const args = command === 'deploy'
      ? { request: payload }
      // upgrade 经 controlInstance 承载，版本在嵌套 payload.version（守护侧边界只解这一层）。
      : command === 'upgrade'
        ? { instanceId, command, payload: (payload ?? {}) as { version?: string } }
        : { instanceId, command, payload: {} }
    const url = `${addr.replace(/\/$/, '')}/api/console/${method}`
    void ConsoleService.fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: `console/${method}`, payload: { args } }),
    }).then(async (res) => {
      const data = (await res.json().catch(() => null)) as { result?: { ok?: boolean; error?: { message?: string } } } | null
      if (data?.result?.ok === false) {
        // **不吞错**：下发失败要留痕（此前 catch(() => {}) 让删除静默不生效）
        this.log(`[dsh-console] 下发 ${command} ${instanceId} → ${targetId} 失败：${data.result.error?.message ?? '未知原因'}`, { scope: 'control', level: 'error' })
        this.adminEvent(command, instanceId, false, 'system', data.result.error?.message ?? '下发失败')
      }
    }).catch((e: unknown) => {
      const reason = e instanceof Error ? e.message : String(e)
      this.log(`[dsh-console] 下发 ${command} ${instanceId} → ${targetId} 异常：${reason}`, { scope: 'control', level: 'error' })
    })
    this.log(`[dsh-console] 控制 ${instanceId} ${command} → 直连 RPC 下发守护 ${targetId}（${addr}）`, { scope: 'control' })
    return { ok: true, detail: `已下发守护 ${targetId} 执行 ${command}（异步；完成态见列表/墓碑）` }
  }

  private remoteControl(targetId: string, args: { instanceId: string; command: 'stop' | 'start' | 'restart' }): ControlResult {
    const result = this.ctx.channel.callRemote<ControlResult>(targetId, {
      namespace: 'console',
      method: 'controlInstance',
      // wire 参数必填 payload（target 侧 boundary 校验）——跨实例控制 v1 不带载荷。
      args: { ...args, payload: {} },
    }, 15_000)
    // 同步返回（v1）：发起后即视为成功（回执异步——真结果经 UI 刷新/事件呈现）。
    // 目标不可达（无 addr 且无 broker）→ 降级 sendControl（原行为）。
    if (!this.ctx.channel.get(targetId)?.addr) {
      // 吸收 callRemote 的异步拒绝（降级路径不再等待回执）。
      result.catch(() => { /* 降级路径：sendControl 已发，忽略回执 */ })
      this.ctx.channel.sendControl(targetId, { type: args.command, payload: { instanceId: args.instanceId } })
      this.markOfflineOverride(args.instanceId, args.command)
      return { ok: true }
    }
    // 发起跨实例 RPC（不阻塞；回执超时/失败由调用方 UI 呈现）。
    void result.then((r) => {
      if (!r.ok) this.log(`[dsh-console] 跨实例控制 ${targetId} ${args.command} 失败: ${r.error.code}: ${r.error.message}`, { scope: 'control' })
    }).catch((e) => {
      this.log(`[dsh-console] 跨实例控制 ${targetId} 调用异常: ${e instanceof Error ? e.message : String(e)}`, { scope: 'control' })
    })
    this.markOfflineOverride(args.instanceId, args.command)
    return { ok: true }
  }

  /**
   * 下发后更新 UI 离线覆盖：stop/restart → 立即标记 offline（broker TTL 滞后期间
   * 也即时显示）；start → 清除覆盖（实例启动/上线后回到 channel 状态）。
   */
  private markOfflineOverride(instanceId: string, command: 'stop' | 'start' | 'restart'): void {
    if (command === 'start') {
      this.offlineOverride.delete(instanceId)
      return
    }
    this.offlineOverride.set(instanceId, { op: command, ts: Date.now() })
  }

  /**
   * 部署新主机（半自动引导，typert @Remote）：生成本机 agent 部署物
   * （profile 目录 + 实例令牌）与 SSH 引导命令序列，返回给 UI 展示——
   * 用户复制执行（scp 推 profile → ssh 起 headless daemon → 注册）。
   * 与 scripts/bootstrap/agent.mjs 同逻辑（管理端本地生成，不执行 SSH）。
   * @param instanceId - 实例 id（如 web5）。
   * @param hostAddr - SSH 目标（user@host）。
   * @param version - 发行包版本（缺省 rc.1）。
   * @param alias - 主机别名（可选，''=无；写入部署物 .dsh-alias 随引导传到目标机）。
   * @returns BootstrapResult（ok=false 时 error 说明原因）。
   */
  @Remote
  bootstrapHost(instanceId: string, hostAddr: string, version: string, alias: string): BootstrapResult {
    if (!/^[a-zA-Z0-9-]+$/.test(instanceId)) return { ok: false, error: `非法实例 id: ${instanceId}` }
    if (!hostAddr.includes('@')) return { ok: false, error: `SSH 地址需为 user@host 格式: ${hostAddr}` }
    // version/alias 必填参数（typert @Remote 参数不能有默认值）；空串视为缺省。
    const ver = version !== '' ? version : '0.1.2-rc.1'
    const name = typeof alias === 'string' ? alias.trim() : ''
    // 1. 生成实例令牌（32 hex，注入 agent profile 做注册/心跳校验）。
    const token = randomBytes(16).toString('hex')
    // 2. 生成本机 agent profile 目录（发行包最小集 + 令牌配置）。
    const dir = `agent-${instanceId}`
    try {
      mkdirSync(dir, { recursive: true })
      writeFileSync(resolve(dir, 'package.json'), JSON.stringify({
        name: `dsh-agent-${instanceId}`,
        private: true,
        version: ver,
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', 'dsh-console', 'dsh-user'] } },
      }, null, 2) + '\n')
      writeFileSync(resolve(dir, 'cordis.yml'), '[]\n')
      writeFileSync(resolve(dir, 'cordis.patch.yml'), [
        '# agent 最小集补丁层：执行面角色 + 实例令牌注入（只挂通信面）。',
        `- { "id": "dsh-console", "config": { "role": "agent", "channel": { "tokens": { "${instanceId}": "${token}" } } } }`,
      ].join('\n') + '\n')
      if (name !== '') writeFileSync(resolve(dir, '.dsh-alias'), name + '\n')
    } catch (error) {
      return { ok: false, error: `生成 agent profile 失败: ${error instanceof Error ? error.message : String(error)}` }
    }
    // 3. SSH 引导命令（scp 推 profile → ssh 起 headless daemon）。
    const sshCommands = [
      `scp -r ${dir} ${hostAddr}:~/.dsh-agent-${instanceId}`,
      `ssh ${hostAddr} 'cd ~/.dsh-agent-${instanceId} && dsh bootstrap --profile agent-${instanceId} --version ${ver}'`,
      `ssh ${hostAddr} 'echo "agent ${instanceId} 引导完成；已启动 headless host 实例，将向 console 注册"'`,
    ]
    return { ok: true, token, instanceId, alias: name, profileDir: dir, sshCommands }
  }

  /**
   * 部署新实例（typert @Remote）：console 声明期望状态 → daemon 复用本地
   * 已装发行包落地（建 dshHome + patch 实例化 + daemonStart）。
   * 登记档案（从请求造 InstanceRecord）并下发完整 deploy 请求给 daemon。
   * @param request - 部署请求（host/instanceId/version/profile/dshHome/port/token/env）。
   * @returns ok（仅代表已登记下发；实际拉起由 daemon 执行，UI 经实例状态刷新呈现）。
   */
  @Remote
  deployInstance(request: DeployInstanceRequest): ControlResult {
    const result = this.deployInstanceCore(request)
    this.adminEvent('deploy', request.instanceId, result.ok, 'system', result.ok ? '' : (result.error ?? ''))
    return result
  }

  private deployInstanceCore(request: DeployInstanceRequest): ControlResult {
    // 客户端可能传了个不认识的名字（实测：UI 受控下拉显示 host-master、state 还是初始 'host1'
    // → 报「目标 host1 无本机接收者」）。这里以"已知守护"为准纠正，纠正不了才失败并列出可用守护。
    const known = this.knownHosts()
    if (request.host === undefined || request.host === '' || (known.length > 0 && !known.includes(request.host))) {
      const resolved = this.resolveTargetHost(request.instanceId)
      if (resolved !== undefined) {
        this.log(`[dsh-console] deploy ${request.instanceId}：请求的目标守护 "${String(request.host)}" 不可用 → 改用 ${resolved}`, { scope: 'deploy' })
        request = { ...request, host: resolved }
      } else if (known.length > 0) {
        return { ok: false, error: `目标守护 "${String(request.host)}" 不是已知守护——可用：${known.join(', ')}` }
      }
    }
    const { host, instanceId, name, version, addr } = request
    if (!host || !instanceId || !version) return { ok: false, error: '部署请求缺 host/instanceId/version' }
    // 先派发再登记：登记 = 已受理（派发失败时不留下"有档案无人执行"的假成功）。
    const dispatched = this.dispatchToHost(host, { type: 'deploy', payload: request }, 'system')
    if (!dispatched.ok) return dispatched
    // 登记档案（管理端视角可查；status=offline 等 daemon 拉起后由注册上报置 online）。
    this.setInstanceRecord({
      id: instanceId,
      name: name ?? instanceId,
      addr: addr ?? '',
      status: 'offline',
      owner: 'admin',
      type: 'normal',
      host,
      version,
    })
    return dispatched
  }


  // --- 日志（v1：只读侦察，daemon 角色读本机文件；console 角色转发到守护） ---

  /** 日志路径：daemon 角色读 ~/.dsh-daemon/ 下文件（logs/<id>.log + daemon.log）；
   * console 角色读本机 console.log + 经 callRemote 转发到守护读其实例日志。 */
  private logPathFor(target: LogTarget): string | null {
    if (this.config.role === 'daemon') {
      if (target.kind === 'daemon') return join(roleDataRoot('daemon'), 'daemon.log')
      // 实例：必须在本机清单内（白名单防任意文件读；含 deploy 出来的实例）
      const spec = this.allInstanceSpecs()[target.instanceId]
      if (spec === undefined) return null
      return join(roleDataRoot('daemon'), 'logs', `${target.instanceId}.log`)
    }
    if (this.config.role === 'console') {
      if (target.kind === 'daemon') {
        // console 角色读本机 console.log（自身 'daemon' target 语义 = console 自身）
        return Logger.resolvePath('console')
      }
      // 实例：console 角色不直读文件 → 经 callRemote 转发到守护；返回 null 触发转发
      return null
    }
    // instance 角色：无管理面，禁止读日志
    return null
  }

  /** 单文件 stat 元信息；不存在返回 null。 */
  private logStat(path: string): LogFileMeta | null {
    if (!existsSync(path)) return null
    try {
      const st = statSync(path)
      const id = path.endsWith('daemon.log') ? 'daemon'
        : path.includes('/logs/') ? basename(path, '.log')
        : basename(path, '.log')
      return { id, path, size: st.size, mtime: st.mtimeMs }
    } catch {
      return null
    }
  }

  /**
   * 列出守护可读的日志文件（typert @Remote）。daemon 角色：~/.dsh-daemon/logs/*.log
   * + daemon.log（白名单内实例 + 守护自身）；console 角色：转发到 launch 配置的
   * 守护（@Remote 重入——console 不直读文件）。
   * @returns 守护自身日志 + 实例日志列表（按 launch/instances 配置顺序；缺文件跳过）。
   */
  @Remote
  listLogFiles(): LogFileList {
    if (this.config.role === 'daemon') {
      const daemon = this.logStat(join(roleDataRoot('daemon'), 'daemon.log'))
      const logDir = join(roleDataRoot('daemon'), 'logs')
      const instances: LogFileMeta[] = []
      const specs = this.allInstanceSpecs()
      for (const id of Object.keys(specs)) {
        const m = this.logStat(join(logDir, `${id}.log`))
        if (m !== null) instances.push(m)
      }
      return { daemon, instances }
    }
    if (this.config.role === 'console') {
      // console 角色：只返回本机 console.log（自身）。跨守护实例日志的转发读取属
      // 异步 @Remote（v2，见 note）——v1 不在同步方法里 fire-and-forget callRemote：
      // 守护(host1)不可达时其 5s 超时 rejection 无人 catch → Node unhandledRejection
      // 会把整个 web2 判 fatal 崩掉（此前"web2 总断"根因）。实例日志项待 v2 补齐。
      const selfMeta = this.logStat(Logger.resolvePath('console') ?? '')
      return { daemon: selfMeta, instances: [] }
    }
    return { daemon: null, instances: [] }
  }

  /**
   * 读日志（typert @Remote）。daemon 角色：白名单内读本机；console 角色：转发到
   * 守护读实例；console 角色读 'daemon' target = 本机 console.log。
   * @param target - 'daemon' 或指定实例 id。
   * @param opts - tail/maxBytes（默认 tail=200, maxBytes=512KB）。
   */
  @Remote
  async readLog(target: LogTarget, opts: LogReadOptions): Promise<LogReadResult> {
    const tail = opts.tail ?? 200
    const maxBytes = opts.maxBytes ?? 512 * 1024
    if (this.config.role === 'daemon') {
      const path = this.logPathFor(target)
      if (path === null) return { records: [], total: 0, truncated: false }
      // 记录角色按文件归属推断：daemon.log → 'daemon'；logs/<id>.log（实例 stdout）→ 'instance'。
      const recordRole = basename(path) === 'daemon.log' ? 'daemon' : 'instance'
      return this.readLogFromFile(recordRole, path, tail, maxBytes)
    }
    if (this.config.role === 'console') {
      if (target.kind === 'daemon') {
        // console 角色读 'daemon' target = 本机 console.log（role='console'）。
        const path = Logger.resolvePath('console')
        if (path === null) return { records: [], total: 0, truncated: false }
        return this.readLogFromFile('console', path, tail, maxBytes)
      }
      // 实例：经 callRemote 转发到守护
      const spec = this.config.launch?.[target.instanceId]
      if (spec === undefined || spec.host === undefined || spec.host === '') {
        return { records: [], total: 0, truncated: false, error: `实例 ${target.instanceId} 无守护宿主信息（launch 配置缺失），无法读取其日志` }
      }
      // 实例：经 callRemote 转发到守护并**等待结果**（此前是 fire-and-forget + 空返回，
      // UI 只能看到"没有日志"——静默失败；见实例模型 note 台账项）。
      try {
        const forwarded = await this.ctx.channel.callRemote<LogReadResult>(spec.host, {
          namespace: 'console', method: 'readLog', args: { target, opts },
        }, 5_000)
        // callRemote 返回 RemoteResult 包装——失败要变成"读失败"而不是"没有日志"
        if (!forwarded.ok) {
          return { records: [], total: 0, truncated: false, error: `守护 ${spec.host} 读取失败：${forwarded.error.message}` }
        }
        return forwarded.value ?? { records: [], total: 0, truncated: false, error: `守护 ${spec.host} 返回空结果` }
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e)
        this.log(`[dsh-console] 转发读实例日志失败（${spec.host}/${target.instanceId}）: ${reason}`, { scope: 'console' })
        return { records: [], total: 0, truncated: false, error: `转发到守护 ${spec.host} 失败：${reason}` }
      }
    }
    return { records: [], total: 0, truncated: false }
  }

  /**
   * 查升级状态（typert @Remote）。daemon 角色：读本机实例 home 的状态文件；
   * console 角色：经 callRemote 转发到守护查询（与日志转发同模式）。
   * @param instanceId - 实例 id。
   * @returns 状态（无记录/不可达 → step='done' + ok=false + error 说明）。
   */
  @Remote
  async getUpgradeStatus(instanceId: string): Promise<UpgradeStatus> {
    if (this.config.role === 'daemon') {
      const spec = this.config.instances?.[instanceId]
      if (spec === undefined) {
        return { instanceId, step: 'done', done: true, ok: false, version: '', error: '实例不在本机清单', ts: Date.now(), message: '无状态' }
      }
      try {
        const path = join(spec.dshHome, '.dsh-upgrade-status.json')
        if (!existsSync(path)) {
          return { instanceId, step: 'done', done: true, version: '', ts: Date.now(), message: '无升级记录' }
        }
        const raw = JSON.parse(readFileSync(path, 'utf8')) as UpgradeStatus
        return { ...raw, instanceId }
      } catch {
        return { instanceId, step: 'done', done: true, ok: false, version: '', error: '状态文件损坏', ts: Date.now(), message: '状态读取失败' }
      }
    }
    if (this.config.role === 'console') {
      // 实例：经 callRemote 转发到守护查（@Remote 跨实例重入，async 可 await）。
      const spec = this.config.launch?.[instanceId]
      if (spec === undefined || spec.host === undefined || spec.host === '') {
        return { instanceId, step: 'done', done: true, ok: false, version: '', error: '无守护宿主', ts: Date.now(), message: '无状态' }
      }
      try {
        const r = await this.ctx.channel.callRemote<UpgradeStatus>(spec.host, {
          namespace: 'console', method: 'getUpgradeStatus', args: { instanceId },
        }, 5_000)
        if (r.ok) return { ...(r.value as UpgradeStatus), instanceId }
        return { instanceId, step: 'done', done: true, ok: false, version: '', error: `守护查询失败: ${r.error?.code ?? 'unknown'}`, ts: Date.now(), message: '无状态' }
      } catch (e) {
        return { instanceId, step: 'done', done: true, ok: false, version: '', error: e instanceof Error ? e.message : String(e), ts: Date.now(), message: '守护不可达' }
      }
    }
    return { instanceId, step: 'done', done: true, version: '', ts: Date.now(), message: '' }
  }

  /**
   * 读文件并解析为 records：maxBytes 兜底（超限视为 truncated）+ tail 取最后 N 条
   * record（0=全文）。每非空行逐条解析（见 {@link parseLogLine}）：结构化 JSONL 行
   * 采用为 LogRecord；老 `[ISO] msg` 自由文本行宽松解析为 level:null 的 legacy 记录。
   * @param role - 该文件归属的记录角色（daemon.log → 'daemon'、console.log → 'console'、
   *   实例 stdout logs/<id>.log → 'instance'）。
   * @param path - 日志文件路径。
   * @param tail - 取文件末尾 N 条记录；0 = 全部。
   * @param maxBytes - 字节上限（>0 且文件超限 → truncated=true）。
   * @returns 解析记录（可能含 JSON 与 legacy 混合行），空/不存在/损坏文件返回空。
   */
  private readLogFromFile(role: LogRecord['role'], path: string, tail: number, maxBytes: number): LogReadResult {
    if (!existsSync(path)) return { records: [], total: 0, truncated: false }
    try {
      const st = statSync(path)
      const totalSize = st.size
      const truncated = maxBytes > 0 && totalSize > maxBytes
      // v1 简化：maxBytes 512KB 全文 readFileSync（不卡）；按字节窗口读取留 v2。
      const full = readFileSync(path, 'utf8')
      // 每条非空行 = 一条记录（JSON 或 legacy），total = 非空行数（与 shell 一致）。
      // 去重：Logger.record（JSONL）与 Logger.append（纯文本镜像）双写同一文件——JSONL
      // 事件行后紧跟的同 ts/同 msg 纯文本镜像不该在查看器里再显示一遍（同一事件只留结构化那条）。
      const lines = full.split('\n').filter((l) => l.length > 0)
      const records: LogRecord[] = []
      let prevJson: LogRecord | null = null
      for (const line of lines) {
        const rec = this.parseLogLine(role, line)
        const isMirror = prevJson !== null && rec.level === null && rec.ts !== ''
          && rec.ts === prevJson.ts && rec.msg === prevJson.msg
        if (isMirror) {
          prevJson = null // 该行是前一 JSON 事件的纯文本镜像，跳过
          continue
        }
        records.push(rec)
        prevJson = rec.level !== null ? rec : null
      }
      const sliced = tail > 0 ? records.slice(-tail) : records
      return { records: sliced, total: lines.length, truncated }
    } catch {
      return { records: [], total: 0, truncated: false }
    }
  }

  /**
   * 单行解析为 LogRecord。优先 JSON.parse：对象且含字符串 ts + msg → 采用，
   * 缺失字段补全（role 用文件归属 role，level 非法/缺省 → null，scope 缺省 → role，
   * instanceId 缺省 → undefined）。否则按老 `[ISO] msg` 自由文本宽松解析：
   * 行首 ISO-like `[...] ` 前缀作为 ts（缺省空串），余下为 msg，level:null，scope=role。
   */
  private parseLogLine(role: LogRecord['role'], line: string): LogRecord {
    let parsed: unknown
    try { parsed = JSON.parse(line) } catch { parsed = null }
    if (parsed !== null && typeof parsed === 'object') {
      const raw = parsed as Record<string, unknown>
      if (typeof raw.ts === 'string' && typeof raw.msg === 'string') {
        const level = raw.level === 'debug' || raw.level === 'info' || raw.level === 'warn' || raw.level === 'error'
          ? raw.level
          : null
        const recordRole = raw.role === 'console' || raw.role === 'daemon' || raw.role === 'instance'
          ? raw.role
          : role
        const scope = typeof raw.scope === 'string' ? raw.scope : role
        const instanceId = typeof raw.instanceId === 'string' ? raw.instanceId : undefined
        const category = typeof raw.category === 'string' ? raw.category : undefined
        return {
          ts: raw.ts,
          role: recordRole,
          level,
          scope,
          ...(instanceId !== undefined ? { instanceId } : {}),
          ...(category !== undefined ? { category } : {}),
          msg: raw.msg,
        }
      }
    }
    // legacy `[ISO] msg`：宽松匹配行首 ISO-like 前缀，其余为正文。
    const iso = line.match(/^\[(\d{4}-\d{2}-\d{2}T[^\]]*)\]\s?(.*)$/s)
    return {
      ts: iso ? iso[1] : '',
      role,
      level: null,
      scope: role,
      msg: iso ? iso[2] : line,
    }
  }

  // --- inbox（系统事件消息，实例级，按 owner 隔离） ---

  /** 发布系统事件消息到指定 owner 的 inbox。 */
  postMessage(owner: string, sender: string, type: string, title: string, body: string): void {
    const message: InboxMessage = { id: randomUUID(), owner, sender, type, title, body, ts: Date.now(), read: false }
    let list = this.inboxes.get(owner)
    if (!list) {
      list = []
      this.inboxes.set(owner, list)
    }
    list.unshift(message)
  }

  /** 读取某 owner 的 inbox（最新在前）。 */
  listInbox(owner: string): InboxMessage[] {
    return [...(this.inboxes.get(owner) ?? [])]
  }

  /** 标记消息已读；返回是否更新成功。 */
  markRead(owner: string, messageId: string): boolean {
    const list = this.inboxes.get(owner)
    if (!list) return false
    const message = list.find((m) => m.id === messageId)
    if (!message) return false
    message.read = true
    return true
  }

  /** 未读数。 */
  unreadCount(owner: string): number {
    return (this.inboxes.get(owner) ?? []).filter((m) => !m.read).length
  }

  /** 由 channel task 平面系统事件生成 inbox 消息。 */
  private postSystemMessage(type: string, payload: Record<string, unknown>): void {
    const owner = typeof payload.owner === 'string' ? payload.owner : 'anonymous'
    const sender = typeof payload.sender === 'string' ? payload.sender : 'console'
    const title = typeof payload.title === 'string' ? payload.title : type
    const body = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload)
    this.postMessage(owner, sender, type, title, body)
  }
}

/** 是否回环地址（hub 模式下跨机地址不由本进程探测）。 */
function isLoopbackAddr(addr: string): boolean {
  try {
    const host = new URL(addr).hostname
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

/**
 * 角色数据根：统一按 DSH_HOME（进程内唯一数据根）解析——console 角色 =
 * `${DSH_HOME}`（~/.dsh-web2 等），daemon 角色 = `${DSH_HOME}`（~/.dsh-daemon）。
 * 缺省（直调/测试进程无 DSH_HOME env）fallback 到惯例目录：console → `~/.dsh`、
 * daemon → `~/.dsh-daemon`（兼容旧硬编码路径的测试/开发直调）。
 * 日志文件统一落在各角色自己的数据根下（实例 stdout 由 daemon 收集到
 * `${DSH_HOME}/logs/<id>.log`）——每 profile 一目录，天然隔离。
 */
function roleDataRoot(role: 'console' | 'daemon'): string {
  const envHome = process.env.DSH_HOME && process.env.DSH_HOME !== '' ? process.env.DSH_HOME : ''
  if (envHome !== '') return envHome
  return role === 'daemon' ? join(homedir(), '.dsh-daemon') : join(homedir(), '.dsh')
}

/**
 * 从固定中文消息推导日志级别：命中错误字面标记 → 'error'，否则 'info'。
 * 本库消息为固定中文串（无运行时自由度），故用字面标记表而非启发式/NLP。
 * warn/debug 仅在调用方语义确需时显式传入（log 的 extra.level）。
 */
function deriveLogLevel(msg: string): LogLevel {
  return /失败|拒绝|不可达|回滚失败|超时|异常|ENOENT|error/i.test(msg) ? 'error' : 'info'
}

/**
 * 进程内日志落盘：console/daemon 角色的关键事件行追加到本地 .log 文件。
 * 路径：daemon 角色 → `~/.dsh-daemon/daemon.log`；console 角色 →
 * `${DSH_HOME}/console.log`（fallback `~/.dsh/console.log`）。instance 角色
 * 与 agent 角色不落盘（无管理面，stdin/out 已被守护 spawn 收集到 `~/.dsh-daemon/logs/<id>.log`）。
 */
/** 单文件日志上限（超出即滚动到 `<file>.1`；可配）。 */
export function logMaxBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.DSH_LOG_MAX_BYTES
  const n = raw === undefined || raw === '' ? 100 * 1024 * 1024 : Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 100 * 1024 * 1024
}

export const Logger = {
  resolvePath(role: ConsoleRole): string | null {
    if (role !== 'console' && role !== 'daemon') return null
    // daemon/console 统一按各自 DSH_HOME（roleDataRoot 缺省 fallback 惯例目录）。
    const isDaemon = role === 'daemon'
    return join(roleDataRoot(isDaemon ? 'daemon' : 'console'), isDaemon ? 'daemon.log' : 'console.log')
  },
  /**
   * 需要时滚动：文件超过上限（默认 100MB）就把它挪成 `<file>.1`（覆盖旧 .1），
   * 新记录写入空文件。不做滚动的话实例长时间运行会把盘写满。
   */
  rotateIfNeeded(path: string): boolean {
    try {
      if (!existsSync(path)) return false
      if (statSync(path).size <= logMaxBytes()) return false
      const prev = `${path}.1`
      if (existsSync(prev)) rmSync(prev, { force: true })
      renameSync(path, prev)
      return true
    } catch {
      return false // 滚动失败不能挂主流程
    }
  },
  append(role: ConsoleRole, line: string): void {
    const path = Logger.resolvePath(role)
    if (path === null) return
    try {
      mkdirSync(join(path, '..'), { recursive: true })
      Logger.rotateIfNeeded(path)
      const ts = new Date().toISOString()
      appendFileSync(path, `[${ts}] ${line}\n`, 'utf8')
    } catch {
      // 不能让日志挂掉主流程。
    }
  },
  /** 写一条结构化 JSONL 记录（ts/role/level/scope/msg/category?）。与 append 共用路径。 */
  record(role: ConsoleRole, entry: { level: LogLevel; scope: string; msg: string; instanceId?: string; category?: string }): void {
    const path = Logger.resolvePath(role)
    if (path === null) return
    try {
      mkdirSync(join(path, '..'), { recursive: true })
      Logger.rotateIfNeeded(path)
      const ts = new Date().toISOString()
      const record = JSON.stringify({
        ts,
        role,
        level: entry.level,
        scope: entry.scope,
        ...(entry.instanceId !== undefined ? { instanceId: entry.instanceId } : {}),
        ...(entry.category !== undefined ? { category: entry.category } : {}),
        msg: entry.msg,
      })
      appendFileSync(path, `${record}\n`, 'utf8')
    } catch {
      // 不能让日志挂掉主流程。
    }
  },
}

/**
 * 合并包入口（原 dsh-channel + dsh-console）：先挂通信面（`ctx.channel`），
 * 再按角色挂管理面。`role: 'agent'` 是被引导出来的执行面主机——只要通信面
 * （注册/心跳/事件总线/指令接收），不启管理面（档案/生命周期/HTTP）。
 * @param ctx - 根上下文。
 * @param config - 合并后的插件配置（管理面 + `channel` 通信面）。
 */
export function apply(ctx: Context, config: Config): void {
  ctx.plugin(ChannelService, (config.channel ?? {}) as ChannelConfig)
  if (config.role !== 'agent') ctx.plugin(ConsoleService, config)
}

// 通信面（原 dsh-channel）对外的公共 API：显式名单，不用 `export *`——channel 也导出
// Config，星导出会被本文件的合并 Config 静默遮蔽（既有消费方只用到下列符号）。
export {
  ChannelService,
  EVENT_TTL_MS,
  MAX_WORKER_INSTANCES,
  hostAgentId,
  instanceIdFromEnv,
  isHostAgent,
} from './channel/index.js'
export type { ChannelEvent, ControlOutcome, InstanceIdentity, WorkerInstanceReport, WorkerReport } from './channel/index.js'
