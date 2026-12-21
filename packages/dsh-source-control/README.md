# dsh-source-control

VS Code-style Source Control for DeepSeek Harness: working-tree changes on top,
commit history (COMMITS) below (draggable splitter between them), plus staging,
branches, inline diffs, and remote sync — as a right-Sidebar tab opened from a branch button in the composer's
input row. This version has no commit-message box: commits are made from the terminal or by an agent.

- Host half (`index.js`, `src/`) registers loopback-only routes under
  `/api/dsh-source-control` (`/status`, `/branch`, `/diff`, `/commits`,
  `/commit`, `/op`) and runs the system `git`; for a `dsh-remote-dev`
  mount workspace it maps the mirror path back to the device and runs git over
  the device protocol instead (see **Remote workspaces** below).
- Client half (`client.js`) renders the panel as two stacked regions — CHANGES
  (staging groups) above COMMITS (history rows badge every ref decoration with
  VS Code codicons — blue `target` for the HEAD branch, `git-branch`, purple
  `cloud` for a remote-tracking branch such as `origin/main`, `tag`; no commit
  id is shown, and the time column groups local days: `MM-DD HH:mm` on a day's
  first row, `HH:mm` on later rows, a rule between days; the left edge is a
  connected swim-lane graph built from the log's parent hashes, with lanes
  coloured from VS Code's `scmGraph.foreground1..5`; click a commit to expand
  its changed-file list inline, hover a file (1s; commit hover is 1.5s) for a diff preview docked
  in the main area just left of the right Sidebar, and hover the commit for a
  detail card — same width as the right Sidebar — listing its metadata and
  files) — and registers two seats:
  - a right-Sidebar tab type (`kind: 'source-control'`, registered through
    `ctx.sidebarRightTabs` and the `sidebar.right.pane.tab` seat) plus its guide
    entry. The tab strip already carries the title, so this rendering omits an
    in-panel title row and puts fetch/pull/push next to the COMMITS refresh
    button;
  - a `conversation.input.left` branch button in the input row, right of the permission control. It shows the
    current branch (cheap `/branch` read, polled slowly) and opens the right
    Sidebar tab on click. The button is hidden entirely when the workspace is
    neither a Git repository nor an SVN working copy; an SVN working copy shows
    `SVN` (the panel itself manages Git only).
- The panel's header is a collapsible **REPOSITORIES** section (count = worktree
  count, expanded by default): the primary worktree uses the codicon `repo`
  icon, its folder name is UPPER CASE and its chevron folds the N linked
  worktrees below it (indented `worktree` rows); every row shows
  `git-branch` + branch name on the right. Each CHANGES section
  (Merge Changes / Changes / Staged Changes) also has a chevron toggle to fold
  its file rows. No separate title / branch row and no branch-switching or
  branch-creation entries (with worktrees around it is ambiguous which working
  tree a switch would hit — use the terminal or an agent); `checkout` /
  `createBranch` stay available on the Host for later.
- Every worktree row is clickable: clicking one highlights that row and reloads
  CHANGES/COMMITS/diffs, routing operations to it via the host-resolvable `cwd`;
  clicking the session's own row goes back. A single-worktree repository shows
  just that one row. Rows use VS Code's worktree codicon; rows that failed
  (prunable) are greyed out. No create/delete/open actions yet.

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
