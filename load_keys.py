#!/usr/bin/env python3
"""Load API keys from ~/ddj/api_keys.json into os.environ.

Usage:
    import sys; sys.path.insert(0, os.path.expanduser('~/.claude'))
    from load_keys import load_keys
    load_keys()  # now os.environ has all keys
"""

import json
import os


def load_keys(store_path=None):
    """Read api_keys.json and export all keys to os.environ."""
    if store_path is None:
        store_path = os.path.expanduser("~/ddj/api_keys.json")

    with open(store_path) as f:
        store = json.load(f)

    count = 0
    for entry in store.values():
        if isinstance(entry, dict) and "env_var" in entry and "key" in entry:
            os.environ[entry["env_var"]] = entry["key"]
            count += 1

    return count


def get_key(name):
    """Get a single key value by its store name (e.g. 'elsevier_scopus')."""
    store_path = os.path.expanduser("~/ddj/api_keys.json")
    with open(store_path) as f:
        store = json.load(f)
    entry = store.get(name, {})
    return entry.get("key", "")


if __name__ == "__main__":
    n = load_keys()
    print(f"[load_keys.py] {n} keys loaded into environment")
