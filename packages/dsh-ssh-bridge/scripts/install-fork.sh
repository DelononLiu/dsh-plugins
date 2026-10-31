#!/usr/bin/env bash
# Install this fork as its own package (`dsh-wsl-bridge-fork`) next to the
# upstream `dsh-wsl-bridge`, and compose the fork in the desktop profile.
#
# Side-by-side layout:
#   node_modules/dsh-wsl-bridge        upstream 0.4.7, installed but not composed
#   node_modules/dsh-wsl-bridge-fork   this fork, composed by the profile
#   ../../plugins-src/dsh-wsl-bridge-fork   stable source the file: dependency names
#
# Two providers cannot compose at once (both register the same tool names), so
# the profile's `dsh.profile.bundles` names exactly one of them; the companion
# scripts/use-fork.sh and scripts/use-upstream.sh swap that entry.
#
# Usage: scripts/install-fork.sh
set -euo pipefail

FORK="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="/mnt/c/Users/long2015/.dsh/profiles/desktop"
STABLE="/mnt/c/Users/long2015/.dsh/plugins-src/dsh-wsl-bridge-fork"
TARGET="$PROFILE/node_modules/dsh-wsl-bridge-fork"
UPSTREAM="$PROFILE/node_modules/dsh-wsl-bridge"
UPSTREAM_BAK="$PROFILE/dsh-wsl-bridge.bak-20261031-181431"
PATCH="$PROFILE/cordis.patch.yml"

[ -d "$PROFILE" ] || { echo "profile not found: $PROFILE" >&2; exit 1; }

# 1. Restore upstream to the pristine 0.4.7 tree (the previous install mode
#    overwrote it in place), and drop the files only this fork ships.
if [ -d "$UPSTREAM_BAK" ] && [ -d "$UPSTREAM" ]; then
  echo "restoring upstream from $UPSTREAM_BAK"
  cp -a "$UPSTREAM_BAK/." "$UPSTREAM/"
  for f in src/picker.js src/terminal.js src/unc.js src/distros.js src/patch.js src/client-workspace.js; do
    rm -f "$UPSTREAM/$f"
  done
fi

# 2. Fork into its stable source directory and its node_modules entry.
echo "installing fork -> $TARGET"
mkdir -p "$STABLE" "$TARGET"
cp -a "$FORK/." "$STABLE/"
cp -a "$FORK/." "$TARGET/"

# 3. Profile: declare the fork dependency and compose it instead of upstream.
echo "updating profile package.json"
python3 - "$PROFILE/package.json" <<'PY'
import json, sys
path = sys.argv[1]
with open(path, encoding='utf-8') as handle:
    manifest = json.load(handle)
manifest.setdefault('dependencies', {})['dsh-wsl-bridge-fork'] = 'file:../../plugins-src/dsh-wsl-bridge-fork'
profile = manifest.setdefault('dsh', {}).setdefault('profile', {})
bundles = [b for b in profile.get('bundles', []) if b != 'dsh-wsl-bridge']
if 'dsh-wsl-bridge-fork' not in bundles:
    bundles.append('dsh-wsl-bridge-fork')
profile['bundles'] = bundles
with open(path, 'w', encoding='utf-8') as handle:
    json.dump(manifest, handle, indent=2, ensure_ascii=False)
    handle.write('\n')
print('bundles:', bundles)
PY

# 4. The fork composes the browse picker itself: disable the adaptive chooser.
if grep -q "dsh-host-directory-picker-auto" "$PATCH"; then
  echo "profile patch already disables the adaptive chooser"
else
  echo "disabling the adaptive directory chooser in the profile patch"
  cat >> "$PATCH" <<'YAML'

# Added by dsh-wsl-bridge-fork: the in-app WSL browser replaces the adaptive
# chooser (a local Windows desktop resolves it to the OS dialog).
- id: directory-picker
  name: '@deepseek-ai/dsh-host-directory-picker-auto'
  disabled: true
YAML
fi

echo
echo "installed:  $TARGET"
echo "source:     $STABLE"
echo "upstream:   $UPSTREAM (not composed)"
echo
echo "Fully quit and restart DeepSeek Harness, then pick the two rows apart in"
echo "the plugins page: dsh-wsl-bridge (upstream) vs dsh-wsl-bridge-fork."
