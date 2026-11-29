# dsh-remote-dev

Remote development for DeepSeek Harness: **remote devices** where WSL and SSH
are two protocols of one model, a **Remote Development** page in Settings, and a
**remote file browser** in the right Sidebar with hover previews.

Core derived from `dsh-ssh-bridge` (SSH transport, one-shot command layer,
base64-carried paths); this package replaces the SSH and WSL bridges. Version
0.4.0 is the replacement-complete surface: persistent remote shells exposed as
`rd_*` tools, SSH config import, a **Remote session mode** that runs a whole
session's standard tools on a mounted remote device, the official workspace
Files panel and sidebar terminals following the session, plus **legacy
compatibility** for sessions recorded by the retired bridges.

## What ships

- **Host half** (`index.js`, `src/`): device profiles in one JSON file
  (`$DSH_HOME/remote-dev/devices.json`), a one-shot executor over the system
  `ssh` client and `wsl.exe`, and loopback-only routes under
  `/api/dsh-remote-dev`:
  | Route | Purpose |
  | --- | --- |
  | `GET /devices` | device profiles + protocol capabilities |
  | `POST /devices/op` | `save` · `delete` · `test` |
  | `GET /list?device&path` | one remote directory (dirs/files/links, size, mtime) |
  | `GET /read?device&path&maxBytes` | one remote file as bounded base64 |
  | `GET /probe?device` | user/host/home/uname/shell + effective ssh target |
  | `GET /ssh-config` | importable aliases from `~/.ssh/config` (host facts only) |
- **Client half** (`client.js`):
  - `settings.section` **Remote Development** (order 55): device list with
    protocol badge, add/edit/delete, per-device connection test, and
    **Browse files** (opens the right Sidebar tab on that device and closes
    Settings); a sidebar nav icon via `settings.section.icon`.
  - **Import from `~/.ssh/config`**: pick aliases and add devices in one step;
    a connection test shows the effective `user@host:port` (resolved with
    `ssh -G`) next to the remote host report.
  - right-Sidebar tab type `remote-dev`: device picker, breadcrumb + up
    navigation, lazy directory listing. **Hover a file** to read a bounded
    preview (64 KiB, 60 lines, binary detection) in a floating card; click pins
    it; Escape, scroll or the close button dismisses it. Also contributed to the
    Sidebar guide.

## Execution tools (`rd_*`)

Every tool takes a `device` (id or unique name from `rd_devices`). They are
registered in the host profile, so after a restart the model can use them in any
session:

| Tool | Purpose |
| --- | --- |
| `rd_devices` | list configured devices (id, name, protocol, target, default folder, enabled) |
| `rd_bash` | run a command in a **persistent** bash shell per (conversation, device): `cd`, exports and functions survive between calls; returns `[exit code: N]` |
| `rd_read` | read a remote text file with optional `offset`/`limit` |
| `rd_write` | atomic write with optional `expectedSha256` stale-write fence |
| `rd_edit` | string replacement (unique unless `replaceAll`) under a sha256 fence |
| `rd_list` | one directory listing (dirs first, sizes included) |

File tools use one-shot scripts so they never disturb the persistent shell's
working directory. Payloads travel base64 over stdin; paths are validated
absolute POSIX paths.

## Remote session mode

The package ships the `remote-ssh` agent preset, displayed as **Remote**. A
session in that mode runs the standard `bash`, `read`, `write`, `edit`, `grep`
and `glob` tools on the device named by its **mount cwd**:

1. Open a remote folder as a workspace, either
   - in the **Add workspace** dialog: the home listing lists each configured
     device by name (no wrapper row); a device row opens the remote **HOME**
     directory, then you walk the remote folders; or
   - in the right-Sidebar remote file browser: navigate and click
     **Open as workspace**.
   Either path mirrors the remote level under
   `~/.dsh-remote-dev/<deviceId>/<remote path>` and registers it as a normal
   workspace.
2. Start a session in that workspace. While the session is still blank it
   auto-selects **Remote**; from then on its standard tools execute on the
   device that mount names. One preset serves every device — the cwd decides.
3. Choose **Remote** manually from the mode selector too (a session whose cwd
   is not a mount gets a clear error instead of wrong-directory commands).


## Old bridge workspaces

Workspaces registered by the retired `dsh-ssh-bridge` / `dsh-wsl-bridge` keep
their old paths (`~/.dsh-ssh/ssh-<host>/...` or a
`\wsl.localhost\<distro>\...` UNC path). The world still resolves such a
cwd with `legacyMountOf`: the bridge target directory or the UNC distro is
matched to a configured device (SSH host, `user@host`, device name/id, or WSL
distro), so opening that old workspace and starting a new session runs on that
device. The compatibility preset ids (`ssh`, `wsl`) are intentionally not
registered: old sessions recorded under them are not resumed.


## Official workspace files and terminals follow the session

For a session whose workspace is a remote-dev mount, the **official** right
Sidebar **Files** panel lists the remote tree (the host `workspaceFiles` service
is patched to route mount paths to the device), so there is no separate file
browser to open for daily use: the normal workspace Files tab, its previews and
the resource system just show the remote files. And a **sidebar terminal** opened
in that workspace starts a login shell in the remote directory — a real ssh2 PTY
for SSH devices, `wsl.exe --cd` for WSL — so you are in the remote world, not in
the empty local mirror.

The mount is still a local directory; the differences that remain are: change
watching still observes the local mirror (refresh the panel after external
changes), and the Files panel search/byte reads are served by the remote device
with the limits described in [docs/DETAIL.md](docs/DETAIL.md).

## Project filesystem (`ctx.fs`) follows the session

For a session whose workspace is a remote-dev mount, the host filesystem
service is a **composite**: paths under a device mount and targets carrying a
`remote-dev:<device>:<path>` key are served by that device; every other path
delegates to the original local provider unchanged. `resolve` uses the caller's
cwd (the session workspace), so relative paths, POSIX-absolute remote paths and
host mount paths all name the same remote tree. Reads, listings, atomic writes
and literal edits are covered; writes use the kernel's version/intent guards
and a remote temp-file + rename.

This is what lets **host-side** consumers — including the `/task` command face
of `dsh-ai-project` and the official source-control/search plugins — act on the
remote project instead of the empty local mirror. The protocol remains a
transport detail; a local workspace takes the untouched local path.

## Transports

An SSH device reaches its host through one of two transports, chosen by the
per-device `transport` field:

| mode | behaviour |
| --- | --- |
| `auto` (default) | Preflight decides: ssh2 unless the endpoint needs something only the system client can do (`ProxyJump`, `ProxyCommand`, an encrypted identity with no agent). The decision is logged once per device and never retried after a failure, so one configuration always takes one path. |
| `ssh2` | Always the in-process ssh2 client; a jump host or proxy command fails loudly instead of silently changing transports. |
| `system` | Always the system `ssh` / `wsl.exe` client (the pre-transport behaviour). |

The ssh2 transport keeps one connection per device (keepalive + reconnect),
reads connection facts from `ssh -G` (so `~/.ssh/config`, `Include`, `Match`
and the operator's own identity files still apply), and verifies host keys
against `known_hosts` — including hashed entries. An unknown host is accepted
only under OpenSSH's own policy (`accept-new` records it); a mismatch is always
fatal. Terminals opened in a remote workspace use a real remote PTY over ssh2,
so no local `ssh -t` process is involved.

## Device profiles

```jsonc
{
  "id": "rd-9c3c09ae5d54",
  "name": "Workstation",
  "protocol": "ssh",              // or "wsl"
  "transport": "auto",            // auto | ssh2 | system
  "enabled": true,
  "defaultPath": "/srv/app",      // optional absolute POSIX path
  "ssh": { "host": "me@box", "port": "2222", "identity": "", "proxyJump": "" },
  "wsl": { "distro": "Ubuntu", "user": "" }
}
```

No secrets are stored: SSH uses `~/.ssh/config`, keys and the agent (the ssh2
transport asks `ssh -G` for the effective values, the system transport lets
`ssh` apply them itself); WSL uses the distribution's user. Remote paths are validated (absolute POSIX, no NUL or
line breaks) and carried base64 inside the generated script, so a file name can
never change the command.

## Develop

```sh
node --test test/*.test.mjs     # 90 tests: devices, argv, frame protocol, shell
                                # pool, fs ops, tools, routes, ssh config,
                                # mount mapping, world paths, world tools,
                                # workspace-files bridge, terminal redirect
```

Install into a profile (pure ESM JS, no build step):

```sh
dsh plugin --profile <name> add /home/long2015/Code/dsh-plugins/packages/dsh-remote-dev
```

See [docs/DETAIL.md](docs/DETAIL.md) for the full feature list, limits and the
planned execution surface.
