#!/usr/bin/env bash
# Install dsh-ssh-bridge into the running desktop profile.
#
# Two filesystems are involved, and they are not the same one:
#   - this repository lives in the Linux tree (`/home/...`, WSL ext4)
#   - the DSH application runs on Windows and loads bundles from
#     `%USERPROFILE%\.dsh\profiles\<profile>`, i.e. `/mnt/c/...` from here
# Installing is therefore a cross-filesystem copy (ext4 -> NTFS over 9p),
# not a build: the bridge is plain ESM with no build step.
#
# The target directories are wiped before copying. `cp -a` alone overwrites but
# never deletes, so a renamed or removed module would survive from the previous
# version and stay loadable.
#
# The profile composes every package listed in `dsh.profile.bundles`; this
# bridge's tool names (ssh_*) do not collide with the WSL bridge's (wsl_*), so
# both can be composed at once.
#
# Usage: scripts/install-ssh.sh
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="/mnt/c/Users/long2015/.dsh/profiles/desktop"
STABLE="/mnt/c/Users/long2015/.dsh/plugins-src/dsh-ssh-bridge"
TARGET="$PROFILE/node_modules/dsh-ssh-bridge"

# Never wipe a directory the operator did not name.
[ -n "$STABLE" ] && [ -n "$TARGET" ] || { echo "refusing to install: empty target" >&2; exit 1; }
[ -d "$PROFILE" ] || { echo "profile not found: $PROFILE" >&2; exit 1; }
[ "$(dirname -- "$TARGET")" = "$PROFILE/node_modules" ] || { echo "unexpected target: $TARGET" >&2; exit 1; }

echo "installing -> $TARGET"
rm -rf -- "$STABLE" "$TARGET"
mkdir -p -- "$STABLE" "$TARGET"
cp -a "$REPO/." "$STABLE/"
cp -a "$REPO/." "$TARGET/"

echo "updating profile package.json"
python3 - "$PROFILE/package.json" <<'PY'
import json, sys
path = sys.argv[1]
with open(path, encoding='utf-8') as handle:
    manifest = json.load(handle)
manifest.setdefault('dependencies', {})['dsh-ssh-bridge'] = 'file:../../plugins-src/dsh-ssh-bridge'
profile = manifest.setdefault('dsh', {}).setdefault('profile', {})
bundles = list(profile.get('bundles', []))
if 'dsh-ssh-bridge' not in bundles:
    bundles.append('dsh-ssh-bridge')
profile['bundles'] = bundles
with open(path, 'w', encoding='utf-8') as handle:
    json.dump(manifest, handle, indent=2, ensure_ascii=False)
    handle.write('\n')
print('bundles:', bundles)
PY

echo
echo "installed: $TARGET"
echo "source:    $STABLE"
echo
echo "Fully quit and restart DeepSeek Harness, then ask the agent to run ssh_bash."
