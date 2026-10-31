#!/usr/bin/env bash
# Install dsh-ssh-bridge (milestone 1) beside the existing bridges.
#
# The profile composes every package listed in `dsh.profile.bundles`; this
# bridge's tool names (ssh_*) do not collide with the WSL bridge's (wsl_*), so
# both can be composed at once while the SSH surface is being tested.
#
# Usage: scripts/install-ssh.sh
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="/mnt/c/Users/long2015/.dsh/profiles/desktop"
STABLE="/mnt/c/Users/long2015/.dsh/plugins-src/dsh-ssh-bridge"
TARGET="$PROFILE/node_modules/dsh-ssh-bridge"

[ -d "$PROFILE" ] || { echo "profile not found: $PROFILE" >&2; exit 1; }

echo "installing -> $TARGET"
mkdir -p "$STABLE" "$TARGET"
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
