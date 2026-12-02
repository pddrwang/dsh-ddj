#!/usr/bin/env python3.12
"""叮咚鸡后端 · 运行时状态中心。

进程内共享状态与请求上下文：健康快照 STATE、活动日志、当前工作区 CONTEXT_PATH、
会话有效性、按浏览器会话隔离的工作区映射。抽到这里是为了让 pipeline / 自检 /
科研对象等域共享同一份状态，而不产生循环依赖。

约定：STATE / ACTIVITY_LOG / REQUEST_* / CONTEXTS_LOCK 只做「就地修改」，
不做整体重新赋值；CONTEXT_PATH / SESSION_VALID 会被重新赋值，调用方须以
`ddj_state.CONTEXT_PATH = ...` 形式访问。
"""

import json
import os
import json
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from ddj_common import SESSION_TOKEN as _SESSION_TOKEN
from ddj_common import SESSION_TOKEN as _SESSION_TOKEN
from ddj_security import SECURITY as _SECURITY

STATE = {}
ACTIVITY_LOG = []
_PRIVATE_STATE_KEYS = frozenset({"deepseek_key"})
STARTUP_TIME = None
STARTUP_COMPLETE = False
CONTEXT_PATH = None          # 由 /api/set-context 与 validate_session 设置
SESSION_VALID = False        # 仅在标准路径启动时为 True
CONTEXTS_LOCK = threading.RLock()
REQUEST_CONTEXTS = {}        # 浏览器会话 id -> 工作区（有界）
REQUEST_LOCAL = threading.local()
RUN_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="ddj-run")


def record_activity(action, module, detail=""):
    """Record an activity to the in-memory log (bounded to 50 entries)."""
    ACTIVITY_LOG.insert(0, _SECURITY.redact({
        "time": time.strftime("%H:%M:%S"),
        "action": action,
        "module": module,
        "detail": detail,
    }))
    del ACTIVITY_LOG[50:]


def _pipeline_workspace():
    """Resolve a request-scoped workspace before legacy process defaults."""
    context_id = getattr(REQUEST_LOCAL, "context_id", "")
    if context_id:
        with CONTEXTS_LOCK:
            scoped = REQUEST_CONTEXTS.get(context_id)
        if scoped and os.path.isdir(scoped):
            return scoped
    if CONTEXT_PATH and os.path.isdir(CONTEXT_PATH):
        return CONTEXT_PATH
    try:
        if _SESSION_TOKEN.exists():
            tok = json.load(open(_SESSION_TOKEN))
            ws = tok.get("workspace", "")
            if ws and os.path.isdir(ws):
                return ws
    except Exception:
        pass
    return None


def _set_request_workspace(workspace):
    """Persist a workspace only for the calling browser session."""
    context_id = getattr(REQUEST_LOCAL, "context_id", "")
    if not context_id:
        return
    with CONTEXTS_LOCK:
        REQUEST_CONTEXTS[context_id] = workspace
        # Dashboard sessions are ephemeral; bound retained contexts defensively.
        while len(REQUEST_CONTEXTS) > 128:
            REQUEST_CONTEXTS.pop(next(iter(REQUEST_CONTEXTS)))


def validate_session():
    """Check whether the dashboard was launched via the standard path.
    Standard path: Claude Code for VSCode → 叮咚鸡 skill → dashboard app.
    The skill writes the platform temp-file `ddj_session.json` on activation.
    Token stores 'started' as epoch seconds (from date +%s). Valid for 4 hours.
    Re-validates on every call — no cached state."""
    SESSION_VALID = False
    try:
        if _SESSION_TOKEN.exists():
            with open(_SESSION_TOKEN) as f:
                token = json.load(f)
            started = token.get("started", 0)
            ws = token.get("workspace", "")
            # 'started' is epoch seconds (int or str)
            try:
                started = int(started)
            except (ValueError, TypeError):
                pass  # fall through to try old format
            if isinstance(started, (int, float)) and started > 0:
                age = time.time() - float(started)
                if age < 14400:  # 4 hour window
                    SESSION_VALID = True
                    if ws and os.path.isdir(ws):
                        CONTEXT_PATH = ws
                    return True
            # Fallback: try old date-string format for backward compat
            if isinstance(started, str) and started:
                try:
                    t = time.strptime(started, "%Y-%m-%d %H:%M:%S")
                    epoch = time.mktime(t)
                    age = time.time() - epoch
                    if age < 14400:
                        SESSION_VALID = True
                        if ws and os.path.isdir(ws):
                            CONTEXT_PATH = ws
                        return True
                except (ValueError, OverflowError):
                    pass
    except Exception:
        pass
    SESSION_VALID = False
    return False
