#!/usr/bin/env bash
# Compose upstream dsh-wsl-bridge instead of the fork, then restart DSH.
set -euo pipefail

PROFILE="/mnt/c/Users/long2015/.dsh/profiles/desktop"
PATCH="$PROFILE/cordis.patch.yml"

python3 - "$PROFILE/package.json" <<'PY'
import json, sys
path = sys.argv[1]
with open(path, encoding='utf-8') as handle:
    manifest = json.load(handle)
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

# Upstream keeps the adaptive chooser: drop the fork's disable entry.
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

echo "now composing: dsh-wsl-bridge (upstream) — quit and restart DeepSeek Harness"
