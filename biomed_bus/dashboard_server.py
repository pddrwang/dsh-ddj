#!/usr/bin/env python3.12
"""
叮咚鸡 V1.0 — 生物医学研究整合助手 · 本地仪表盘服务器
Zero dependencies (stdlib only). Self-checks all 6 modules on startup,
serves a live HTML dashboard, and provides REST API endpoints.

Usage:
    python3.12 ~/ddj/biomed_bus/dashboard_server.py [--port 19999] [--no-browser]
"""

import faulthandler
import http.server
import csv
import signal
import json
import os
import sqlite3
import subprocess
import sys
import time
import threading
import urllib.parse
import urllib.request
import urllib.error
import webbrowser
import glob
import secrets
import uuid
import hashlib
from html import escape as escape_html
import importlib.util
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

# 让同目录的 ddj_* 模块无论以脚本、-m、还是 importlib 方式加载都可被导入。
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from ddj_common import (
    HOST,
    PORT,
    BUS_DIR,
    KEY_STORE,
    SESSION_TOKEN as _SESSION_TOKEN,
    _PERSISTENCE_LOCK,
    atomic_write_json as _atomic_write_json,
    atomic_write_text as _atomic_write_text,
)
from ddj_vision import (
    FIG_AUDIT_MANIFEST,
    _active_model_provider,
    _agent_multimodal,
    _audit_visual,
    _csv_shape,
    _encode_figure,
    _img_sha256,
    _parse_vision_text,
    _vision_audit,
    _vision_available,
    _vision_zhipu,
    _zhipu_vision_key,
    audit_figures,
)

# 知识库域与公共常量（顶部统一导入，避免中段 import）
import hashlib as _hl
import fnmatch as _fm
import re as _re

from ddj_kb import (
    HANDOFF_FILENAME,
    KB_ROOT,
    KB_SUBDIRS,
    PROJECT_AUDIT_FILE,
    PROJECT_REVIEW_FILE,
    _kb_entry_belongs_to_project,
    _kb_ensure_project_library,
    _kb_parse_ris,
    _kb_scope_dir,
    _find_ris_files,
    kb_add_entry,
    kb_append_audit_review,
    kb_ensure,
    kb_enrich_workspace,
    kb_ingest_ris,
    kb_is_global_writable,
    kb_list_project_library,
    kb_read_index,
    kb_regenerate_digest,
    kb_search_entries,
    kb_upsert_entry_body,
    kb_write_index,
    _project_kb_root,
    project_name_for,
)
from ddj_security import SECURITY as _SECURITY
from ddj_state import (
    validate_session,
    _pipeline_workspace,
    _set_request_workspace,
)
import ddj_pipeline
import ddj_runs
import ddj_questions
import ddj_radiomics
import ddj_selfcheck
import ddj_content
import ddj_http
import ddj_schedule
import ddj_exttools
import ddj_state
from ddj_state import (
    ACTIVITY_LOG,
    CONTEXTS_LOCK as _CONTEXTS_LOCK,
    REQUEST_CONTEXTS as _REQUEST_CONTEXTS,
    REQUEST_LOCAL as _REQUEST_LOCAL,
    STATE,
    _PRIVATE_STATE_KEYS,
    record_activity,
)

from ddj_stats import stats_report
from ddj_citations import CITATIONS as _CITATIONS, citation_status
from ddj_content import api_inventory, literature_list
from ddj_exttools import (
    capability_snapshot,
    ext_tools_list,
    ext_tools_load,
    ext_tools_register,
    ext_tools_save,
    _kb_record_tool,
)
from ddj_http import BusHandler
from ddj_schedule import (
    _SCHEDULE_THREADS,
    _schedule_path,
    schedule_cancel,
    schedule_preview,
    schedule_start,
    schedule_status,
    schedule_tick,
)
from ddj_selfcheck import (
    _activity_log_rows,
    _deep_scan_project,
    _ds_display,
    _extract_key_info,
    _health_warnings,
    _read_file_head,
    api_modules,
    api_status,
    check_ipums,
    check_keys,
    check_mcp_server,
    check_nhanes,
    check_plot_stack,
    check_python_stats,
    check_project_progress,
    check_r_packages,
    check_system,
    fetch_deepseek_balance,
    item_row,
    pct_class,
    public_state_snapshot,
    run_self_check,
)
from ddj_pipeline import (
    _artifact_validation_issue,
    _missing_artifacts,
    GENERIC_SCENARIO,
    GENERIC_TEMPLATE,
    SCENARIO_KEYWORDS,
    SCENARIO_TEMPLATES,
    pipeline_add_step,
    pipeline_advance,
    pipeline_clear,
    pipeline_create,
    pipeline_move_step,
    pipeline_remove_step,
    pipeline_reopen,
    pipeline_reset,
    pipeline_rollback,
    pipeline_set_scenario,
    pipeline_update_step,
    scenario_catalog,
    scenario_match,
)
from ddj_runs import (
    _execute_registered_run,
    cancel_registered_run,
    list_registered_runs,
    retry_registered_run,
    submit_registered_run,
)
from ddj_handoff import (
    handoff_clear,
    handoff_read,
    handoff_refresh_snapshot,
    handoff_write,
    prefs_load,
    prefs_save,
)
from ddj_audit import (
    _file_hash,
    _manifest_chain_hash,
    artifact_exists,
    fingerprint_artifact,
    generate_prisma_data,
    read_artifact_manifest,
    step_completion_check,
    validate_reproducibility,
    validate_step_artifacts,
    verify_manifest_chain,
)
from ddj_conclusions import (
    _archive_conclusion_snapshot,
    _conclusion_library_paths,
    _current_evidence,
    _resolve_evidence,
    _write_conclusion_library_index,
    conclusion_trace,
    conclusions_audit,
    conclusions_load,
    conclusions_reconcile,
    conclusions_upsert,
)
from ddj_research import (
    RESEARCH_OBJECT_TYPES,
    RESEARCH_RELATION_TYPES,
    RESEARCH_STATUS,
    _research_connection,
    _research_db_path,
    _research_flush_outbox,
    _research_project_id,
    research_create_plan,
    research_link_objects,
    research_list_objects,
    research_upsert_object,
)
from ddj_store import (
    _load_project_json,
    _project_events_path,
    _project_json_path,
    _read_runs,
    _run_by_id,
    _runs_path,
    _save_project_json,
    _write_runs,
    append_project_event,
    list_project_events,
    pipeline_load,
    pipeline_save,
    pipeline_sync_manifest,
    recover_interrupted_runs,
)

from ddj_agent import AGENT as _AGENT_ADAPTER


# ── 后台守护线程（余额刷新 / 会话令牌重验）───────────────────────────
# 业务逻辑已全部拆到各 ddj_* 域模块；本文件只保留入口与守护线程。

_BALANCE_THREAD = None


def start_balance_monitor():
    """Start background thread that refreshes balance every 60 seconds."""
    global _BALANCE_THREAD

    def _loop():
        while True:
            try:
                fetch_deepseek_balance()
            except Exception:
                pass
            time.sleep(60)

    _BALANCE_THREAD = threading.Thread(target=_loop, daemon=True)
    _BALANCE_THREAD.start()


_SESSION_MONITOR_THREAD = None

def start_session_monitor():
    """Re-validate session token every 30s so skill re-invocations are picked up
    without restarting the server. The skill writes a fresh token on every activation."""
    global _SESSION_MONITOR_THREAD

    def _loop():
        while True:
            try:
                was_valid = ddj_state.SESSION_VALID
                validate_session()
                if was_valid != ddj_state.SESSION_VALID:
                    tag = "unlocked" if ddj_state.SESSION_VALID else "locked"
                    print(f"  [session] State changed → {tag} (@ {time.strftime('%H:%M:%S')})")
            except Exception:
                pass
            time.sleep(30)

    _SESSION_MONITOR_THREAD = threading.Thread(target=_loop, daemon=True)
    _SESSION_MONITOR_THREAD.start()


def stop_balance_monitor():
    """No-op — daemon thread exits with process."""


# ── Main ────────────────────────────────────────────────────────────
def _default_project_workspace():
    """进程重启后没有会话绑定时，猜一个默认项目工作区。

    背景（2026-11-25 审计）：`/api/go/*`、文件浏览等依赖 `_pipeline_workspace()`，
    而它只认「已绑定的会话上下文 / /tmp/ddj_session.json」；一旦后端重启而前端还没
    重新 set-context，手机端面板就会 503 workspace_unavailable。此处按
    ① 环境变量 DDJ_WORKSPACE ② 最近用过的 DSH 会话目录（编码名可还原路径）
    的顺序兜底，只在目录真实存在且含 `工程文件/` 时采用。
    """
    env_ws = os.path.expanduser(os.environ.get("DDJ_WORKSPACE", "").strip())
    if env_ws and os.path.isdir(os.path.join(env_ws, "工程文件")):
        return env_ws
    sessions_root = os.path.join(os.path.expanduser("~"), ".dsh", "sessions")
    home = os.path.realpath(os.path.expanduser("~"))
    junk_prefixes = ("/private/", "/var/", "/tmp/", "/Volumes/")
    best = None
    try:
        for name in os.listdir(sessions_root):
            if not name.startswith("--"):
                continue
            full = os.path.join(sessions_root, name)
            if not os.path.isdir(full):
                continue
            decoded = _decode_dsh_dir(name)
            if not decoded:
                continue
            real = os.path.realpath(decoded)
            # 排除 $HOME 本身与临时目录：会话 cwd 落在这些地方时不是真项目
            if real == home or real.startswith(junk_prefixes) or real.count(os.sep) < 3:
                continue
            if not os.path.isdir(os.path.join(decoded, "工程文件")):
                continue
            # 以「会话文件最近写入时间」排序，而不是目录 mtime（目录可能是新建的空壳）
            newest = 0.0
            try:
                for child in os.listdir(full):
                    if child.startswith("session-"):
                        newest = max(newest, os.path.getmtime(os.path.join(full, child)))
            except OSError:
                newest = os.path.getmtime(full)
            if best is None or newest > best[0]:
                best = (newest, decoded)
    except OSError:
        return ""
    return best[1] if best else ""


def _decode_dsh_dir(encoded):
    """把 DSH 的 `--Users-a-Desktop-~4FE1~606F--` 还原成真实路径（容错返回 ""）。"""
    import re as _re
    core = encoded.strip("-")
    if not core:
        return ""
    try:
        # 注意：连续转义共用分隔符（~4FE1~606F~4E2D~5FC3），不能把结尾 ~ 一起吃进匹配
        text = _re.sub(r"~([0-9A-Fa-f]{4})(?=~|-|$)", lambda m: chr(int(m.group(1), 16)), core)
    except ValueError:
        return ""
    candidate = "/" + text.replace("-", "/")
    return candidate if os.path.isdir(candidate) else ""


def main():
    try:
        faulthandler.register(signal.SIGUSR1)
    except Exception:
        pass
    import argparse
    parser = argparse.ArgumentParser(description="Biomed Research Bus Dashboard")
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    port = args.port

    print()
    print("=" * 62)
    print("  叮咚鸡 V1.0 — 生物医学研究整合助手")
    print("  DingDongJi — Biomed Research Integration Assistant")
    print("  自检 6 个模块中...")
    print("=" * 62)
    print()

    # Validate session (standard launch path check)
    session_ok = validate_session()
    if not session_ok:
        print("  [session] Standard path not detected — interactive features locked.")
        print("  [session] Expected: VSCode Claude Code → 叮咚鸡 skill → dashboard")
    else:
        print(f"  [session] Valid — workspace: {ddj_state.CONTEXT_PATH or '(from token)'}")
    startup_workspace = _pipeline_workspace()
    if not startup_workspace:
        fallback_ws = _default_project_workspace()
        if fallback_ws:
            import ddj_state as _ds
            _ds.CONTEXT_PATH = fallback_ws
            startup_workspace = fallback_ws
            print(_SECURITY.redact(f"  [workspace] 无会话绑定，回退到 {fallback_ws}"))
    if startup_workspace:
        recover_interrupted_runs(startup_workspace)

    # Figure audits, statistics and health checks can take seconds to minutes.
    # A single-threaded HTTPServer made every lightweight /api/state refresh
    # wait behind one of those jobs, which in turn made the VS Code panel look
    # disconnected.  ThreadingHTTPServer keeps the local control plane
    # responsive while those independent requests run.
    server = http.server.ThreadingHTTPServer((HOST, port), BusHandler)
    server.daemon_threads = True

    # 改进: 先绑定端口，自检/余额放后台线程（冷启动 ~90s → 秒级可用）
    def _background_boot():
        try:
            run_self_check()
        except Exception as e:
            print(_SECURITY.redact(f"  [boot] self-check error: {e}"))
        try:
            fetch_deepseek_balance()
        except Exception as e:
            print(_SECURITY.redact(f"  [boot] balance error: {e}"))
        start_balance_monitor()
        start_session_monitor()

    threading.Thread(target=_background_boot, daemon=True).start()

    print()
    print(f"  Dashboard   -> http://{HOST}:{port}/")
    print(f"  API Status  -> http://{HOST}:{port}/api/status")
    print(f"  API Modules -> http://{HOST}:{port}/api/modules")
    print()

    if not args.no_browser:
        def _open():
            time.sleep(0.6)
            webbrowser.open(f"http://{HOST}:{port}")
        threading.Thread(target=_open, daemon=True).start()

    print(f"  Serving on port {port}. Ctrl+C to stop.")
    print()

    # Periodic maintenance must never stage every project file.  In
    # particular, `git add -A` can capture protected raw data and is neither a
    # restore drill nor an access-control policy.  State revisions are made at
    # each mutation by pipeline_save; this loop only refreshes derived KB
    # views.
    def _maintenance_loop():
        while True:
            time.sleep(6 * 3600)
            try:
                ws = _pipeline_workspace()
                if ws:
                    kb_regenerate_digest(ws)
            except Exception:
                pass

    threading.Thread(target=_maintenance_loop, daemon=True).start()

    def _stability_watchdog():
        """长跑稳定性：监控 FD / 线程数量，发现资源泄漏压力时记录并让 launchd 重启。"""
        import gc
        import resource as _resource
        try:
            soft_limit, _hard = _resource.getrlimit(_resource.RLIMIT_NOFILE)
        except (OSError, ValueError):
            soft_limit = 256
        limit = int(os.environ.get("DDJ_MAX_FDS", str(max(1024, soft_limit))))
        warn_threshold = int(limit * 0.7)
        critical_threshold = int(limit * 0.85)
        pressure_streak = 0
        while True:
            time.sleep(60)
            try:
                fd_count = len(os.listdir("/dev/fd"))
            except OSError:
                continue
            gc.collect()
            if fd_count > warn_threshold:
                print(_SECURITY.redact(f"  [watchdog] fd={fd_count}/{limit} threads={threading.active_count()} (GC 已回收)"), flush=True)
            if fd_count > critical_threshold:
                pressure_streak += 1
                if pressure_streak >= 3:
                    print(_SECURITY.redact(f"  [watchdog] critical fd pressure {fd_count}/{limit}; exiting for launchd restart"), flush=True)
                    sys.stdout.flush()
                    sys.stderr.flush()
                    os._exit(75)
            else:
                pressure_streak = 0

    threading.Thread(target=_stability_watchdog, daemon=True).start()

    def _health_supervisor():
        """进程级自愈：连续 3 次 /api/health 探活失败（或线程失控）时退出，交给 launchd 重启。"""
        health_url = f"http://{HOST}:{port}/api/health"
        failures = 0
        thread_pressure = 0
        while True:
            time.sleep(30)
            try:
                with urllib.request.urlopen(health_url, timeout=5) as response:
                    response.read(256)
                failures = 0
            except Exception as exc:  # noqa: BLE001 - 探活失败本身就是预期分支
                failures += 1
                print(_SECURITY.redact(f"  [supervisor] health probe failed {failures}/3: {exc}"), flush=True)
                if failures >= 3:
                    print("  [supervisor] backend unresponsive; exiting for launchd restart", flush=True)
                    sys.stdout.flush()
                    sys.stderr.flush()
                    os._exit(75)
            active_threads = threading.active_count()
            if active_threads > 400:
                thread_pressure += 1
                print(_SECURITY.redact(f"  [supervisor] thread pressure {active_threads} ({thread_pressure}/3)"), flush=True)
                if thread_pressure >= 3:
                    print("  [supervisor] thread pressure sustained; exiting for launchd restart", flush=True)
                    sys.stdout.flush()
                    sys.stderr.flush()
                    os._exit(75)
            else:
                thread_pressure = 0

    threading.Thread(target=_health_supervisor, daemon=True).start()

    # 允许更多排队连接，避免前端并发轮询瞬时被拒。
    server.request_queue_size = 128

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Shutting down.")
        server.shutdown()


if __name__ == "__main__":
    main()
