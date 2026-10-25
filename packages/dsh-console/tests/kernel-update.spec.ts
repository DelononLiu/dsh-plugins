/**
 * 内核新版本检测测试（只读检测 + TTL 缓存 + 失败语义）。
 *
 * 重点不是"能查到最新版本"，而是三条不变量：检测失败 ≠ 已是最新、池变则缓存失效、
 * `refresh` 才强制打网络。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { compareVersions, detectKernelUpdate, localVersions, newestPublished, readCache, KERNEL_PACKAGE } from '../src/kernel-update.js'

let pool: string
let env: NodeJS.ProcessEnv

/** 造池内版本目录（`listRuntimes` 只认带标记的目录）。 */
function putRuntime(version: string): void {
  const dir = join(pool, version)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '.dsh-runtime.json'), JSON.stringify({ version }))
}

/** 假 registry 响应：可同时给 dist-tags 与已发布版本清单（缺省只给前者）。 */
function registryFetch(payload: { tags?: Record<string, string>; versions?: string[] }, count = { n: 0 }): typeof fetch {
  return (async () => {
    count.n += 1
    const body: Record<string, unknown> = {}
    if (payload.tags !== undefined) body['dist-tags'] = payload.tags
    if (payload.versions !== undefined) body.versions = Object.fromEntries(payload.versions.map((v) => [v, { version: v }]))
    return { ok: true, status: 200, json: async () => body }
  }) as unknown as typeof fetch
}

/** 只给 dist-tags 的便捷写法（旧用例沿用）。 */
function tagsFetch(distTags: Record<string, string>, count = { n: 0 }): typeof fetch {
  return registryFetch({ tags: distTags }, count)
}

beforeEach(() => {
  pool = mkdtempSync(join(tmpdir(), 'dsh-kernel-upd-'))
  env = { ...process.env, DSH_RUNTIMES: pool }
})

afterEach(() => {
  rmSync(pool, { recursive: true, force: true })
})

describe('compareVersions', () => {
  it('预发布 < 正式；rc.2 < rc.10；alpha < rc', () => {
    expect(compareVersions('0.1.7-rc.2', '0.1.7-rc.10')).toBe(-1)
    expect(compareVersions('0.1.7-alpha.2', '0.1.7-rc.1')).toBe(-1)
    expect(compareVersions('0.2.0-rc.1', '0.1.7-rc.2')).toBe(1)
    expect(compareVersions('0.1.7', '0.1.7-rc.2')).toBe(1)
    expect(compareVersions('0.1.7-rc.2', '0.1.7-rc.2')).toBe(0)
  })

  it('无法解析的版本不抛异常（回落字符串比较）', () => {
    expect(compareVersions('weird', 'weird')).toBe(0)
  })
})

describe('newestPublished', () => {
  it('按版本序取最高，不按 tag 名取（latest 落后于 next 的真实形态）', () => {
    const r = newestPublished([], { latest: '0.2.1-rc.2', next: '0.2.1-rc.3', alpha: '0.2.1-alpha.5' })
    expect(r.version).toBe('0.2.1-rc.3')
    expect(r.tag).toBe('next')
  })

  it('已发布清单里有、tag 尚未推进的版本也能取到', () => {
    const r = newestPublished(['0.2.1-rc.2', '0.2.1-rc.3'], { latest: '0.2.1-rc.2' })
    expect(r.version).toBe('0.2.1-rc.3')
    expect(r.tag).toBeNull() // 没有 tag 指向它
  })

  it('多个 tag 指向同一最高版本时优先 latest，其次 next', () => {
    expect(newestPublished([], { latest: '0.2.1-rc.3', next: '0.2.1-rc.3' }).tag).toBe('latest')
    expect(newestPublished([], { next: '0.2.1-rc.3', alpha: '0.2.1-rc.3' }).tag).toBe('next')
  })

  it('非 semver 的 tag 值被跳过；没有任何可解析版本 → null', () => {
    expect(newestPublished([], { latest: 'beta' })).toEqual({ version: null, tag: null })
    expect(newestPublished(['not-a-version'], {})).toEqual({ version: null, tag: null })
  })

  it('并集去重：同一版本同时出现在清单与 tag 里不会重复计算', () => {
    const r = newestPublished(['0.2.1-rc.3'], { next: '0.2.1-rc.3' })
    expect(r).toEqual({ version: '0.2.1-rc.3', tag: 'next' })
  })
})

describe('localVersions', () => {
  it('池内版本降序；池为空/不存在 → []', () => {
    expect(localVersions({ ...env, DSH_RUNTIMES: join(pool, 'missing') })).toEqual([])
    putRuntime('0.1.7-rc.2')
    putRuntime('0.1.5-rc.3')
    expect(localVersions(env)).toEqual(['0.1.7-rc.2', '0.1.5-rc.3'])
  })
})

describe('detectKernelUpdate', () => {
  it('本机落后于官方最高版本 → updateAvailable，latest 取并集里 semver 最大者', async () => {
    putRuntime('0.1.7-rc.2')
    const info = await detectKernelUpdate({ env, fetchImpl: tagsFetch({ latest: '0.2.0-rc.2', next: '0.2.0-rc.2', alpha: '0.1.7-alpha.2' }) })
    expect(info.local).toBe('0.1.7-rc.2')
    expect(info.latest).toBe('0.2.0-rc.2')
    expect(info.updateAvailable).toBe(true)
    expect(info.cached).toBe(false)
    expect(info.error).toBeUndefined()
  })

  it('只有 next tag 时也能取到（不再依赖 latest 存在）', async () => {
    putRuntime('0.1.7-rc.2')
    const info = await detectKernelUpdate({ env, fetchImpl: tagsFetch({ next: '0.2.0-rc.2' }) })
    expect(info.latest).toBe('0.2.0-rc.2')
    expect(info.latestTag).toBe('next')
  })

  /** 回归：官方 `latest` 落后于 `next` 时曾把 rc.2 报成最新（漏报 rc.3）。 */
  it('latest 落后于 next → 报 next 的更高版本，不被 tag 名骗（回归 2026-10）', async () => {
    putRuntime('0.2.0-rc.2')
    const info = await detectKernelUpdate({
      env,
      fetchImpl: registryFetch({
        tags: { latest: '0.2.1-rc.2', next: '0.2.1-rc.3', alpha: '0.2.1-alpha.5' },
        versions: ['0.2.0-rc.2', '0.2.1-alpha.5', '0.2.1-rc.1', '0.2.1-rc.2', '0.2.1-rc.3'],
      }),
    })
    expect(info.latest).toBe('0.2.1-rc.3')
    expect(info.latestTag).toBe('next')
    expect(info.updateAvailable).toBe(true)
  })

  it('新版本已发布但还没有 tag 指向 → 仍按清单取到', async () => {
    putRuntime('0.2.0-rc.2')
    const info = await detectKernelUpdate({
      env,
      fetchImpl: registryFetch({ tags: { latest: '0.2.1-rc.2' }, versions: ['0.2.1-rc.2', '0.2.1-rc.3'] }),
    })
    expect(info.latest).toBe('0.2.1-rc.3')
    expect(info.latestTag).toBeNull()
    expect(info.updateAvailable).toBe(true)
  })

  it('本机等于并集最高版本 → updateAvailable=false', async () => {
    putRuntime('0.2.1-rc.3')
    const info = await detectKernelUpdate({ env, fetchImpl: registryFetch({ tags: { latest: '0.2.1-rc.2', next: '0.2.1-rc.3' } }) })
    expect(info.latest).toBe('0.2.1-rc.3')
    expect(info.updateAvailable).toBe(false)
  })

  it('本机已是官方最新 → updateAvailable=false（不谎报有更新）', async () => {
    putRuntime('0.2.0-rc.2')
    const info = await detectKernelUpdate({ env, fetchImpl: tagsFetch({ latest: '0.2.0-rc.2' }) })
    expect(info.updateAvailable).toBe(false)
  })

  it('池为空 → local=null、updateAvailable=false（说不出"落后多少"）', async () => {
    const info = await detectKernelUpdate({ env, fetchImpl: tagsFetch({ latest: '0.2.0-rc.2' }) })
    expect(info.local).toBeNull()
    expect(info.latest).toBe('0.2.0-rc.2')
    expect(info.updateAvailable).toBe(false)
  })

  it('TTL 内二次调用走缓存，不再打网络', async () => {
    putRuntime('0.1.7-rc.2')
    const count = { n: 0 }
    const fetchImpl = tagsFetch({ latest: '0.2.0-rc.2' }, count)
    await detectKernelUpdate({ env, fetchImpl })
    const second = await detectKernelUpdate({ env, fetchImpl })
    expect(count.n).toBe(1)
    expect(second.cached).toBe(true)
    expect(second.updateAvailable).toBe(true)
  })

  it('池在 TTL 内新增版本 → 缓存失效并重查（本机版本不能是陈的）', async () => {
    putRuntime('0.1.7-rc.2')
    const count = { n: 0 }
    const fetchImpl = tagsFetch({ latest: '0.2.0-rc.2' }, count)
    await detectKernelUpdate({ env, fetchImpl })
    putRuntime('0.2.0-rc.2')
    const second = await detectKernelUpdate({ env, fetchImpl })
    expect(count.n).toBe(2)
    expect(second.local).toBe('0.2.0-rc.2')
    expect(second.updateAvailable).toBe(false)
  })

  it('refresh=true 绕过缓存强制重查', async () => {
    putRuntime('0.1.7-rc.2')
    const count = { n: 0 }
    const fetchImpl = tagsFetch({ latest: '0.2.0-rc.2' }, count)
    await detectKernelUpdate({ env, fetchImpl })
    await detectKernelUpdate({ env, fetchImpl, refresh: true })
    expect(count.n).toBe(2)
  })

  it('检测失败 → error 有值、latest=null、updateAvailable=false（**不得**当成已是最新）', async () => {
    putRuntime('0.1.7-rc.2')
    const boom = (async () => { throw new Error('connect ECONNREFUSED') }) as unknown as typeof fetch
    const info = await detectKernelUpdate({ env, fetchImpl: boom })
    expect(info.error).toMatch(/ECONNREFUSED/)
    expect(info.latest).toBeNull()
    expect(info.updateAvailable).toBe(false)
    expect(info.local).toBe('0.1.7-rc.2') // 本机事实仍然给出
  })

  it('失败也进缓存（短 TTL）——TTL 内重试不再打网络，但仍报 error', async () => {
    const count = { n: 0 }
    const boom = (async () => { count.n += 1; throw new Error('boom') }) as unknown as typeof fetch
    await detectKernelUpdate({ env, fetchImpl: boom })
    const second = await detectKernelUpdate({ env, fetchImpl: boom })
    expect(count.n).toBe(1)
    expect(second.error).toMatch(/boom/)
    expect(second.cached).toBe(true)
  })

  it('registry 返回 5xx → 报错而非"没有新版本"', async () => {
    putRuntime('0.1.7-rc.2')
    const bad = (async () => ({ ok: false, status: 502, json: async () => ({}) })) as unknown as typeof fetch
    const info = await detectKernelUpdate({ env, fetchImpl: bad })
    expect(info.error).toMatch(/HTTP 502/)
    expect(info.latest).toBeNull()
  })

  it('registry 可达但没有 dist-tags → 报错（响应残缺不当成结论）', async () => {
    const empty = (async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch
    const info = await detectKernelUpdate({ env, fetchImpl: empty })
    expect(info.error).toMatch(/dist-tags/)
  })

  it('只有 versions、没有 dist-tags → 仍能取到最新（缺 tag 不再当成残缺响应）', async () => {
    putRuntime('0.2.0-rc.2')
    const info = await detectKernelUpdate({ env, fetchImpl: registryFetch({ versions: ['0.2.0-rc.2', '0.2.1-rc.3'] }) })
    expect(info.error).toBeUndefined()
    expect(info.distTags).toEqual({})
    expect(info.latest).toBe('0.2.1-rc.3')
  })

  it('旧格式缓存（无 schema，可能是按 tag 名取错的结论）被作废', async () => {
    putRuntime('0.1.7-rc.2')
    writeFileSync(join(pool, '.kernel-update-check.json'), JSON.stringify({
      local: '0.1.7-rc.2', pooled: ['0.1.7-rc.2'],
      distTags: { latest: '0.2.1-rc.2', next: '0.2.1-rc.3' },
      latest: '0.2.1-rc.2', updateAvailable: true,
      checkedAt: new Date().toISOString(), cached: false,
    }))
    expect(readCache(env)).toBeNull()
  })

  it('缓存文件落在池旁且写入的是本次结果（可审计）', async () => {
    putRuntime('0.1.7-rc.2')
    await detectKernelUpdate({ env, fetchImpl: tagsFetch({ latest: '0.2.0-rc.2' }) })
    const file = join(pool, '.kernel-update-check.json')
    expect(existsSync(file)).toBe(true)
    const cached = JSON.parse(readFileSync(file, 'utf8')) as { schema: number; latest: string; latestTag: string | null; updateAvailable: boolean }
    expect(cached.schema).toBe(2) // 旧结论（按 tag 名取 latest）不可复用
    expect(cached.latest).toBe('0.2.0-rc.2')
    expect(cached.latestTag).toBe('latest')
    expect(cached.updateAvailable).toBe(true)
    expect(readCache(env)?.latest).toBe('0.2.0-rc.2')
  })

  it('检测是只读动作：池目录不存在时不创建池、不落缓存', async () => {
    const absent = join(pool, 'no-pool-here')
    const info = await detectKernelUpdate({ env: { ...env, DSH_RUNTIMES: absent }, fetchImpl: tagsFetch({ latest: '0.2.0-rc.2' }) })
    expect(info.latest).toBe('0.2.0-rc.2') // 结论照给
    expect(existsSync(absent)).toBe(false) // 但不凭空造池
  })

  it('检测的包名是官方内核包（版本轴唯一）', () => {
    expect(KERNEL_PACKAGE).toBe('@deepseek-ai/dsh')
  })
})
