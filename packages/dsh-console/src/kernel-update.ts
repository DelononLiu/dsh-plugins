/**
 * 内核新版本检测（**只读**）：本机 runtime 池最高版本 vs 官方 npm 发布版本。
 *
 * 与升级引擎的分工：这里只**报告**（发现新版本），升级仍由人经
 * `upgradeInstances` 显式发起——检测绝不写实例状态、不改 profile、不预填升级目标。
 *
 * 四条不变量（都是踩过的那类坑）：
 * - **检测失败 ≠ 没有新版本**：网络/解析错误只回 `error` 字段，`latest` 保持 null，
 *   调用方不得把 null 当"已是最新"。
 * - **不拿 dist-tag 冒充可升级**：`updateAvailable` 要 `local` 与 `latest` 都有值才可能为
 *   true；池为空时说不出"本机落后多少"。
 * - **按版本序取最高，不按 tag 名取**：官方 `latest` 只在新正式版发布时推进，rc/alpha
 *   通道更新更勤。实测 2026-10：`latest=0.2.1-rc.2` 落后于 `next=0.2.1-rc.3`（10-23 发布）。
 *   旧实现 `distTags.latest ?? distTags.next` 会把 rc.2 报成"官方最新"而漏报 rc.3。
 *   现在对 **dist-tags 与已发布版本清单的并集**取 semver 最大者，并记下命中它的 tag
 *   （与 `scripts/check-kernel-version.mjs` 的"全部已发布版本取最高"同一版本轴）。
 * - **不每次刷新都打网络**：结果落盘缓存（成功 6h / 失败 5min），`refresh` 才强制重查；
 *   缓存带 schema 版本，旧格式（按 tag 名取 latest 的结论）一律作废。
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { listRuntimes, poolRoot } from './runtimes.js'
import type { KernelUpdateInfo } from './types.js'

/** 内核包名（与 scripts/check-kernel-version.mjs 同一版本轴）。 */
export const KERNEL_PACKAGE = '@deepseek-ai/dsh'

const DEFAULT_REGISTRY = 'https://registry.npmjs.org'
const TIMEOUT_MS = 8000
/** 成功结果缓存 TTL（6h：官方 rc 以天为节奏，秒级新鲜度没有价值）。 */
const OK_TTL_MS = 6 * 60 * 60 * 1000
/** 失败结果缓存 TTL（5min：够挡住连点，又不让一次抖动挡住半天）。 */
const FAIL_TTL_MS = 5 * 60 * 1000
const CACHE_FILE = '.kernel-update-check.json'
/**
 * 缓存 schema 版本。2 = 按版本序取最高（并集）。
 * 旧版（无 schema）缓存里可能写着按 tag 名取错的 `latest`，必须作废而不是继续命中。
 */
const CACHE_SCHEMA = 2

/** 缓存文件路径（runtime 池旁；池不可用时退化为不缓存）。 */
function cacheFile(env: NodeJS.ProcessEnv): string {
  return join(poolRoot(env), CACHE_FILE)
}

/** 解析 semver（三段 + 可选预发布）；不合法 → null。 */
function parseVersion(v: string): { nums: number[]; pre: string[] } | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(v.trim())
  if (m === null) return null
  return { nums: [+m[1], +m[2], +m[3]], pre: m[4] === undefined ? [] : m[4].split('.') }
}

/**
 * 版本序比较（预发布 < 正式；预发布逐段比较，数字段按数值、数字段 < 字母段）。
 * 只服务于"哪个更新"这一个判断，不引入 semver 依赖。
 * @returns a<b → -1，a=b → 0，a>b → 1；无法解析时按字符串比较兜底。
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (pa === null || pb === null) return a === b ? 0 : (a < b ? -1 : 1)
  for (let i = 0; i < 3; i += 1) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] < pb.nums[i] ? -1 : 1
  }
  if (pa.pre.length === 0 || pb.pre.length === 0) {
    if (pa.pre.length === pb.pre.length) return 0
    return pa.pre.length === 0 ? 1 : -1
  }
  const n = Math.min(pa.pre.length, pb.pre.length)
  for (let i = 0; i < n; i += 1) {
    const x = pa.pre[i]
    const y = pb.pre[i]
    const xn = /^\d+$/.test(x)
    const yn = /^\d+$/.test(y)
    if (xn && yn) {
      if (+x !== +y) return +x < +y ? -1 : 1
      continue
    }
    if (xn !== yn) return xn ? -1 : 1
    if (x !== y) return x < y ? -1 : 1
  }
  if (pa.pre.length === pb.pre.length) return 0
  return pa.pre.length < pb.pre.length ? -1 : 1
}

/**
 * 某个版本命中的 dist-tag（多个 tag 指向同一版本时按稳定通道优先：
 * `latest` → `next` → 其余按名字排序），便于 UI 说明"最新版来自哪个通道"。
 */
function tagFor(version: string, distTags: Record<string, string>): string | null {
  const hits = Object.entries(distTags).filter(([, v]) => v === version).map(([name]) => name)
  if (hits.length === 0) return null
  for (const preferred of ['latest', 'next']) {
    if (hits.includes(preferred)) return preferred
  }
  return hits.slice().sort()[0] ?? null
}

/**
 * 官方最新**发布版本**：dist-tags 值与已发布版本清单的并集里 semver 最大者。
 *
 * 并集而不是只看 dist-tags：新版本刚发布、tag 尚未推进时，清单里已有它；
 * 并集而不是只看清单：清单可能被维护者标记 deprecated，tag 是更明确的"当前指针"。
 * 两者取并集后按版本序比较，才同时覆盖这两种情况。非 semver 值（如 `latest: "beta"`）跳过。
 * @returns `{ version, tag }`；没有任何可解析版本时 `{ version: null, tag: null }`。
 */
export function newestPublished(
  versions: string[],
  distTags: Record<string, string>,
): { version: string | null; tag: string | null } {
  const candidates = new Set<string>()
  for (const v of versions) if (parseVersion(v) !== null) candidates.add(v)
  for (const v of Object.values(distTags)) if (typeof v === 'string' && parseVersion(v) !== null) candidates.add(v)
  let best: string | null = null
  for (const v of candidates) {
    if (best === null || compareVersions(v, best) > 0) best = v
  }
  if (best === null) return { version: null, tag: null }
  return { version: best, tag: tagFor(best, distTags) }
}

/** 本机 runtime 池版本（降序）；池不存在/为空 → `[]`。 */
export function localVersions(env: NodeJS.ProcessEnv = process.env): string[] {
  try {
    return listRuntimes(env).slice().sort((a, b) => compareVersions(b, a))
  } catch {
    return [] // 池目录不可读 = 本机版本未知，不是"没有版本"
  }
}

/** 读缓存（TTL 内 + schema 匹配才有效；超期/损坏/旧格式 → null）。 */
export function readCache(env: NodeJS.ProcessEnv = process.env, now = Date.now()): KernelUpdateInfo | null {
  const file = cacheFile(env)
  if (!existsSync(file)) return null
  try {
    const cached = JSON.parse(readFileSync(file, 'utf8')) as Partial<KernelUpdateInfo> & { schema?: unknown }
    if (cached.schema !== CACHE_SCHEMA) return null // 旧结论（按 tag 名取 latest）不可复用
    if (typeof cached.checkedAt !== 'string' || !Array.isArray(cached.pooled) || typeof cached.distTags !== 'object' || cached.distTags === null) return null
    const age = now - Date.parse(cached.checkedAt)
    if (!Number.isFinite(age) || age < 0) return null
    if (age > (cached.error === undefined ? OK_TTL_MS : FAIL_TTL_MS)) return null
    const { schema: _schema, ...info } = cached
    return info as KernelUpdateInfo
  } catch {
    return null
  }
}

/** 写缓存（尽力而为；**池目录不存在时不创建**——检测是只读动作，不该凭空造出 runtime 池）。 */
function writeCache(env: NodeJS.ProcessEnv, info: KernelUpdateInfo): void {
  try {
    if (!existsSync(poolRoot(env))) return
    writeFileSync(cacheFile(env), `${JSON.stringify({ schema: CACHE_SCHEMA, ...info }, null, 2)}\n`)
  } catch {
    /* 缓存失败不改变结论 */
  }
}

/**
 * 拉官方 registry 元数据（dist-tags + 已发布版本清单）。
 *
 * 两个字段都是判定输入：tag 可能落后（rc 走 `next`），清单可能领先于 tag 推进。
 * 响应里两者都没有 → 视为残缺响应报错，不静默当成"没有新版本"。
 */
async function fetchMetadata(opts: {
  registry?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): Promise<{ tags: Record<string, string>; versions: string[] }> {
  const registry = String(opts.registry ?? process.env.DSH_NPM_REGISTRY ?? DEFAULT_REGISTRY).replace(/\/+$/, '')
  const doFetch = opts.fetchImpl ?? fetch
  const res = await doFetch(`${registry}/${KERNEL_PACKAGE}`, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`registry HTTP ${res.status}`)
  const body = (await res.json()) as {
    'dist-tags'?: Record<string, string>
    versions?: Record<string, unknown>
  }
  const tags = body['dist-tags'] ?? {}
  const versions = Object.keys(body.versions ?? {})
  if (Object.keys(tags).length === 0 && versions.length === 0) {
    throw new Error('registry 响应无 dist-tags 且无 versions')
  }
  return { tags, versions }
}

/**
 * 检测内核新版本（只读；结果带缓存）。
 * @param opts - `refresh` 绕过缓存强制重查；`env`/`fetchImpl`/`now`/`registry` 为测试缝。
 * @returns 本机池版本 + 官方最新发布版本（含命中 tag） + 是否有更新；检测失败时带 `error`。
 */
export async function detectKernelUpdate(opts: {
  refresh?: boolean
  env?: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
  now?: number
  registry?: string
} = {}): Promise<KernelUpdateInfo> {
  const env = opts.env ?? process.env
  const now = opts.now ?? Date.now()
  const pooled = localVersions(env)
  const local = pooled[0] ?? null

  if (opts.refresh !== true) {
    const cached = readCache(env, now)
    // 缓存也要与本机池现状对齐：池在 TTL 内新增了版本，缓存里的"本机版本"就过期了。
    if (cached !== null && (cached.pooled ?? []).join(',') === pooled.join(',')) return { ...cached, pooled, local, cached: true }
  }

  const base: KernelUpdateInfo = {
    local,
    pooled,
    distTags: {},
    latest: null,
    latestTag: null,
    updateAvailable: false,
    checkedAt: new Date(now).toISOString(),
    cached: false,
  }
  try {
    const { tags, versions } = await fetchMetadata({ registry: opts.registry, fetchImpl: opts.fetchImpl })
    const newest = newestPublished(versions, tags)
    const info: KernelUpdateInfo = {
      ...base,
      distTags: tags,
      latest: newest.version,
      latestTag: newest.tag,
      updateAvailable: local !== null && newest.version !== null && compareVersions(newest.version, local) > 0,
    }
    writeCache(env, info)
    return info
  } catch (e) {
    const info: KernelUpdateInfo = { ...base, error: e instanceof Error ? e.message : String(e) }
    writeCache(env, info)
    return info
  }
}
