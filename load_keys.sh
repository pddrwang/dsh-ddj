#!/bin/bash
# ============================================================================
# load_keys.sh — Export all API keys from api_keys.json to environment variables.
#
# Usage:  source ~/ddj/load_keys.sh
#         python3 ~/ddj/load_keys.py   # Python consumers
#
# The JSON file is the single source of truth. Add new keys there, never in
# scripts or configs.
# ============================================================================

_KEYS_FILE="${HOME}/ddj/api_keys.json"

if [[ ! -f "$_KEYS_FILE" ]]; then
  echo "ERROR: $_KEYS_FILE not found" >&2
  return 1 2>/dev/null || exit 1
fi

if ! command -v python3 &>/dev/null; then
  echo "ERROR: python3 required to parse JSON key store" >&2
  return 1 2>/dev/null || exit 1
fi

# Export every key that has an env_var field
eval "$(python3 <<'PYEOF'
import json, os, shlex
with open(os.path.expanduser('~/ddj/api_keys.json')) as f:
    store = json.load(f)
for entry in store.values():
    if isinstance(entry, dict) and 'env_var' in entry and 'key' in entry:
        v = entry['env_var']
        k = shlex.quote(entry['key'])
        print(f'export {v}={k}')
names = [e['env_var'] for e in store.values() if isinstance(e, dict) and 'key' in e]
print(f'echo "[load_keys] Loaded: {" ".join(names)}" >&2', flush=True)
PYEOF
)"

unset _KEYS_FILE
