# Test targets

## `wsl-openEuler` — the WSL sshd (Windows host, localhost forwarding)

The bridge runs on Windows and uses the **Windows** `ssh.exe`, so the alias
lives in `%USERPROFILE%\.ssh\config` — not in the WSL home's copy.

What was set up once (already done on this machine):

1. `C:\Users\long2015\.ssh\config` gained a managed block (backup kept next to
   the file as `config.bak-<epoch>`):

   ```
   Host wsl-openEuler
       HostName 127.0.0.1
       User long2015
       IdentityFile C:\Users\long2015\.ssh\id_rsa
       IdentitiesOnly yes
       StrictHostKeyChecking accept-new
   ```

2. The Windows public key was added to the WSL account's
   `~/.ssh/authorized_keys` (the WSL sshd was already running on port 22; the
   stale `127.0.0.1` entries in the Windows `known_hosts` were removed — backup
   `known_hosts.bak-<epoch>`).

Verify from Windows (works from WSL too by prefixing
`/mnt/c/Windows/System32/OpenSSH/ssh.exe`):

```powershell
ssh -o BatchMode=yes wsl-openEuler 'echo OK; hostname; pwd'
```

## Live smoke test

```bash
node test/smoke-ssh.mjs            # defaults to DSH_SSH_TEST_HOST or wsl-openEuler
node test/smoke-ssh.mjs some-alias # another target
```

The smoke test builds the argv this package produces and runs it against the
real sshd: one one-shot command (`bash -lc` with a `cd` prologue) and one
persistent shell (`bash -l -s` reading script frames from stdin). It prints
`SMOKE PASS` on success.
