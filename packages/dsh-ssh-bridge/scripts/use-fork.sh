#!/usr/bin/env bash
# Compose the fork instead of upstream, then restart DSH.
set -euo pipefail

PROFILE="/mnt/c/Users/long2015/.dsh/profiles/desktop"
PATCH="$PROFILE/cordis.patch.yml"

python3 - "$PROFILE/package.json" <<'PY'
import json, sys
path = sys.argv[1]
with open(path, encoding='utf-8') as handle:
    manifest = json.load(handle)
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

if grep -q "dsh-host-directory-picker-auto" "$PATCH"; then
  echo "adaptive chooser already disabled"
else
  cat >> "$PATCH" <<'YAML'

# Added by dsh-wsl-bridge-fork: the in-app WSL browser replaces the adaptive
# chooser (a local Windows desktop resolves it to the OS dialog).
- id: directory-picker
  name: '@deepseek-ai/dsh-host-directory-picker-auto'
  disabled: true
YAML
  echo "adaptive chooser disabled"
fi

echo "now composing: dsh-wsl-bridge-fork — quit and restart DeepSeek Harness"
