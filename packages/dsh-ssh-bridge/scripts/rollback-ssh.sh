#!/usr/bin/env bash
# Stop composing dsh-ssh-bridge (the package and its source stay installed).
set -euo pipefail
PROFILE="/mnt/c/Users/long2015/.dsh/profiles/desktop"
python3 - "$PROFILE/package.json" <<'PY'
import json, sys
path = sys.argv[1]
with open(path, encoding='utf-8') as handle:
    manifest = json.load(handle)
profile = manifest.setdefault('dsh', {}).setdefault('profile', {})
profile['bundles'] = [b for b in profile.get('bundles', []) if b != 'dsh-ssh-bridge']
with open(path, 'w', encoding='utf-8') as handle:
    json.dump(manifest, handle, indent=2, ensure_ascii=False)
    handle.write('\n')
print('bundles:', profile['bundles'])
PY
echo "dsh-ssh-bridge no longer composed — quit and restart DeepSeek Harness"
