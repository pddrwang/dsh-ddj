"""Local control-plane boundaries. No credentials are returned to callers."""
import json
import re
import threading
from pathlib import Path
from urllib.parse import quote, quote_plus, urlsplit

_LOCK = threading.RLock()
_KNOWN = set()
# 强凭据字段：字段名/值都脱敏。
_STRONG_FIELDS = {'apikey', 'accesstoken', 'refreshtoken', 'password', 'secret',
                  'clientsecret', 'authorization', 'credential', 'deepseekkey',
                  'secretkey', 'accesskey', 'privatekey', 'clientkey'}
# 通用字段名：只有值确实像凭据时才脱敏（避免把 pipeline step id、KB key 等普通标识当秘密）。
_WEAK_FIELDS = {'key', 'token'}
_FIELDS = _STRONG_FIELDS | _WEAK_FIELDS


def _normalized_key(key):
    return re.sub(r'[^a-z]', '', str(key).lower())


_SECRET_PREFIXES = ('sk-', 'eyJ', 'AKIA', 'ghp_', 'xoxb-', 'Bearer ', 'AIza', 'glpat-')


def _looks_like_secret_strict(value):
    """高置信度凭据判定；普通标识（step id、KB key、slug）不应被当成秘密。"""
    if not isinstance(value, str):
        return False
    text = value.strip()
    if len(text) < 12 or ' ' in text or '\n' in text:
        return False
    if text.lower() in {'n/a', 'none', 'null', 'unknown', 'true', 'false', 'pending'}:
        return False
    if text.startswith(_SECRET_PREFIXES):
        return True
    if re.fullmatch(r'[A-Fa-f0-9]{32,}', text):
        return True
    if re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', text, re.I):
        return True
    if len(text) >= 24 and re.search(r'[A-Z]', text) and re.search(r'[a-z]', text) and re.search(r'\d', text):
        return True
    return False


def remember_credentials(value, trusted=False):
    """Retain credential values (and URL-encoded forms) for redaction。

    trusted=True 仅用于 api_keys.json：其中 `key` 字段是真正的凭据，需要完整登记；
    业务状态（STATE）里的 `key` 可能只是 step id / KB key，不能当秘密，否则会造成过度脱敏。
    """
    def walk(item):
        if isinstance(item, dict):
            for key, val in item.items():
                name = _normalized_key(key)
                should_remember = False
                if isinstance(val, str):
                    if name in _STRONG_FIELDS:
                        should_remember = True
                    elif name in _WEAK_FIELDS and (trusted or _looks_like_secret_strict(val)):
                        should_remember = True
                if should_remember:
                    with _LOCK:
                        _KNOWN.update((val, quote(val, safe=''), quote_plus(val)))
                else:
                    walk(val)
        elif isinstance(item, (list, tuple)):
            for val in item:
                walk(val)
    walk(value)


def redact(value):
    if isinstance(value, dict):
        cleaned = {}
        for k, v in value.items():
            name = _normalized_key(k)
            if name in _STRONG_FIELDS:
                cleaned[str(k)] = '[REDACTED]'
            elif name in _WEAK_FIELDS and isinstance(v, str) and (_looks_like_secret_strict(v) or v in _KNOWN):
                cleaned[str(k)] = '[REDACTED]'
            else:
                cleaned[str(k)] = redact(v)
        return cleaned
    if isinstance(value, (list, tuple)):
        return [redact(v) for v in value]
    if not isinstance(value, str):
        return value
    with _LOCK:
        # 过短的"已知敏感值"（例如单字符弱字段）会把正文逐字符替换掉，
        # 2026-11-25 实测：'Bearer placeholder-value' 变成 [REDACTED]B[REDACTED]e…
        known = sorted((s for s in _KNOWN if len(s) >= 6), key=len, reverse=True)
    for secret in known:
        value = value.replace(secret, '[REDACTED]')
    value = re.sub(r'(?i)(bearer\s+)[^\s"\'<>]+', r'\1[REDACTED]', value)
    value = re.sub(r'(?i)((?:api[_-]?key|access[_-]?token|password|client[_-]?secret)\s*[=:]\s*)[^\s&"\'<>]+', r'\1[REDACTED]', value)
    return value


def read_key_store(path):
    """Return (private data, non-sensitive status); never echo parse errors."""
    try:
        with Path(path).open(encoding='utf-8') as handle:
            data = json.load(handle)
        if not isinstance(data, dict):
            return {}, 'invalid_structure'
        remember_credentials(data, trusted=True)
        return data, 'loaded'
    except FileNotFoundError:
        return {}, 'missing'
    except (OSError, ValueError, UnicodeError):
        return {}, 'unreadable_or_invalid'


def request_allowed(headers, port):
    """Browser-origin/DNS-rebinding guard, not local-process authentication."""
    allowed_hosts = {'127.0.0.1', 'localhost', '::1'}
    try:
        host = headers.get('Host', '')
        if host:
            target = urlsplit('http://' + host)
            if target.hostname not in allowed_hosts or target.port not in (None, port):
                return False
        origin = headers.get('Origin', '')
        if origin:
            source = urlsplit(origin)
            if source.scheme != 'http' or source.hostname not in allowed_hosts or source.port not in (port, 3080):
                return False
            if source.username or source.password or source.path or source.query or source.fragment:
                return False
        if headers.get('Sec-Fetch-Site', '') == 'cross-site':
            return False
    except ValueError:
        return False
    return True
