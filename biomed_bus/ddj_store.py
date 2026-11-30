#!/usr/bin/env python3.12
"""叮咚鸡后端 · 项目持久化层（store）。

统一的「项目内事实来源」读写：事件日志（哈希链）、运行记录（runs）、通用项目 JSON、
管线状态存取。供主模块与各域模块共用，避免重复实现与循环依赖。
"""

import hashlib
import glob
import json
import os
import time
import uuid

from ddj_common import KEY_STORE, _PERSISTENCE_LOCK, atomic_write_json as _atomic_write_json
from ddj_security import SECURITY as _SECURITY


def _project_events_path(workspace):
    return os.path.join(workspace, "工程文件", ".ddj_events.jsonl")


def append_project_event(workspace, event_type, payload=None):
    """Append a fsync'ed, hash-linked control-plane event for one project."""
    payload = _SECURITY.redact(payload or {})
    path = _project_events_path(workspace)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with _PERSISTENCE_LOCK:
        previous_hash = ""
        try:
            with open(path, encoding="utf-8") as fh:
                for line in fh:
                    if line.strip():
                        previous_hash = json.loads(line).get("event_hash", previous_hash)
        except (OSError, ValueError, json.JSONDecodeError):
            # A malformed historical log must be visible to verification, not
            # silently replaced.  Do not append a new event over it.
            if os.path.exists(path):
                raise RuntimeError("项目事件日志损坏，需先恢复后再写入")
        event = {
            "event_id": str(uuid.uuid4()), "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "type": event_type, "previous_hash": previous_hash, "payload": payload,
        }
        canonical = json.dumps(event, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        event["event_hash"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(event, ensure_ascii=False, sort_keys=True) + "\n")
            fh.flush()
            os.fsync(fh.fileno())
    return event


def list_project_events(workspace, limit=50):
    path = _project_events_path(workspace)
    events = []
    if not os.path.exists(path):
        return {"ok": True, "events": []}
    try:
        with open(path, encoding="utf-8") as fh:
            events = [json.loads(line) for line in fh if line.strip()]
    except (OSError, ValueError, json.JSONDecodeError):
        return {"ok": False, "error": "event_log_unreadable", "events": []}
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = 50
    return {"ok": True, "events": events[-max(1, min(limit, 200)):]} 


def _runs_path(workspace):
    return os.path.join(workspace, "工程文件", ".ddj_runs.json")


def _read_runs(workspace):
    path = _runs_path(workspace)
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        runs = data.get("runs") if isinstance(data, dict) and isinstance(data.get("runs"), list) else []
    except (OSError, ValueError, json.JSONDecodeError):
        runs = []
    return runs


def recover_interrupted_runs(workspace):
    """Mark only startup leftovers; normal queue reads must not mutate runs."""
    with _PERSISTENCE_LOCK:
        runs = _read_runs(workspace)
        changed = False
        for run in runs:
            if run.get("status") in ("queued", "running"):
                run["status"] = "interrupted"
                run["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
                run["error"] = "服务重启前任务未确认完成；请检查产物后重试"
                changed = True
        if changed:
            _write_runs(workspace, runs)
    return changed


def _write_runs(workspace, runs):
    _SECURITY.read_key_store(KEY_STORE)
    _atomic_write_json(_runs_path(workspace), _SECURITY.redact({"updated": time.strftime("%Y-%m-%dT%H:%M:%S"), "runs": runs[-200:]}))


def _run_by_id(workspace, run_id):
    runs = _read_runs(workspace)
    return runs, next((r for r in runs if r.get("run_id") == run_id), None)


def _project_json_path(workspace, filename):
    return os.path.join(workspace, "工程文件", filename)


def _load_project_json(workspace, filename, default):
    try:
        with open(_project_json_path(workspace, filename), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError, json.JSONDecodeError):
        return default


def _save_project_json(workspace, filename, value):
    _atomic_write_json(_project_json_path(workspace, filename), value)


def pipeline_load(workspace):
    p = os.path.join(workspace, "工程文件", "00_pipeline_state.json")
    if not os.path.exists(p):
        return None
    try:
        with open(p, encoding="utf-8") as fh:
            state = json.load(fh)
        if isinstance(state, dict):
            # Existing projects are backfilled deterministically; new projects
            # persist this identity at creation.  It is independent of a
            # display name, which users are free to change.
            state.setdefault("project_id", str(uuid.uuid5(uuid.NAMESPACE_URL, "ddj:" + os.path.realpath(workspace))))
            state.setdefault("state_version", 0)
            return state
    except Exception:
        return None


def pipeline_save(workspace, state):
    state["updated"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    state.setdefault("project_id", str(uuid.uuid5(uuid.NAMESPACE_URL, "ddj:" + os.path.realpath(workspace))))
    p = os.path.join(workspace, "工程文件", "00_pipeline_state.json")
    # Keep bounded, atomic revision snapshots before replacing the control
    # state.  These are recovery points, not a substitute for raw-data
    # retention; raw data stay governed by each scenario's data policy.
    try:
        if os.path.isfile(p):
            with open(p, encoding="utf-8") as fh:
                previous = json.load(fh)
            previous_version = int(previous.get("state_version") or 0)
            backup_dir = os.path.join(workspace, "工程文件", ".ddj_backups")
            backup_path = os.path.join(backup_dir, f"pipeline_state_v{previous_version}.json")
            if not os.path.exists(backup_path):
                _atomic_write_json(backup_path, previous)
            snapshots = sorted(glob.glob(os.path.join(backup_dir, "pipeline_state_v*.json")), key=os.path.getmtime)
            for obsolete in snapshots[:-30]:
                os.unlink(obsolete)
    except (OSError, ValueError, json.JSONDecodeError):
        # Saving the current state remains more important than a best-effort
        # historical snapshot; an unreadable prior state is surfaced by its
        # own audit/recovery checks.
        pass
    state["state_version"] = int(state.get("state_version") or 0) + 1
    os.makedirs(os.path.dirname(p), exist_ok=True)
    _atomic_write_json(p, state)


def pipeline_sync_manifest(workspace, state):
    mp = os.path.join(workspace, "工程文件", "00_bus_manifest.json")
    if not os.path.exists(mp):
        return
    try:
        manifest = json.load(open(mp, encoding="utf-8"))
        cur = next((s for s in state["steps"] if s["id"] == state["current_step"]), state["steps"][0])
        done = [s["id"] for s in state["steps"] if s["status"] == "done"]
        pending = [s["id"] for s in state["steps"] if s["status"] != "done"]
        nxt = cur.get("next", "")
        manifest["checkpoint"] = {
            "phase": cur.get("id", ""),
            "phase_label": cur.get("label", ""),
            "last_action": f"进入「{cur.get('label', '')}」" + (f"，下一步：{nxt}" if nxt else ""),
            "last_updated": time.strftime("%Y-%m-%d %H:%M"),
            "next_action": nxt or "投稿与修回",
            "completed_steps": done,
            "pending_steps": pending,
        }
        _atomic_write_json(mp, manifest)
    except Exception:
        pass
