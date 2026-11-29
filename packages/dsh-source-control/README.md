# dsh-source-control

VS Code-style Source Control for DeepSeek Harness: working-tree changes,
staging, commit, branches, inline diffs, and remote sync — as a right-Sidebar
tab opened from a branch pill under the composer, and as a left-sidebar panel.

- Host half (`index.js`, `src/`) registers loopback-only routes under
  `/api/dsh-source-control` and shells out to the system `git`.
- Client half (`client.js`) registers three seats:
  - `sidebar.panellist` entry + the `main` panel with the same id (the original
    full-width view);
  - a right-Sidebar tab type (`kind: 'source-control'`, registered through
    `ctx.sidebarRightTabs` and the `sidebar.right.pane.tab` seat) plus its guide
    entry;
  - a `conversation.composer.dock` branch pill under the input box. It shows the
    current branch (cheap `/branch` read, polled slowly) and opens the right
    Sidebar tab on click.

See [docs/DETAIL.md](docs/DETAIL.md) for the feature list and limitations.
