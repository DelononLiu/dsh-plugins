# Agent Note: dsh-console 内核检测按版本序取最高（不再被 `latest` tag 名骗）

Status: implemented

## Problem

控制台「版本 → 检测更新」报「官方最新 0.2.1-rc.2」，但 npm 上已有更新的 `0.2.1-rc.3`
（2026-10-23 发布，`next` tag）。用户看到的不是最新版本。

实测证据（2026-10-25）：

```
dist-tags:  alpha=0.2.1-alpha.5   next=0.2.1-rc.3   latest=0.2.1-rc.2
published:  0.2.1-rc.1 = 10-17T03:17   0.2.1-rc.2 = 10-17T08:36   0.2.1-rc.3 = 10-23T07:54
本机池:     0.2.0-rc.2 / 0.1.2-rc.1
```

根因：`src/kernel-update.ts` 取 `distTags.latest ?? distTags.next`——**按 tag 名优先级取，
而不是按版本序取**。官方 `latest` 只在新正式版发布时推进，rc/alpha 通道走 `next`/`alpha`，
于是 `latest` 存在时永远不会看 `next`。

同一仓库的 `scripts/check-kernel-version.mjs` 是按**全部已发布版本**取最高的，两边不一致；
控制台侧是唯一漏报的那一侧。

附带缺陷：缓存文件无 schema 版本，修好后旧缓存（写着错误的 `latest`）在 6h TTL 内仍会被复用。

## Decision

- **按版本序取最高**：新增 `newestPublished(versions, distTags)`，对 **dist-tags 值 ∪ 已发布
  版本清单**取 semver 最大者；非 semver 值跳过。并集同时覆盖两种真实形态——tag 落后于发布
  （rc 走 next）、版本已发布但 tag 尚未推进。与 `check-kernel-version.mjs` 同一条版本轴。
- **记录命中 tag**：`KernelUpdateInfo.latestTag`（多 tag 指向同一版本时优先 `latest`，其次
  `next`，其余按名排序）。UI 不常驻展示检测行：「版本」页「导入版本」右侧的「检测新版本」
  按钮命中后把版本号填进导入输入框，tag 写进 toast，让"为什么不是 latest"可见。
- **缓存 schema = 2**：`readCache` 只接受 `schema === 2`，旧格式结论直接作废（不再等 6h TTL）。
- **响应残缺判据放宽**：dist-tags 与 versions **两者都空**才报错（原来只看 dist-tags，会误判
  "只有 versions 的合法响应"为残缺）。

## Alternatives

- **只把 `latest ?? next` 换成 `max(dist-tags)`**：能修本次 rc 落后，但修不了"已发布、tag 未推进"；
  并集成本为零（packument 本来就要取），没有理由只取一半。
- **只取 versions 清单最高**：会把维护者已标 deprecated、tag 明确不回退的版本也算进来；并集保留了
  tag 作为"当前指针"的信息。
- **加 channel 概念（stable/next/alpha 分通道比较）**：控制台目前没有通道配置，先把"是否有更新"
  说准；通道过滤是后续独立决策（需要先定实例通道归属）。

## Consequences

- 真实 registry 验证：`latest` 从 `0.2.1-rc.2` → `0.2.1-rc.3`，`latestTag: next`，
  `updateAvailable: true`；池旁缓存重写为 `schema: 2`。
- `tests/kernel-update.spec.ts` 27 项通过（含回归：latest 落后 next、仅 versions、tag 优先级、
  旧缓存作废、失败语义不变）；`dsh-console` 全量 264 项通过，`tsc --noEmit` 干净。
- **UI 收口（同日）**：删掉「版本」页的池路径工具栏、「内核新版本」常驻行与「检测更新」按钮；
  检测改为「导入版本」右侧的「检测新版本」按钮——只把版本号填进输入框（池为空时也填），
  检测失败/已是最新走 toast，不再常驻展示。自动检测（进页签即查）同步移除。
- 已装实例需要重建/重启才会加载新 `lib/client.js`；新按钮本就绕过 TTL 缓存。
- 未做：按实例通道过滤、`check-kernel-version.mjs` 与检测逻辑的代码级共用（目前是两条实现、
  同一版本序语义，靠本次对齐与各自测试兜住）。
