# Changelog

## 0.1.0 — 2026-10-31

Milestone 1 (transport) and milestone 2 (world + mount workspace).

### Transport
- Every command runs through the system OpenSSH client, so `~/.ssh/config`
  aliases, keys and ProxyJump carry the connection facts; nothing is installed
  on the remote host.
- `BatchMode=yes` keeps a missing key from hanging a tool call; `ControlMaster`
  / `ControlPersist=600` multiplex the connection so later calls are cheap.
- Target strings are whitelisted (no shell text can reach the argv).

### Host-wide tools (available in every composition)
- `ssh_bash` — persistent remote login bash (cd/exports survive between calls).
- `ssh_read`, `ssh_write`, `ssh_edit` — remote file surface.
- `ssh_path` — mount path ↔ remote POSIX path (pure mapping, no round trip).
- `ssh_env` — remote host report.
- `ssh_mount` — create the local mount tree of one remote directory and register
  it as a workspace through the host registry.

### Mount points
- DSH requires a workspace path to be a real local directory, so remote trees
  are mirrored under `%USERPROFILE%\.dsh-ssh\ssh-<host>\<path>` with a
  `.dsh-target.json` marker at the target root; Windows-forbidden characters in
  a path segment are percent-encoded reversibly.
- Sessions whose cwd lives in a mount point get the `SSH` composition applied
  automatically while blank (native remote tool world, no mode step).
- Sidebar terminals of an SSH workspace open as
  `ssh -t <host> "cd -- <remote> && exec bash -l"`, titled `SSH · <host>`.
