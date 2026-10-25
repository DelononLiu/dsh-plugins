# Agent Note: 升级必须真的落到目标内核（不许把「端口在听」当成功）

Status: implemented

## Problem

用户实见：控制台里对 web2 点「升级」→ 控制台报**升级成功**，打开 web2 网页，版本还是旧的
（`0.1.7-rc.2`，目标是刚导入池的 `0.2.1-rc.3`）。

现场（2026-10-26 01:01）：

```
console.log  upgrade-batch web2 → 成功（version=0.2.1-rc.3；0 项失败）
daemon.log   web2 发行包对齐自 /home/long2015/Code/dsh-plugins/profiles/dev
daemon.log   web2 启动 CLI = …/dsh-017-cli/…（档案版本 未登记）
daemon.log   web2 升级后健康：http://127.0.0.1:3082 监听中
             → web2 升级结果: ok=true version=0.2.1-rc.3
实测          curl 3082/api/channel/identity → {"id":"web2","version":"0.1.7-rc.2"}
```

三个缺陷叠在一起：

1. **切引用被"老实例"挡住**：`daemonUpgrade` 的 `useSwitch` 要求
   `switchFrom !== null`（实例此前已引用池）。web2 是 `legacy` 布局（自带安装），
   永远进不了切引用分支，只能走「重拷发行包源」——那条路径只拷发行包元数据
   （`package.json`/`cordis.yml`/`dsh.lock.json`），**内核一行没动**；目标版本只进了
   `.dsh-release.json` 的版本戳（源模板 `profiles/dev` 自己还写着 kernel `0.1.7-rc.2`）。
   而池里明明有 `0.2.1-rc.3`（切引用本来秒级可逆）。
2. **重启用错了 CLI**：`daemonStart` 按 `spec.version` 选池内 `<version>/.bin/dsh`，
   但档案版本只在切引用分支的**重启之后**才写。老实例档案 version 未登记 → 用守护自身
   CLI（`dsh-017-cli` = rc.2）去拉新包，即便引用切对了也会内核错配。
3. **健康判据只看端口**：`waitUpgradeHealthy` 轮询「端口不在空闲」，探测超时但子进程存活
   还额外"视为健康"。旧进程在答 = 通过。于是假成功被写成权威结果
   （`.dsh-upgrade-result.json` `ok: true`）并广播给管理端。

## Decision

**升级 = 把实例真正切到目标内核，成功判据是实例自报的运行版本，不是端口。**

- 切引用不再要求「此前已引用池」：`useSwitch = switchTo !== null && switchFrom !== switchTo`。
  老实例首次升级 = **从自带安装切到池引用**，快照作为回滚点（没有旧引用可切回）。
  失败回滚：切过回滚点就切回旧引用，首次建立引用则还原快照。
- 「对齐发行包源」降级为**只在目标不在池时**的兜底路径；它不动内核，所以那一路的
  `version` 是**发行包版本**（记录值），不做内核比对，健康也不按内核版本判。
- **档案先落、重启在后**：切引用成功后立刻 `spec.version = 目标` + 落注册表，
  滚动重启按档案版本选池内 CLI。
- **两段落地校验**：
  1. 应用后、重启前：`kernelVersionAt(profile)`（按 Node 向上查找解析实例会加载的
     `@deepseek-ai/dsh`）必须等于目标——防"软链没指向目标却记成功"；
  2. 重启后：轮询实例自己的 `/api/channel/identity`，**自报版本必须等于目标**才算健康；
     版本是运行时属性，进程旧了磁盘再对也没用。只有不校验版本的路径（发行包重拷 /
     回滚重启）才保留"子进程存活即健康"的兜底。
- 判据可注入：`ConsoleService.identityProbeImpl`（测试桩）+ 真机默认走
  `GET http://127.0.0.1:<port>/api/channel/identity`。

## Alternatives

- **只把假成功改成显式失败**（老实例升级直接报「不支持」）：诚实但没解决用户要做的事
  ——池里已有目标内核，切引用是既定的 R7 语义，缺的只是"老实例也能切"。
- **要求守护配置一个"按版本的完整发行包源"再重拷**：那是另一套发布流程（本轮明确
  不在范围内：插件升级不随内核升级），且重拷会换掉创建时快照的插件组合，违反
  [console 实例模型](../architecture/2026-09-13-console-instance-model.md) 第 7 条。
- **健康只加版本校验、不改切引用**：那样用户点升级只会得到"失败已回滚"，
  正确但无用——池里有版本却升不上去，属于把缺陷换个呈现方式。

## Consequences

- 老实例（`layout: legacy`）无需迁移即可升到池内任意内核版本；回滚点 = 整 profile 快照
  （首次切引用）或旧引用（已引用池），保留 3 份。
- 升级耗时上限变严：给了目标版本时，40s 内实例没自报目标版本即判失败并回滚——
  慢启动实例需要调 `UPGRADE_PROBE_LIMIT`，不能再靠"进程还活着"糊过去。
- 健康探测依赖实例挂载通信面（`/api/channel/identity` 由 dsh-console 通信面注册）；
  没挂通信面的实例升级会以"自报版本不是目标：未应答"失败——这是有意的：无法确认
  运行版本就不许报成功。
- 发行包重拷路径依旧只保证"发行包元数据已对齐"，它**不改内核**；要换内核请把版本
  导入 runtime 池再升级。控制台「版本」下拉框给的就是池内版本，所以 UI 路径恒走切引用。
- 回归测试：`packages/dsh-console/tests/index.spec.ts` 的
  「老实例首次升级…切到池内内核」「重启后自报版本与目标不符 → 判失败回滚」两条；
  另把整个测试套件的 runtime 池指向临时目录（原先会读到真实 `~/.dsh-runtimes`，
  结论随机器漂移）。

## 追加：peer 兼容（同日，解除"升到 0.2.1-rc.3 会折返"的阻断）

折返的成因不在升级器，而在**自研插件 peer 写死单版本**：`dsh-app-boot` 的
`unmetRequirements` 用 `semver.satisfies(kernel, range, { includePrerelease: true })`
判定，`^0.1.7-rc.2` 等价于 `<0.2.0`，不覆盖 `0.2.1-rc.3` → 插件整行被禁 → 通信面
（`/api/channel/identity`）随 `dsh-console` 一起消失 → 健康探测只能拿到"未应答"。

处理：5 个包的官方 peer 统一改为并集 `^0.1.7-rc.2 || ^0.2.1-rc.3`（中间未验证的
`0.2.0-rc.2` 故意不放进来）。隔离验证（web2 profile 副本 + 池内 `0.2.1-rc.3` + 池内
`.bin/dsh`，端口 3091，不碰 web2/3080）：

```
/api/channel/identity → {"id":null,"version":"0.2.1-rc.3"}   （启动 4s 后自报）
GET /?token=…        → 200；manifest 74 entries / 3 batches
客户端条目           → dsh-console ✓ dsh-user ✓ dsh-focus-session ✓ dsh-show-me ✓
启动日志             → 0 条 "disabling profile plugin row"（改前 5 条）
bundle 格式          → 与官方同为 window.__ModuleLoader__.load({ id, factory })
                       路径为 rc.3 的 plugins/??<id>/client.js&rev=… 且可取到
```

## 追加：管理端自身（web / 3080）怎么切到 rc.3（同日实测）

`upgradeInstances` 按设计**排除管理端自身与守护本体**（自我升级会把自己重启掉），
所以 3080 只能手动切引用——步骤与守护对实例做的事情一致（2026-10-26 01:49 已切到 0.2.1-rc.3）：

1. 备份：`cp -a ~/.dsh/profiles/web ~/.dsh/profiles/web.bak-before-rc3`
2. 依赖适配：`browser-skill` ≥ `0.3.3`（0.3.1 的官方 peer 是 `^0.1.5-rc.3`，rc.3 下会被闸门禁）：
   `cd ~/.dsh/profiles/web && pnpm add @wxg-prc-cpg/browser-skill-dsh-plugin@0.3.3`
3. 切内核引用：`linkRuntimeInto('~/.dsh/profiles/web', '0.2.1-rc.3')`——写 profile 内
   `node_modules/@deepseek-ai/*` 软链，覆盖父目录 `~/.dsh/profiles/node_modules` 的 rc.2
4. 档案版本：注册表 `web.version = '0.2.1-rc.3'`（`scripts/dsh-profile.sh` 与守护都按它选池内 CLI）
5. 换 CLI 重启：`DSH_HOME=~/.dsh <池>/0.2.1-rc.3/node_modules/.bin/dsh --profile web --no-open`
   （或 `scripts/dsh-profile.sh restart web`——脚本已按档案版本选池内 CLI）

验证：`/api/channel/identity` → `{"id":"web","version":"0.2.1-rc.3"}`（3s 起来）；
`/api/console/instances` 200，`web`/`web2` 均 `0.2.1-rc.3` online、`host-master` online；
manifest 75 entries / 3 batches，`dsh-console`/`dsh-focus-session`/`dsh-show-me`/`browser-skill` 客户端条目全在。

回滚：`rm -rf ~/.dsh/profiles/web && cp -a ~/.dsh/profiles/web.bak-before-rc3 ~/.dsh/profiles/web`，
注册表 `web.version = null`，再用 `~/dsh-017-cli` 的 dsh 重启。

仍未切：**daemon（headless，pid 见 `scripts/dsh-profile.sh status`）仍跑 rc.2 CLI**——它只做编排，
拉起实例时按档案版本选池内 CLI，功能上无碍；要统一版本走同法（daemon 无 web 面，重启不影响 GUI）。
