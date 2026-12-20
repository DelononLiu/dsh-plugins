# Agent Note: 去掉任务菜单的「新建会话并绑定…」

Status: implemented

## Problem

新建任务/新建后点击任务行本身就会进入官方新会话输入页并绑定/等待首条消息；未绑定/blank 草稿态的菜单又放「新建会话并绑定…」，和点击任务行完全重复。用户指出菜单项多余。

## Decision

- 从 `renderRowMenu` 的未绑定分支移除 `key:'new-session'` 的「新建会话并绑定…」项，并移除不再使用的 `IconNewChatOutlineRegular` import。
- 未绑定（含 `blank:true` 草稿会话）的任务菜单现在只显示「绑定已有会话」；已绑定分支仍只显示「解除会话关联」。
- `createNewSession` 保留：仍用于点击未绑定任务行、新建任务/子任务后的自动新会话流程，以及置顶区任务行 `dsh-ai-desk:open-task` 经 `openTaskSession` 的标准任务行为。
- README / DETAIL / client-source 菜单测试同步：不再断言 unbound 有 new-session 项，改为断言没有，并保留「只显示绑定已有会话」。

## Alternatives

- 保留菜单项但只在 blank/unbound 时显示：仍和点击任务行重复；否决。
- 改成「更换会话」单步：和之前定下的“有会话先解除、再绑定”两步流程冲突；先不动。

## Consequences

- 想给未绑定任务建会话时，直接点击任务行；要给已绑定任务换绑，仍先解除、再点任务行或选择已有会话。
- 菜单更短；无 API/state 改动，只改 client 菜单与文档；刷新页面即可。
