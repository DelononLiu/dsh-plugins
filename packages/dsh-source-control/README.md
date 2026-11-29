# dsh-source-control

VS Code-style Source Control for DeepSeek Harness: working-tree changes on top,
commit history (COMMITS) below (draggable splitter between them), plus staging,
branches, inline diffs, and remote sync — as a right-Sidebar tab opened from a branch button in the composer's
input row, and as a left-sidebar panel. This version has no commit-message box:
commits are made from the terminal or by an agent.

- Host half (`index.js`, `src/`) registers loopback-only routes under
  `/api/dsh-source-control` (`/status`, `/branch`, `/diff`, `/commits`,
  `/commit`, `/op`) and runs the system `git`; for a `dsh-remote-dev`
  mount workspace it maps the mirror path back to the device and runs git over
  the device protocol instead (see **Remote workspaces** below).
- Client half (`client.js`) renders the panel as two stacked regions — CHANGES
  (staging groups) above COMMITS (history, click a commit for its metadata and
  unified diff) — and registers three seats:
  - `sidebar.panellist` entry + the `main` panel with the same id (the original
    full-width view);
  - a right-Sidebar tab type (`kind: 'source-control'`, registered through
    `ctx.sidebarRightTabs` and the `sidebar.right.pane.tab` seat) plus its guide
    entry. The tab strip already carries the title, so this rendering omits the
    in-panel title row (the `main` panel keeps it) and puts fetch/pull/push next
    to the COMMITS refresh button;
  - a `conversation.input.left` branch button in the input row, right of the permission control. It shows the
    current branch (cheap `/branch` read, polled slowly) and opens the right
    Sidebar tab on click. The button is hidden entirely when the workspace is
    neither a Git repository nor an SVN working copy; an SVN working copy shows
    `SVN` (the panel itself manages Git only).
- The top row always names the **session workspace directory** (upper case) and
  never changes when another worktree is selected; branch/ahead-behind are not
  shown there (no branch glyph — a directory is not a branch). While viewing a
  linked worktree it doubles as the "back to the session worktree" hit.
  Switching or creating branches is not offered (with worktrees around it is
  ambiguous which working tree the switch would hit — use the terminal or an
  agent); `checkout` / `createBranch` stay available on the Host for later.
- Worktrees use VS Code's worktree codicon and `/status` also runs
  `git worktree list --porcelain`. The session worktree stays out of the tree;
  every other worktree is listed (folder first, branch after it) and clicking
  one highlights that row and reloads CHANGES/COMMITS/diffs, routing operations
  to that working tree via the host-resolvable `cwd`. Only a single-worktree
  repository renders nothing extra. No create/delete/open actions yet.

## Remote workspaces

A session whose workspace is a `dsh-remote-dev` mount keeps its cwd in an empty
local mirror, so a local `git` finds no repository. The panel and the branch
button handle that case: `src/remote-git.js` recognizes the mount path, reads the
device profiles from `$DSH_HOME/remote-dev/devices.json`, and runs git on the
device — `ssh <host> -- '<git …>'` for SSH devices, `wsl.exe [-d distro] -e git
-C <path> …` for WSL devices. Status, diffs (including untracked files read over
the device), staging, commit, branches, commit history and commit details,
fetch/pull/push and discard all work that way; the branch button shows the
remote repository's branch.

See [docs/DETAIL.md](docs/DETAIL.md) for the feature list and limitations.
