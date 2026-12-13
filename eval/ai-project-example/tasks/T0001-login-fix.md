---
id: T0001-login-fix
number: 1
type: bug
title: 登录失败无提示
stage: draft
turn: human
created_at: 2026-12-14
sop: bugfix@1
specs: [specs/auth.md]
deps: []
verify: ["A1: node --test tests/auth.test.mjs"]
---

## 目标

让错误密码返回结构化失败，而不是抛异常。

## 验收契约

1. 正确账号密码返回 `{ok:true}`。
2. 错误密码返回 `{ok:false, reason}`，不抛出异常。

## 约束

只改 `src/auth.mjs` 与 `tests/auth.test.mjs`；不改 `specs/`、`sops/`。

## 产出物

- `src/auth.mjs` 的最小修复。
- `node --test tests/auth.test.mjs` 通过。

## 执行记录

<!-- Agent：只在本节追加记录；完成后把 frontmatter 的 turn 改回 human，不改上面的契约。 -->
