#!/usr/bin/env bash
# Stop composing the fork and return the desktop profile to upstream 0.4.7.
#
# The fork package stays installed under node_modules/dsh-wsl-bridge-fork and
# its source stays in .dsh/plugins-src; only the composition and the profile
# patch revert, so switching back is scripts/use-fork.sh.
#
# Usage: scripts/rollback-fork.sh
set -euo pipefail

PROFILE="/mnt/c/Users/long2015/.dsh/profiles/desktop"
PATCH="$PROFILE/cordis.patch.yml"

python3 - "$PROFILE/package.json" <<'PY'
import json, sys
path = sys.argv[1]
with open(path, encoding='utf-8') as handle:
    manifest = json.load(handle)
manifest.get('dependencies', {}).pop('dsh-wsl-bridge-fork', None)
profile = manifest.setdefault('dsh', {}).setdefault('profile', {})
bundles = [b for b in profile.get('bundles', []) if b != 'dsh-wsl-bridge-fork']
if 'dsh-wsl-bridge' not in bundles:
    bundles.append('dsh-wsl-bridge')
profile['bundles'] = bundles
with open(path, 'w', encoding='utf-8') as handle:
    json.dump(manifest, handle, indent=2, ensure_ascii=False)
    handle.write('\n')
print('bundles:', bundles)
PY

python3 - "$PATCH" <<'PY'
import sys
path = sys.argv[1]
text = open(path, encoding='utf-8').read()
marker = '\n# Added by dsh-wsl-bridge'
index = text.find(marker)
if index != -1:
    open(path, 'w', encoding='utf-8').write(text[:index].rstrip('\n') + '\n')
    print('adaptive chooser re-enabled')
else:
    print('no fork disable entry present')
PY

echo "rolled back to upstream dsh-wsl-bridge — quit and restart DeepSeek Harness"
echo "(the fork package is still installed; scripts/use-fork.sh switches back)"
