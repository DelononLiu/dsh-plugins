# dsh-remote-dev

Remote development for DeepSeek Harness: **remote devices** where WSL and SSH
are two protocols of one model, a **Remote Development** page in Settings, and a
**remote file browser** in the right Sidebar with hover previews.

Core derived from `dsh-ssh-bridge` (SSH transport, one-shot command layer,
base64-carried paths); this package is the planned replacement for the SSH and
WSL bridges, growing from browsing into the execution surface.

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
  | `GET /probe?device` | user/host/home/uname/shell |
- **Client half** (`client.js`):
  - `settings.section` **Remote Development** (order 55): device list with
    protocol badge, add/edit/delete, per-device connection test, and
    **Browse files** (opens the right Sidebar tab on that device and closes
    Settings); a sidebar nav icon via `settings.section.icon`.
  - right-Sidebar tab type `remote-dev`: device picker, breadcrumb + up
    navigation, lazy directory listing. **Hover a file** to read a bounded
    preview (64 KiB, 60 lines, binary detection) in a floating card; click pins
    it; Escape, scroll or the close button dismisses it. Also contributed to the
    Sidebar guide.

## Device profiles

```jsonc
{
  "id": "rd-9c3c09ae5d54",
  "name": "Workstation",
  "protocol": "ssh",              // or "wsl"
  "enabled": true,
  "defaultPath": "/srv/app",      // optional absolute POSIX path
  "ssh": { "host": "me@box", "port": "2222", "identity": "", "proxyJump": "" },
  "wsl": { "distro": "Ubuntu", "user": "" }
}
```

No secrets are stored: SSH uses `~/.ssh/config`, keys and the agent; WSL uses
the distribution's user. Remote paths are validated (absolute POSIX, no NUL or
line breaks) and carried base64 inside the generated script, so a file name can
never change the command.

## Develop

```sh
node --test test/*.test.mjs     # 28 tests: devices, argv, scripts, routes
```

Install into a profile (pure ESM JS, no build step):

```sh
dsh plugin --profile <name> add /home/long2015/Code/dsh-plugins/packages/dsh-remote-dev
```

See [docs/DETAIL.md](docs/DETAIL.md) for the full feature list, limits and the
planned execution surface.
