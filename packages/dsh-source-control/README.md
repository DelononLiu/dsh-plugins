# dsh-source-control

VS Code-style Source Control for DeepSeek Harness: a Git panel in the left
sidebar with working-tree changes, staging, commit, branches, inline diffs, and
remote sync.

- Host half (`index.js`, `src/`) registers loopback-only routes under
  `/api/dsh-source-control` and shells out to the system `git`.
- Client half (`client.js`) registers a `sidebar.panellist` entry and the
  `main` panel with the same id; the panel follows the active session's
  workspace.

See [docs/DETAIL.md](docs/DETAIL.md) for the feature list and limitations.
