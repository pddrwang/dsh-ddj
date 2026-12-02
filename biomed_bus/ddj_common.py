#!/usr/bin/env python3.12
"""叮咚鸡后端公共基础层：可注入路径、持久化锁、原子写。

仅放被多域复用的最底层能力，不 import 任何其它 ddj_* 模块，避免循环依赖。
"""

import json
import os
import platform
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

# 路径可注入：单元测试/多实例部署用环境变量重定向，避免污染真实状态。
BUS_DIR = Path(os.environ.get("DDJ_BUS_DIR") or (Path.home() / "ddj" / "biomed_bus"))
KEY_STORE = Path(os.environ.get("DDJ_KEY_STORE") or (Path.home() / "ddj" / "api_keys.json"))
HOST = "127.0.0.1"
PORT = 19999
BALANCE_URL = "https://api.deepseek.com/user/balance"
DDJ_ROOT = Path(os.environ.get("DDJ_ROOT") or (Path.home() / "ddj"))
SESSION_TOKEN = Path(os.environ.get("DDJ_SESSION_TOKEN") or (Path(tempfile.gettempdir()) / "ddj_session.json"))

# 知识库（两级）路径与文件名约定：全局库 + 各项目库共用。
KB_ROOT = os.environ.get("DDJ_KB_ROOT") or os.path.join(os.path.expanduser("~"), "ddj", "kb")
KB_SUBDIRS = ["papers", "data-dicts", "sop", "journals", "learnings", "memory", "lessons"]
PROJECT_AUDIT_FILE = "audit_records.md"
PROJECT_REVIEW_FILE = "review_comments.md"
HANDOFF_FILENAME = "交接班.md"
PREFERENCES_PATH = os.environ.get("DDJ_PREFERENCES") or os.path.join(os.path.expanduser("~"), "ddj", "preferences.json")

_PERSISTENCE_LOCK = threading.RLock()


def venv_python(venv_name, root=None):
    """Return a venv Python across Windows (`Scripts`) and POSIX (`bin`) layouts."""
    base = Path(root or DDJ_ROOT) / "venvs" / str(venv_name)
    candidates = [
        base / "Scripts" / "python.exe",
        base / "Scripts" / "python3.exe",
        base / "bin" / "python",
        base / "bin" / "python3",
        base / "bin" / "python3.12",
        base / "bin" / "python3.13",
        base / "python.exe",
    ]
    return str(next((candidate for candidate in candidates if candidate.is_file()), ""))


def find_executable(names):
    """Resolve the first executable from PATH, platform-independently."""
    if isinstance(names, str):
        names = [names]
    for name in names:
        found = shutil.which(name)
        if found:
            return found
    return ""


def open_path(target):
    """Open a file or directory with the platform's native handler."""
    value = os.fspath(target)
    system = platform.system().lower()
    if system == "windows":
        os.startfile(value)  # type: ignore[attr-defined]
        return
    command = ["open", value] if system == "darwin" else ["xdg-open", value]
    subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def atomic_write_json(path, data):
    """Durably replace a JSON document; readers never observe partial JSON."""
    target = os.fspath(path)
    os.makedirs(os.path.dirname(target) or ".", exist_ok=True)
    temp = f"{target}.tmp-{os.getpid()}-{threading.get_ident()}"
    with _PERSISTENCE_LOCK:
        try:
            with open(temp, "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False, indent=2)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(temp, target)
        finally:
            try:
                if os.path.exists(temp):
                    os.unlink(temp)
            except OSError:
                pass


def atomic_write_text(path, text):
    """Durably replace text documents that are rewritten as a complete unit."""
    target = os.fspath(path)
    os.makedirs(os.path.dirname(target) or ".", exist_ok=True)
    temp = f"{target}.tmp-{os.getpid()}-{threading.get_ident()}"
    with _PERSISTENCE_LOCK:
        try:
            with open(temp, "w", encoding="utf-8") as fh:
                fh.write(text)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(temp, target)
        finally:
            try:
                if os.path.exists(temp):
                    os.unlink(temp)
            except OSError:
                pass
