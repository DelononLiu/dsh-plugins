# dsh-ai-desk · 当前范围

## 已做

- 左侧栏 `sidebar.panellist` 顶层入口：工作台（`id: ai-desk`，`order: -100`，使用官方 slot 机制）。
- `main` 插槽的主区页面壳（`key: ai-desk`），显示工作台标题与占位说明。
- 中英文文案注册（`locale/zh.json` / `locale/en.json` 为插件管理卡片元数据，页面文案在 client.js）。
- 作为 bundle 的 host 行（`cordis.patch.yml`），可在插件管理里开关。

## 没做

- 不是默认首页：启动/新会话仍走官方原流程。
- 工作台没有真实内容：没有任务、运行态、项目、工作区数据，也不读写任何文件。
- 没有注册任何额外槽位或自定义 API。

## 涉及的官方 slot

| slot | 注册 | 说明 |
| --- | --- | --- |
| `sidebar.panellist` | `id: ai-desk`、`order: -100`、`label` 取自 `panel.title` | 左侧栏顶层入口；负 order 让它出现在官方内置项前 |
| `main` | `key: ai-desk` | 与入口同 id 的主区页面 |
