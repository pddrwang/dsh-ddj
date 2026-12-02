#!/usr/bin/env python3.12
"""叮咚鸡后端 · HTTP 处理器（按域子处理器 + 派发循环）。

承载所有 REST 路由：来源校验、脱敏、Cookie 会话上下文、GET/POST 分域处理。
不包含业务逻辑，全部委托给各 ddj_* 域模块。
"""

import csv
import datetime
import http.server
import json
import os
import re
import re as _re
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request

import ddj_state
from ddj_audit import step_completion_check, verify_manifest_chain
from ddj_citations import citation_status
from ddj_common import BALANCE_URL, DDJ_ROOT, KEY_STORE, PORT, open_path, venv_python
from ddj_conclusions import conclusion_trace, conclusions_audit, conclusions_load, conclusions_reconcile, conclusions_upsert
from ddj_content import api_inventory, literature_list, literature_ris_export
from ddj_exttools import ext_tools_with_availability
import ddj_intake
from ddj_exttools import (capability_snapshot, ext_tools_list, ext_tools_load, ext_tools_register,
                           ext_tools_save, ext_tools_with_availability)
from ddj_handoff import handoff_clear, handoff_read, handoff_write, prefs_load, prefs_save
from ddj_kb import (KB_ROOT, kb_append_audit_review, kb_enrich_workspace, kb_is_global_writable,
                    kb_list_project_library, kb_read_index, kb_regenerate_digest, kb_search_entries,
                    kb_upsert_entry_body, project_name_for)
from ddj_pipeline import (GENERIC_SCENARIO, GENERIC_TEMPLATE, SCENARIO_TEMPLATES, _missing_artifacts,
                          pipeline_add_step, pipeline_advance, pipeline_clear, pipeline_create,
                          pipeline_move_step, pipeline_remove_step, pipeline_reopen, pipeline_reset,
                          pipeline_rollback, pipeline_set_scenario, pipeline_update_step, scenario_catalog)
from ddj_questions import (questions_discuss, questions_diverge, questions_gate, questions_list,
                           questions_reopen, questions_resolve, questions_upsert)
from ddj_radiomics import radiomics_extract, radiomics_scan, radiomics_set_mode, radiomics_status
from ddj_research import research_create_plan, research_list_objects, research_upsert_object
from ddj_runs import cancel_registered_run, list_registered_runs, retry_registered_run, submit_registered_run
from ddj_schedule import schedule_cancel, schedule_preview, schedule_start, schedule_status
from ddj_security import SECURITY as _SECURITY
from ddj_selfcheck import (api_modules, check_project_progress, fetch_deepseek_balance, item_row, pct_class,
                           public_state_snapshot, run_self_check)
from ddj_state import (ACTIVITY_LOG, REQUEST_LOCAL as _REQUEST_LOCAL, STATE, _pipeline_workspace,
                       _set_request_workspace, record_activity, validate_session)

SESSIONS_ROOT = os.path.join(os.path.expanduser("~"), ".dsh", "sessions")


def _decode_workspace_dir(name: str) -> str:
    text = str(name or "")
    if text.startswith("--"):
        text = text[2:]
    if text.endswith("--"):
        text = text[:-2]
    text = re.sub(r"~([0-9A-Fa-f]{4})", lambda m: chr(int(m.group(1), 16)), text)
    text = text.replace("-", "/")
    if not text.startswith("/"):
        text = "/" + text
    return text


def _resolve_session_workspace(session_id: str) -> dict:
    """把 DSH 会话 ID 映射到 ~/.dsh/sessions/<workspace>/session-<id> 所属工作区（只读）。"""
    clean = str(session_id or "").strip()
    target = ("session-" + clean) if re.fullmatch(r"[0-9a-fA-F-]{8,80}", clean or "") else ""
    found = None
    try:
        entries = os.listdir(SESSIONS_ROOT)
    except OSError as exc:
        return {"ok": False, "error": "sessions_unreadable", "message": str(exc)}
    for name in entries:
        if not name.startswith("--"):
            continue
        workspace_dir = os.path.join(SESSIONS_ROOT, name)
        if not os.path.isdir(workspace_dir):
            continue
        if target:
            candidate = os.path.join(workspace_dir, target)
            if os.path.isdir(candidate):
                found = {"encoded": name, "session_id": clean, "at": os.path.getmtime(candidate)}
                break
        else:
            try:
                children = os.listdir(workspace_dir)
            except OSError:
                continue
            for child in children:
                if not child.startswith("session-"):
                    continue
                candidate = os.path.join(workspace_dir, child)
                if not os.path.isdir(candidate):
                    continue
                try:
                    at = os.path.getmtime(candidate)
                except OSError:
                    continue
                if not found or at > found["at"]:
                    found = {"encoded": name, "session_id": child[len("session-"):], "at": at}
    if not found:
        return {"ok": False, "error": "session_not_found", "sessionId": clean}
    workspace = _decode_workspace_dir(found["encoded"])
    if not os.path.isdir(workspace):
        return {"ok": False, "error": "workspace_not_found", "workspace": workspace}
    return {"ok": True, "sessionId": found["session_id"], "workspace": workspace, "encoded": found["encoded"]}

from ddj_stats import stats_report
from ddj_store import list_project_events, pipeline_load, pipeline_save
from ddj_vision import FIG_AUDIT_MANIFEST, _img_sha256, audit_figures


DSH_HOME = os.environ.get("DSH_HOME") or os.path.join(os.path.expanduser("~"), ".dsh")
REMOTE_STATE_ROOT = os.path.join(DSH_HOME, "ds-harness-remote", "servers")
REMOTE_LOG = os.path.join(DSH_HOME, "logs", "ds-harness-remote", "host.log")


def _read_json_if_exists(target, fallback=None):
    try:
        with open(target, encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError, UnicodeError):
        return fallback


def _remote_status():
    status = {
        "ok": True,
        "installed": False,
        "version": "",
        "serverUrl": "",
        "deviceName": "",
        "accountKind": "",
        "authorizationMethod": "",
        "inboundOnly": False,
        "hostOnly": False,
        "peers": [],
        "controlOnline": False,
        "activePeers": 0,
        "lastPeerAt": "",
        "lastTransport": "",
        "lastEventAt": "",
        "recentErrors": 0,
    }
    plugin_pkg = os.path.join(DSH_HOME, "profiles", "desktop", "node_modules", "ds-harness-remote", "package.json")
    pkg = _read_json_if_exists(plugin_pkg, {})
    if isinstance(pkg, dict) and pkg.get("version"):
        status["installed"] = True
        status["version"] = str(pkg.get("version"))
    try:
        entries = [
            os.path.join(REMOTE_STATE_ROOT, name, "host")
            for name in os.listdir(REMOTE_STATE_ROOT)
            if os.path.isdir(os.path.join(REMOTE_STATE_ROOT, name, "host"))
        ]
    except OSError:
        entries = []
    newest = None
    for host_dir in entries:
        try:
            mtime = os.path.getmtime(host_dir)
        except OSError:
            continue
        if newest is None or mtime > newest[0]:
            newest = (mtime, host_dir)
    if newest:
        host_dir = newest[1]
        credentials = _read_json_if_exists(os.path.join(host_dir, "server-credentials.json"), {}) or {}
        device = _read_json_if_exists(os.path.join(host_dir, "device.json"), {}) or {}
        pairing_only = _read_json_if_exists(os.path.join(host_dir, "pairing-host-only.json"), {}) or {}
        trusted = _read_json_if_exists(os.path.join(host_dir, "trusted-peers.json"), {}) or {}
        status["serverUrl"] = str(credentials.get("serverUrl") or "")
        status["deviceName"] = str(device.get("name") or "")
        status["accountKind"] = str(credentials.get("accountKind") or "")
        status["authorizationMethod"] = str(credentials.get("authorizationMethod") or "")
        status["inboundOnly"] = credentials.get("inboundOnly") is True
        status["hostOnly"] = pairing_only.get("hostOnly") is True
        if isinstance(trusted.get("peers"), list):
            status["peers"] = [
                {"name": str(peer.get("name") or ""), "platform": str(peer.get("platform") or "")}
                for peer in trusted["peers"][:20]
                if isinstance(peer, dict)
            ]
    try:
        status["lastEventAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(os.path.getmtime(REMOTE_LOG)))
        with open(REMOTE_LOG, "rb") as handle:
            handle.seek(0, os.SEEK_END)
            size = handle.tell()
            handle.seek(max(0, size - 200_000))
            text = handle.read().decode("utf-8", errors="replace")
        lines = [line for line in text.splitlines() if line.strip()][-400:]
        active = set()
        for line in lines:
            stamp = re.match(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)", line)
            if "server control connection online" in line:
                status["controlOnline"] = True
            if "server control connection failed" in line:
                status["controlOnline"] = False
            ready = re.search(r'authenticated peer channel ready .*"connectionId":"([^"]+)".*"transport":"([^"]+)"', line)
            if ready:
                active.add(ready.group(1))
                status["lastPeerAt"] = stamp.group(1) if stamp else ""
                status["lastTransport"] = ready.group(2)
            disconnected = re.search(r'peer connection disconnected .*"connectionId":"([^"]+)"', line)
            if disconnected:
                active.discard(disconnected.group(1))
        status["activePeers"] = len(active)
        if status["lastPeerAt"]:
            try:
                seen = datetime.datetime.strptime(status["lastPeerAt"], "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=datetime.timezone.utc).timestamp()
                if time.time() - seen > 1800:
                    status["activePeers"] = 0
            except ValueError:
                pass
        status["recentErrors"] = sum(1 for line in lines if "[WARN]" in line or "failed" in line)
    except OSError:
        pass
    return status





MANUSCRIPT_ROOTS = ("手稿文书", "结果文件/manuscript")
MANUSCRIPT_MAX_LIST = 200
MANUSCRIPT_MAX_READ = 1024 * 1024


def _manuscript_target(relative):
    workspace = _pipeline_workspace()
    if not workspace or not os.path.isdir(workspace):
        return None, "workspace_unavailable"
    rel = str(relative or "").strip().replace("\\", "/")
    if not rel:
        return None, "missing_path"
    normalized = os.path.normpath(rel)
    if normalized.startswith("..") or os.path.isabs(normalized):
        return None, "invalid_path"
    target = os.path.abspath(os.path.join(workspace, normalized))
    root = os.path.abspath(workspace)
    try:
        if os.path.commonpath([target, root]) != root:
            return None, "invalid_path"
    except ValueError:
        return None, "invalid_path"
    return target, None


def _manuscript_list(relative):
    target, error = _manuscript_target(relative)
    if error:
        return {"ok": False, "error": error}
    if not os.path.isdir(target):
        return {"ok": False, "error": "not_a_directory"}
    entries = []
    try:
        names = sorted(os.listdir(target))
    except OSError as exc:
        return {"ok": False, "error": "list_failed", "message": str(exc)}
    for name in names[:MANUSCRIPT_MAX_LIST]:
        absolute = os.path.join(target, name)
        try:
            info = os.stat(absolute)
        except OSError:
            continue
        entries.append({
            "name": name,
            "dir": os.path.isdir(absolute),
            "size": info.st_size,
            "mtime": info.st_mtime,
        })
    return {"ok": True, "workspace": os.path.basename(os.path.abspath(_pipeline_workspace() or "")), "path": relative, "entries": entries, "truncated": len(names) > MANUSCRIPT_MAX_LIST}


def _manuscript_read(relative):
    target, error = _manuscript_target(relative)
    if error:
        return {"ok": False, "error": error}
    if not os.path.isfile(target):
        return {"ok": False, "error": "not_a_file"}
    try:
        with open(target, "rb") as handle:
            raw = handle.read(MANUSCRIPT_MAX_READ + 1)
    except OSError as exc:
        return {"ok": False, "error": "read_failed", "message": str(exc)}
    truncated = len(raw) > MANUSCRIPT_MAX_READ
    if truncated:
        raw = raw[:MANUSCRIPT_MAX_READ]
    return {"ok": True, "text": raw.decode("utf-8", errors="replace"), "truncated": truncated}


def _manuscript_docx(relative):
    target, error = _manuscript_target(relative)
    if error:
        return {"ok": False, "error": error}
    if not os.path.isfile(target):
        return {"ok": False, "error": "not_a_file"}
    if not target.lower().endswith(".docx"):
        return {"ok": False, "error": "unsupported_type"}
    textutil = "/usr/bin/textutil" if sys.platform == "darwin" else ""
    if textutil and os.path.exists(textutil):
        command = [textutil, "-convert", "html", "-stdout", target]
    else:
        converter = os.path.join(DDJ_ROOT, "tools", "docx_to_html.py")
        if not os.path.isfile(converter):
            return {"ok": False, "error": "converter_unavailable",
                    "message": "缺少 tools/docx_to_html.py；请安装当前 ddj-tools 包"}
        command = [sys.executable, converter, target]
    try:
        result = subprocess.run(command, capture_output=True, timeout=30)
    except Exception as exc:
        return {"ok": False, "error": "convert_failed", "message": str(exc)}
    if result.returncode != 0:
        return {"ok": False, "error": "convert_failed", "message": result.stderr.decode("utf-8", errors="replace")[:300]}
    return {"ok": True, "html": result.stdout.decode("utf-8", errors="replace")}


def _handle_manuscript(handler, path, params):
    if not path.startswith("/api/manuscript/"):
        return False
    action = path[len("/api/manuscript/"):]
    relative = params.get("path", "")
    if action == "list":
        handler._json(_manuscript_list(relative))
    elif action == "read":
        handler._json(_manuscript_read(relative))
    elif action == "docx":
        handler._json(_manuscript_docx(relative))
    else:
        handler._json({"ok": False, "error": "not_found"}, 404)
    return True


START_TS = time.time()


SPONSOR_IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
SPONSOR_MAX_BYTES = 1 << 20  # 1 MiB


def _sponsor_payload():
    """打赏配置（只读、公开）：~/ddj/sponsor.json；缺少或损坏时返回 enabled=false。"""
    defaults = {"ok": True, "enabled": False, "title": "支持叮咚鸡", "note": "", "links": [], "qr": []}
    for base in (os.path.join(os.path.expanduser("~"), "ddj"), os.getcwd()):
        cfg_path = os.path.join(base, "sponsor.json")
        if not os.path.isfile(cfg_path):
            continue
        try:
            with open(cfg_path, encoding="utf-8") as fh:
                cfg = json.load(fh)
        except (OSError, ValueError):
            return dict(defaults, error="invalid_sponsor_json")
        if not isinstance(cfg, dict):
            return dict(defaults, error="invalid_sponsor_json")
        links = []
        for item in cfg.get("links") or []:
            if not isinstance(item, dict):
                continue
            url = str(item.get("url") or "").strip()
            label = str(item.get("label") or "").strip()
            if not url or not label:
                continue
            if not url.lower().startswith(("http://", "https://")):
                continue  # 只接受普通网页链接，避免 javascript: 之类
            links.append({"label": label[:40], "url": url[:300]})
        qr = []
        qr_dir = os.path.join(base, "sponsor")
        for item in cfg.get("qr") or []:
            if not isinstance(item, dict):
                continue
            name = os.path.basename(str(item.get("file") or "").strip())
            label = str(item.get("label") or "").strip()
            if not name or not label:
                continue
            if os.path.splitext(name)[1].lower() not in SPONSOR_IMAGE_TYPES:
                continue
            if not os.path.isfile(os.path.join(qr_dir, name)):
                continue  # 文件还没放就不显示，避免前端 404
            qr.append({"label": label[:40], "file": name, "url": "/api/sponsor/qr/" + name})
        return {
            "ok": True,
            "enabled": bool(cfg.get("enabled", True)) and bool(links or qr),
            "title": str(cfg.get("title") or "支持叮咚鸡")[:60],
            "note": str(cfg.get("note") or "")[:400],
            "links": links,
            "qr": qr,
        }
    return defaults


def _sponsor_qr(name):
    """返回 ~/ddj/sponsor/<name> 的图片字节；只允许白名单后缀，防目录穿越。"""
    safe = os.path.basename(name or "")
    ext = os.path.splitext(safe)[1].lower()
    if not safe or ext not in SPONSOR_IMAGE_TYPES:
        return False, {"ok": False, "error": "unsupported_image_type"}, None
    path = os.path.join(os.path.expanduser("~"), "ddj", "sponsor", safe)
    if not os.path.isfile(path):
        return False, {"ok": False, "error": "not_found"}, None
    try:
        if os.path.getsize(path) > SPONSOR_MAX_BYTES:
            return False, {"ok": False, "error": "image_too_large"}, None
        with open(path, "rb") as fh:
            return True, fh.read(), SPONSOR_IMAGE_TYPES[ext]
    except OSError:
        return False, {"ok": False, "error": "unreadable"}, None


def _with_agent_only(payload):
    """给「有实现但无面板」的子系统（当前只有 radiomics）打上 agent-only 标记。"""
    if isinstance(payload, dict):
        payload = dict(payload)
        payload["agent_only"] = True
        payload["agent_only_note"] = ("该能力目前只有接口/CLI，工作台没有面板；"
                                      "需要时由 agent 或 curl 驱动，或在 DSH 里直接调用对应 skill")
    return payload


def _landing_page():
    """根路径最小落地页（旧 56KB dashboard.html 已归档）。"""
    return ("<!doctype html><meta charset='utf-8'><title>叮咚鸡控制面</title>"
            "<style>body{font:14px/1.6 -apple-system,system-ui,sans-serif;margin:40px;color:#222}"
            "code{background:#f4f4f4;padding:1px 5px;border-radius:3px}h1{font-size:18px}</style>"
            "<h1>叮咚鸡 控制面（只提供 API）</h1>"
            "<p>界面在 <b>DeepSeek Harness → 叮咚鸡工作台</b>（右侧栏）；本页仅作索引提示。</p><ul>"
            "<li>健康 <code>GET /api/health</code>｜状态 <code>GET /api/status</code> / <code>/api/state?slim=1</code></li>"
            "<li>能力清单 <code>GET /api/inventory</code>｜MCP 体检 <code>GET /api/mcp/check</code></li>"
            "<li>闭环 <code>/api/pipeline/status</code>、<code>/api/questions</code>、<code>/api/conclusions</code>、"
            "<code>/api/audit/{citations,conclusions,figures}</code></li></ul>"
            "<p>旧的 <code>/api/search</code> 与 <code>/api/evaluations/suite</code> 已于 2026-11-25 移除；"
            "检索请走 literature-search 技能。</p>")


def _run_mcp_check(full=False):
    """跑单一事实源的 MCP 健康检查（tools/ddj_mcp_check.py --json），返回 (payload, http_code)。

    与 CLI `ddj mcp-check`、面板自检共用同一份握手实现，避免多套口径分叉。
    """
    cmd = [sys.executable, os.path.join(os.path.expanduser("~"), "ddj", "tools", "ddj_mcp_check.py"), "--json"]
    if not full:
        cmd.append("--fast")
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300 if full else 120)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "timeout", "results": []}, 504
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"spawn_failed: {exc}", "results": []}, 500
    raw = (proc.stdout or "").strip()
    payload = None
    for line in reversed(raw.splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                payload = json.loads(line)
                break
            except Exception:
                continue
    if payload is None:
        return {"ok": False, "error": "unparseable_output", "code": proc.returncode,
                "text": ((proc.stdout or "") + (proc.stderr or ""))[-4000:]}, 500
    payload["ok"] = bool(payload.get("all_ok"))
    payload["code"] = proc.returncode
    return payload, (200 if payload["ok"] else 503)


class BusHandler(http.server.BaseHTTPRequestHandler):

    def log_message(self, format, *args):
        pass  # silent

    def _begin_request_context(self):
        match = _re.search(r"(?:^|;\s*)ddj_context=([A-Za-z0-9_-]{16,128})", self.headers.get("Cookie", ""))
        context_id = match.group(1) if match else secrets.token_urlsafe(18)
        _REQUEST_LOCAL.context_id = context_id
        self._new_context_cookie = not bool(match)

    def _context_cookie_header(self):
        if getattr(self, "_new_context_cookie", False):
            self.send_header("Set-Cookie", "ddj_context={}; Path=/; SameSite=Strict; HttpOnly".format(_REQUEST_LOCAL.context_id))

    def _request_allowed(self):
        headers = getattr(self, 'headers', {})
        port = self.server.server_address[1] if hasattr(self, 'server') else PORT
        if not _SECURITY.request_allowed(headers, port):
            self._json({'ok': False, 'error': 'untrusted_request_origin'}, 403)
            return False
        return True

    def _json(self, data, code=200):
        _SECURITY.read_key_store(KEY_STORE)
        body = json.dumps(_SECURITY.redact(data), ensure_ascii=False, indent=2, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        # 安全：仅允许本机面板源（3080）与本机调用，杜绝任意网页远程触发
        origin = self.headers.get("Origin", "")
        if origin in ("http://127.0.0.1:3080", "http://localhost:3080", ""):
            self.send_header("Access-Control-Allow-Origin", origin if origin else "http://127.0.0.1:3080")
        self._context_cookie_header()
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(body)))
        try:
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            # 前端轮询/切换页面会主动断开；不要让后台日志被这类噪声淹没。
            self.close_connection = True

    def _html(self, html_str, code=200):
        _SECURITY.read_key_store(KEY_STORE)
        body = _SECURITY.redact(html_str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self._context_cookie_header()
        self.send_header("Content-Length", str(len(body)))
        try:
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True

    def do_OPTIONS(self):
        if not self._request_allowed():
            return
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "http://127.0.0.1:3080")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _get_core(self, path, params):
        if path == "/" or path == "/dashboard":
            self._html(_landing_page())
        else:
            return False
        return True

    def _get_pipeline(self, path, params):
        if path == "/api/pipeline/status":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            state = pipeline_load(ws)
            if not state:
                self._json({"ok": False, "error": "no_pipeline", "workspace": ws, "pipeline": None})
                return True
            # 暴露"场景是否有内置模板/门禁"，避免自定义场景（如历史上的 scale_validation）
            # 静默失去产物门禁却无人察觉。
            scenario = str(state.get("scenario") or "")
            steps = state.get("steps") or []
            supported = scenario in SCENARIO_TEMPLATES or scenario == GENERIC_SCENARIO
            custom_steps = [s.get("id") for s in steps if str(s.get("id", "")).startswith("custom_")]
            self._json({
                "ok": True, "workspace": ws, "pipeline": state,
                "scenario": scenario, "scenario_supported": supported,
                "steps_total": len(steps),
                "steps_with_artifacts": sum(1 for s in steps if s.get("required_artifacts")),
                "custom_steps": custom_steps,
                "scenario_warning": (None if supported else
                                     f"场景 {scenario or '(空)'} 不在内置模板里：推进时只有通用产物校验，没有场景专属门禁"),
            })
        elif path == "/api/radiomics/status":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
            else:
                self._json(_with_agent_only(radiomics_status(ws, params.get("scan", ["0"])[0] == "1")))
        elif path == "/api/workspace-resolve":
            self._json(_resolve_session_workspace(params.get("sessionId", "")))
        elif path == "/api/pipeline/scenarios":
            self._json({"scenarios": scenario_catalog()})
        elif path == "/api/pipeline/template":
            tid = (params.get("id") or "").strip()
            if not tid:
                self._json({"ok": True, "templates": scenario_catalog()})
            else:
                tpl = GENERIC_TEMPLATE if tid == GENERIC_SCENARIO else SCENARIO_TEMPLATES.get(tid)
                if not tpl:
                    self._json({"ok": False, "error": "unknown_scenario",
                                "available": [t["id"] for t in scenario_catalog()]}, 404)
                else:
                    self._json({"ok": True, "id": tid, "label": tpl.get("label", tid),
                                "steps": tpl.get("steps", [])})
        elif path == "/api/pipeline/completion":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            st = pipeline_load(ws)
            self._json({"ok": True, "gate": step_completion_check(ws, st)})
        else:
            return False
        return True

    def _get_runs(self, path, params):
        if path == "/api/runs/events":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace", "events": []})
                return True
            self._json(list_project_events(ws, params.get("limit", 50)))
        elif path == "/api/runs":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace", "runs": []})
                return True
            self._json(list_registered_runs(ws, params.get("limit", 50)))
        else:
            return False
        return True

    def _get_status(self, path, params):
        if path == "/api/remote/status":
            self._json(_remote_status())
        elif path == "/api/health":
            try:
                fd_count = len(os.listdir("/dev/fd"))
            except OSError:
                fd_count = -1
            try:
                import resource as _resource
                fd_limit = int(_resource.getrlimit(_resource.RLIMIT_NOFILE)[0])
            except (OSError, ValueError, ImportError):
                fd_limit = -1
            self._json({
                "ok": True,
                "pid": os.getpid(),
                "fd_count": fd_count,
                "fd_limit": fd_limit,
                "threads": threading.active_count(),
                "uptime_seconds": int(time.time() - START_TS),
                "workspace": _pipeline_workspace() or "",
            })
        elif path == "/api/status":
            snap = public_state_snapshot()
            # 该快照是**自检时的扁平结构**，顶层 timestamp 记的是进程启动时刻，
            # 直接当"当前时间"会误导新鲜度判断（审计实测冻结 2 小时）。
            # 这里：顶层 timestamp 改为 now，原值移到 started_at，并给出 uptime。
            snap.pop("status", None)  # 清掉历史补丁可能留下的同名字段
            started = str(snap.get("timestamp") or "")
            snap["started_at"] = started
            snap["timestamp"] = time.strftime("%Y-%m-%d %H:%M:%S")
            try:
                if started:
                    t0 = time.mktime(time.strptime(started, "%Y-%m-%d %H:%M:%S"))
                    snap["uptime_seconds"] = int(max(0, time.time() - t0))
            except Exception:
                pass
            self._json(snap)
        elif path == "/api/capabilities":
            self._json(capability_snapshot())
        elif path == "/api/modules":
            self._json(api_modules())
        elif path.startswith("/api/module/"):
            mod_id = path.split("/")[-1].upper()
            mod_key = f"mod_{mod_id.lower()}"
            mod = STATE.get(mod_key)
            if mod:
                self._json({"id": mod_id, "items": mod["items"], "percentage": mod["pct"]})
            else:
                self._json({"error": f"Module {mod_id} not found. Use A, B, C, D, or E."}, 404)
        elif path == "/api/keys":
            self._json({
                "keys_loaded": STATE.get("keys_loaded", 0),
                "keys_list": STATE.get("keys_list", []),
                "db_pending": STATE.get("db_pending", 0),
                "db_pending_list": [{"name": n, "url": u} for n, u in STATE.get("db_pending_list", [])],
            })
        elif path == "/api/session-check":
            # Re-validate before responding (token may have been created after startup)
            validate_session()
            self._json({
                "session_valid": bool(ddj_state.SESSION_VALID),
                "standard_path": "DSH 桌面端（ddj-biomed preset）→ 控制面 127.0.0.1:19999 → 叮咚鸡工作台面板",
                "instructions": "在 DeepSeek Harness 桌面端选择「叮咚鸡生物医学研究」preset 即可；控制面由后端自起，工作台在右侧栏。",
                "legacy_standard_path": "Claude Code for VSCode → 叮咚鸡 skill → 仪表盘 App（2026-08 之前，已废弃）",
                "deprecated_hosts": ["codex", "claude-code-vscode"],
                "session_check_note": "session_valid 只反映旧版 VSCode 对话令牌，DSH 会话不依赖它；为 false 属正常。",
            })
        elif path == "/api/deepseek/balance":
            # Force a fresh check on explicit API call
            fetch_deepseek_balance()
            self._json({
                "service": "DeepSeek API",
                "endpoint": BALANCE_URL,
                **STATE.get("deepseek_balance", {"status": "unknown"})
            })
        elif path == "/api/activity-log":
            limit = int(params.get("limit", 20))
            self._json({
                "activities": ACTIVITY_LOG[:limit],
                "total": len(ACTIVITY_LOG),
            })
            record_activity("查看活动日志", "SYS", f"limit={limit}")
        elif path == "/api/state":
            ws = _pipeline_workspace()
            pl = pipeline_load(ws) if ws else None
            if pl and isinstance(pl.get("steps"), list):
                cur = next((s for s in pl["steps"] if s.get("id") == pl.get("current_step")), None)
                pl["current_missing"] = _missing_artifacts(ws, cur)
            handoff_info = handoff_read(ws) if ws else {"exists": False}
            project_name = project_name_for(ws) if ws else ""
            ext_tools = []
            try:
                et = json.load(open(os.path.join(os.path.expanduser("~"), "ddj", "ext_tools.json"), encoding="utf-8"))
                ext_tools = [{"name": t.get("name", ""), "desc": t.get("desc", ""), "kind": t.get("kind", ""),
                              "url": t.get("url", ""), "registered": t.get("registered", "")} for t in et.get("tools", [])]
            except Exception:
                pass
            digest = ""
            try:
                digest = open(os.path.join(KB_ROOT, "_digest.md"), encoding="utf-8").read()
            except Exception:
                pass
            project_lib = kb_list_project_library(ws) if ws else {}
            payload = {
                "status": public_state_snapshot(), "activities": ACTIVITY_LOG[:20], "pipeline": pl,
                "projectName": project_name,
                "scenarioList": scenario_catalog(),
                "kbEntries": kb_read_index()["entries"][:200], "projectLib": project_lib, "digest": digest[:6000],
                "handoff": handoff_info, "preferences": prefs_load(), "extTools": ext_tools,
                "chain": verify_manifest_chain(ws) if ws else {"ok": True},
            }
            # 2026-11-25：/api/state 实测 137KB，而两个前端面板按 20s/30s 轮询整包。
            # slim=1 只回面板首屏必需的轻量字段（KB 索引/摘要/工具清单另走各自的接口）。
            if str(params.get("slim", "")).lower() in ("1", "true", "yes"):
                for key in ("kbEntries", "projectLib", "digest", "extTools"):
                    payload.pop(key, None)
                payload["slim"] = True
                payload["heavy_endpoints"] = {
                    "kb": "/api/kb", "kbSearch": "/api/kb/search",
                    "projectLib": "/api/kb/project", "extTools": "/api/ext-tools",
                }
            self._json(payload)
        elif path == "/api/apis":
            self._json(api_inventory())
        elif path == "/api/sponsor":
            self._json(_sponsor_payload())
        elif path.startswith("/api/sponsor/qr/"):
            name = path[len("/api/sponsor/qr/"):]
            ok, payload, ctype = _sponsor_qr(name)
            if not ok:
                self._json(payload, code=404)
            else:
                self.send_response(200)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(payload)
        elif path == "/api/inventory":
            # capabilities / keys / apis 的聚合清单；旧三条保留为别名
            mcp_declared = 0
            try:
                with open(os.path.join(os.path.expanduser("~"), "ddj", ".mcp.json"), encoding="utf-8") as fh:
                    mcp_declared = len((json.load(fh) or {}).get("mcpServers") or {})
            except Exception:
                pass
            self._json({
                "ok": True,
                "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "capabilities": capability_snapshot().get("capabilities", []),
                "keys": {k: STATE.get(k) for k in ("keys_loaded", "keys_list", "db_pending")},
                "apis": api_inventory(),
                "mcp": {"declared": mcp_declared, "note": "连通性另做 GET /api/mcp/check"},
                "aliases": ["/api/capabilities", "/api/keys", "/api/apis"],
            })
        else:
            return False
        return True

    def _get_admin(self, path, params):
        if path == "/api/ext-tools":
            self._json({"ok": True, "tools": ext_tools_with_availability()})
        elif path == "/api/project/audit":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
            else:
                self._json(ddj_intake.project_audit(ws))
        elif path == "/api/mcp/check":
            # 2026-11-25：此前只有 POST，GET 直接 404；现 GET/POST 同实现，输出结构化 JSON
            full = str(params.get("full", "")).lower() in ("1", "true", "yes")
            payload, code = _run_mcp_check(full)
            self._json(payload, code)
        elif path == "/api/open-finder":
            self._json({"ok": False, "error": "method_not_allowed", "message": "Use POST /api/open-finder"}, 405)
        elif path == "/api/set-context":
            self._json({"ok": False, "error": "method_not_allowed", "message": "Use POST /api/set-context"}, 405)
        elif path == "/api/scan-workspace":
            self._json({"ok": False, "error": "method_not_allowed", "message": "Use POST /api/scan-workspace"}, 405)
        elif path == "/api/preferences":
            self._json({"ok": True, "preferences": prefs_load()})
        else:
            return False
        return True

    def _get_research(self, path, params):
        if path == "/api/questions":
            ws = _pipeline_workspace()
            self._json(questions_list(ws) if ws else {"ok": False, "error": "no_workspace", "questions": []})
        elif path == "/api/questions/gate":
            ws = _pipeline_workspace()
            self._json(questions_gate(ws) if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/conclusions":
            ws = _pipeline_workspace()
            self._json({"ok": bool(ws), **(conclusions_load(ws) if ws else {"error": "no_workspace", "conclusions": []})})
        elif path == "/api/conclusions/trace":
            ws = _pipeline_workspace()
            self._json(conclusion_trace(ws, params.get("id", "")) if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/v1/research/objects":
            ws = _pipeline_workspace()
            self._json(research_list_objects(ws, params.get("type") or None) if ws else {"ok": False, "error": "no_workspace", "objects": []})
        elif path == "/api/v1/research/plans":
            ws = _pipeline_workspace()
            self._json(research_list_objects(ws, "plan") if ws else {"ok": False, "error": "no_workspace", "objects": []})
        elif path == "/api/v1/research/schedule":
            ws = _pipeline_workspace()
            self._json(schedule_status(ws) if ws else {'ok': False, 'error': 'no_workspace'})
        elif path == '/api/v1/research/schedule/preview':
            ws = _pipeline_workspace()
            self._json(schedule_preview(ws, params.get('plan_id', '')) if ws else {'ok': False, 'error': 'no_workspace'})
        else:
            return False
        return True

    def _get_content(self, path, params):
        if path == "/api/export/ris":
            # 2026-11-25：由占位改为真实导出（Phase 5「RIS 文库建立」落地）
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace",
                            "message": "未绑定项目工作区，无法导出 RIS"})
            else:
                result = literature_ris_export(ws)
                if result.get("ok"):
                    record_activity("导出 RIS 文库", "E",
                                    f"{result.get('records')} 条 → {result.get('path')}")
                self._json(result)
        elif path == "/api/plot/list":
            d = os.path.join(tempfile.gettempdir(), "ddj_plot_samples")
            files = sorted(os.listdir(d)) if os.path.isdir(d) else []
            files = [f for f in files if not f.endswith("_files")]
            self._json({"files": files[-24:]})
        elif path == "/api/plot/img":
            name = params.get("name", "")
            safe = os.path.basename(name)
            fp = os.path.join(tempfile.gettempdir(), "ddj_plot_samples", safe)
            if safe and os.path.isfile(fp):
                import base64 as _b64
                with open(fp, "rb") as f:
                    data = _b64.b64encode(f.read()[:2000000]).decode("ascii")
                self._json({"ok": True, "name": safe, "base64": data})
            else:
                self._json({"ok": False, "error": "not found"})
        elif path == "/api/literature/list":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace", "entries": []})
                return True
            self._json({"ok": True, "entries": literature_list(ws)})
        elif path == "/api/plot/figures":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace", "files": []})
                return True
            d = os.path.join(ws, "结果文件", "figures")
            files = []
            if os.path.isdir(d):
                thumbs = {}
                try:
                    import subprocess as _sp
                    import base64 as _b64
                    py = venv_python("ds-stats")
                    thumb_script = os.path.join(os.path.expanduser("~"), "ddj", "tools", "plot", "make_thumbs.py")
                    pngs = [os.path.join(d, f) for f in sorted(os.listdir(d)) if _re.search(r"\.(png|jpe?g|webp)$", f, _re.I)]
                    if os.path.isfile(py) and os.path.isfile(thumb_script) and pngs:
                        r = _sp.run([py, thumb_script] + pngs, capture_output=True, text=True, timeout=30)
                        try:
                            thumbs = json.loads(r.stdout or "{}")
                        except Exception:
                            thumbs = {}
                except Exception:
                    pass
                for f in sorted(os.listdir(d)):
                    if _re.search(r"\.(png|jpg|jpeg|webp|pdf|svg)$", f, _re.I):
                        p = os.path.join(d, f)
                        previewable = bool(_re.search(r"\.(png|jpg|jpeg|webp)$", f, _re.I))
                        files.append({"name": f, "path": p, "ext": os.path.splitext(f)[1][1:].upper(),
                                      "thumb": thumbs.get(p, "") if previewable else ""})
            self._json({"ok": True, "files": files})
        elif path == "/api/file/read":
            ws = _pipeline_workspace()
            rel = params.get("path", "")
            roots = []
            if ws:
                roots.append(os.path.realpath(ws))
            roots.append(os.path.realpath(KB_ROOT))
            target = os.path.realpath(rel) if os.path.isabs(rel) else ""
            allowed = any(target.startswith(r + os.sep) for r in roots) if target else False
            if not allowed or not os.path.isfile(target):
                self._json({"ok": False, "error": "path not allowed"})
                return True
            try:
                text = open(target, encoding="utf-8").read()
                # GET 处理器没有 body 变量 data —— 旧实现直接引用它，
                # 只要路径放行就抛 UnboundLocalError，KB 面板顶部因此一直报错。
                # 这里改为从 query 取来源，正文回 preview。
                self._json({"ok": True, "path": target,
                        "source": params.get("source", ""),
                        "sessionId": params.get("sessionId", ""),
                        "body": text[:200],
                        "content": text[:20000]})
            except Exception as e:
                self._json({"ok": False, "error": str(e)})
        else:
            return False
        return True

    def _get_kb(self, path, params):
        if path == "/api/kb":
            kb_dir = os.path.join(os.path.expanduser("~"), "ddj", "kb")
            digest = ""
            try:
                with open(os.path.join(kb_dir, "_digest.md"), encoding="utf-8") as f:
                    digest = f.read()[:6000]
            except Exception:
                pass
            index = ""
            try:
                with open(os.path.join(kb_dir, "index.json"), encoding="utf-8") as f:
                    index = f.read()[:30000]
            except Exception:
                pass
            self._json({"digest": digest, "index": index})
        elif path == "/api/kb/search":
            ws = _pipeline_workspace()
            entries = kb_search_entries(params.get("q", ""), params.get("type", "") or None,
                                        params.get("scope", "") or None, ws)
            self._json({"entries": entries[:100]})
        elif path == "/api/kb/project":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json({"ok": True, "lib": kb_list_project_library(ws), "project": project_name_for(ws)})
        else:
            return False
        return True

    def _get_handoff(self, path, params):
        if path == "/api/handoff":
            ws = _pipeline_workspace()
            self._json({"ok": True, "handoff": handoff_read(ws) if ws else {"exists": False}})
        else:
            return False
        return True

    def _get_audit(self, path, params):
        if path == "/api/audit/conclusions":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json(conclusions_audit(ws))
        elif path == "/api/audit/figures":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            # 默认不做 AI 语义审计（云端有费用/延迟）；显式 ai=1 才开启。
            ai_mode = params.get("ai", "0") not in ("0", "false", "no")
            self._json(audit_figures(ws, ai=ai_mode))
        elif path == "/api/audit/citations":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            # auto=1 lets the extension's routine refresh start a missing/stale
            # cross-database audit without a separate manual step.
            auto_mode = params.get("auto", "0") not in ("0", "false", "no")
            self._json(citation_status(ws, auto_start=auto_mode))
        else:
            return False
        return True

    def _get_notfound(self, path, params):
        self._json({
            "error": "Not found",
            "available_endpoints": [
                "GET  /", "GET  /api/status", "GET  /api/modules",
                "GET  /api/module/A  (A-F)", "GET  /api/keys",
                "GET  /api/inventory", "GET  /api/export/ris",
                "GET  /api/deepseek/balance",
                "GET  /api/activity-log?limit=20",
                "POST /api/set-context  {path:<project_dir>}",
                "POST /api/scan-workspace {path?:<project_dir>}",
                "GET  /api/pipeline/status",
                "POST /api/pipeline/advance",
                "POST /api/pipeline/rollback",
                "POST /api/pipeline/reopen",
                "POST /api/pipeline/reset",
                "POST /api/pipeline/clear",
                "POST /api/pipeline/add-step",
                "POST /api/pipeline/remove-step",
                "POST /api/pipeline/move-step",
                "POST /api/pipeline/update-step",
                "POST /api/rerun-check",
                "GET  /api/questions", "POST /api/questions/diverge|upsert|discuss|resolve",
                "GET  /api/conclusions", "POST /api/conclusions/upsert|trace|reconcile",
                "GET  /api/audit/citations|conclusions|figures",
                "GET  /api/mcp/check", "GET  /api/health", "GET  /api/capabilities"
            ]
        }, 404)
        return True

    def do_GET(self):
        if not self._request_allowed():
            return
        self._begin_request_context()
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        params = dict(urllib.parse.parse_qsl(parsed.query))
        for handler in (self._get_core, self._get_pipeline, self._get_runs, self._get_status, self._get_admin, self._get_research, self._get_content, self._get_kb, self._get_handoff, self._get_audit, lambda p, q: _handle_manuscript(self, p, q), self._get_notfound):
            try:
                if handler(path, params):
                    return
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True
                return
            except Exception as exc:  # 单个接口异常不应拖垮连接/线程
                try:
                    self._json({"ok": False, "error": "internal_error", "message": str(exc)}, 500)
                except (BrokenPipeError, ConnectionResetError):
                    self.close_connection = True
                except Exception:
                    pass
                return

    def _post_runs(self, path, params, data):
        if path == "/api/runs/submit":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            body = data if isinstance(data, dict) else {}
            self._json(submit_registered_run(ws, body.get("task_type"), body.get("input")))
        elif path == "/api/runs/cancel":
            ws = _pipeline_workspace()
            body = data if isinstance(data, dict) else {}
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json(cancel_registered_run(ws, body.get("run_id", "")))
        elif path == "/api/runs/retry":
            ws = _pipeline_workspace()
            body = data if isinstance(data, dict) else {}
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json(retry_registered_run(ws, body.get("run_id", "")))
        else:
            return False
        return True

    def _post_admin(self, path, params, data):
        if path == "/api/project/sync":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            body = data if isinstance(data, dict) else {}
            result = ddj_intake.project_sync(
                ws,
                do_ris=body.get("ris", True) is not False,
                do_manifest=body.get("manifest", True) is not False,
                do_digest=body.get("digest", True) is not False,
            )
            if result.get("ok"):
                record_activity("补登记项目产物", "F",
                                f"WS={os.path.basename(ws)} RIS+{result.get('ris', {}).get('added', 0)} "
                                f"manifest+{result.get('manifest', {}).get('added', 0)}")
            self._json(result)
            return True
        if path == "/api/open-finder":
            target = data.get("path") if isinstance(data, dict) else None
            if not target or not os.path.isdir(os.path.expanduser(target)):
                self._json({"status": "error", "message": f"Path not found: {target or ''}"}, 400)
                return True
            target = os.path.abspath(os.path.expanduser(target))
            try:
                open_path(target)
            except Exception as exc:
                self._json({"status": "error", "message": f"无法打开路径：{exc}"}, 500)
                return True
            self._json({"status": "ok", "path": target})
        elif path in ("/api/set-context", "/api/scan-workspace"):
            target = data.get("path") if isinstance(data, dict) else None
            target = target or params.get("path") or (_pipeline_workspace() if path == "/api/scan-workspace" else "")
            if not target or not os.path.isdir(os.path.expanduser(target)):
                self._json({"status": "error", "message": f"Path not found or invalid: {target or ''}"}, 400)
                return True
            target = os.path.abspath(os.path.expanduser(target))
            source = data.get("source", "") if isinstance(data, dict) else ""
            ALLOWED_WORKSPACE_SOURCES = {
                "watcher", "watcher-verify",
                "dashboard-refresh", "dashboard-force",
                "library-refresh", "global-refresh", "settings-bind",
            }
            if path == "/api/set-context" and source not in ALLOWED_WORKSPACE_SOURCES:
                # 旧版客户端（HMR 残留实例）会以 "verify"/"monitor"/空 source 反复切换工作区；
                # 只接受当前客户端的显式来源，避免多个实例互相拉扯。
                self._json({"status": "ok", "ignored": "unsupported_source"})
                return True
            _set_request_workspace(target)
            # 让宿主（/ddj-host 文件路由等无 cookie 调用方）也跟随当前项目；
            # 否则手稿库/文件浏览会落到进程启动时的默认工作区或直接 503。
            try:
                ddj_state.CONTEXT_PATH = target
            except Exception:
                pass
            # 2026-11-25：局域网移动门户已移除（移动端改走 ds-harness-remote），
            # 这里不再恢复 portal 进程。
            record_activity("手动扫描工作区" if path == "/api/scan-workspace" else f"切换工作区: {os.path.basename(target)}", "F", f"path={target}")
            # Opening/scanning a project auto-queues cross-database citation
            # verification when references exist and the report is missing or stale.
            try:
                citation_status(target, auto_start=True)
            except Exception:
                pass
            mod_f = check_project_progress(target)
            STATE["mod_f"] = {"items": mod_f, "pct": mod_f[0]["pct"] if mod_f else 0,
                              "cls": pct_class(mod_f[0]["pct"] if mod_f else 0),
                              "rows": "\n".join(item_row(i) for i in mod_f)}
            self._json({"status": "ok", "context_path": target, "project": mod_f[0] if mod_f else None})
        elif path == "/api/ext-tools/register":
            name = data.get("name") or ""
            if not name:
                self._json({"ok": False, "error": "missing_name"})
                return True
            tools = ext_tools_register(
                name, data.get("kind") or "mcp", data.get("desc") or "", data.get("url") or "",
                data.get("version") or "", data.get("input_schema"), data.get("output_schema"),
                data.get("permissions"), data.get("network_use") or "", data.get("timeout_seconds"),
                data.get("validation") or "",
            )
            self._json({"ok": True, "tools": tools})
        elif path == "/api/ext-tools/remove":
            name = data.get("name") or ""
            if not name:
                self._json({"ok": False, "error": "missing_name"})
                return True
            t = ext_tools_load()
            before = len(t.get("tools", []))
            t["tools"] = [x for x in t.get("tools", []) if x.get("name") != name]
            ext_tools_save(t)
            self._json({"ok": before != len(t.get("tools", [])), "tools": t["tools"]})
        elif path == "/api/backup/all":
            # 项目 + 知识库一键 git 备份（防数据全灭）
            ws = _pipeline_workspace()
            results = {}
            if ws:
                try:
                    ignore_p = os.path.join(ws, ".gitignore")
                    if not os.path.isfile(ignore_p):
                        open(ignore_p, "w", encoding="utf-8").write("原始数据/\n*.bam\n*.fastq\n*.raw\n.DS_Store\n")
                    for cmd in (["git", "-C", ws, "init", "-q"], ["git", "-C", ws, "add", "-A"],
                                ["git", "-C", ws, "commit", "-q", "-m", "ddj auto backup {}".format(time.strftime("%Y-%m-%d %H:%M"))]):
                        subprocess.run(cmd, capture_output=True)
                    results["project"] = "ok"
                except Exception as e:
                    results["project"] = "error: " + str(e)[:100]
            try:
                subprocess.run(["git", "-C", os.path.join(os.path.expanduser("~"), "ddj", "kb"), "init", "-q"], capture_output=True)
                subprocess.run(["git", "-C", os.path.join(os.path.expanduser("~"), "ddj", "kb"), "add", "-A"], capture_output=True)
                subprocess.run(["git", "-C", os.path.join(os.path.expanduser("~"), "ddj", "kb"), "commit", "-q", "-m", "kb backup {}".format(time.strftime("%Y-%m-%d %H:%M"))], capture_output=True)
                results["kb"] = "ok"
            except Exception as e:
                results["kb"] = "error: " + str(e)[:100]
            self._json({"ok": True, "results": results})
        elif path == "/api/preferences":
            key = data.get("key")
            if key:
                prefs = prefs_load()
                prefs[str(key)] = str(data.get("value") or "")
                prefs_save(prefs)
            self._json({"ok": True, "preferences": prefs_load()})
        elif path == "/api/scan":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            r = kb_enrich_workspace(ws)
            kb_regenerate_digest(ws)
            record_activity("扫描并丰富知识库", "K", f"papers={r['papersIngested']}")
            self._json({"ok": True, "result": r})
        else:
            return False
        return True

    def _post_audit(self, path, params, data):
        if path == "/api/stats/report":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json(stats_report(ws))
        elif path == "/api/audit/citations":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            # Explicit re-verification.  force=1 bypasses the 24h result cache;
            # a run already queued/running for this project is reused instead.
            queued = submit_registered_run(ws, 'citation_audit', {'force': data.get('force') is True})
            status = citation_status(ws, auto_start=False)
            status.update(queued=queued.get('run', {}).get('run_id'), existing=bool(queued.get('existing')))
            self._json(status)
        else:
            return False
        return True

    def _post_status(self, path, params, data):
        if path == "/api/rerun-check":
            run_self_check()
            record_activity("手动触发重检", "SYS", f"@ {STATE.get('timestamp','')}")
            self._json({"status": "complete", "timestamp": STATE.get("timestamp", ""),
                        "modules_checked": 6})
        elif path == "/api/mcp/check":
            full = (data or {}).get("fast", True) is False
            payload, code = _run_mcp_check(full)
            self._json(payload, code)
        else:
            return False
        return True

    def _post_research(self, path, params, data):
        if path == "/api/questions/diverge":
            ws = _pipeline_workspace()
            self._json(questions_diverge(ws, data.get("seed") or data.get("text")) if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/questions/upsert":
            ws = _pipeline_workspace()
            body = data.get("payload") if isinstance(data.get("payload"), dict) else data
            self._json(questions_upsert(ws, body, data.get("id"), data.get("expected_version"),
                                        data.get("object_status") or "draft") if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/questions/discuss":
            ws = _pipeline_workspace()
            self._json(questions_discuss(ws, data.get("id"), data.get("text"), data.get("by") or "user") if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/questions/resolve":
            ws = _pipeline_workspace()
            self._json(questions_resolve(ws, data.get("id"), data.get("evidence"), data.get("note") or "") if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/questions/reopen":
            ws = _pipeline_workspace()
            self._json(questions_reopen(ws, data.get("id"), data.get("reason") or "") if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/conclusions/upsert":
            ws = _pipeline_workspace()
            self._json(conclusions_upsert(ws, data.get("statement"), data.get("evidence"), data.get("id"), data.get("status") or "candidate") if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/conclusions/reconcile":
            ws = _pipeline_workspace()
            self._json(conclusions_reconcile(ws) if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/v1/research/objects/upsert":
            ws = _pipeline_workspace()
            self._json(research_upsert_object(ws, data.get("type"), data.get("payload"), data.get("id"), data.get("expected_version"), data.get("idempotency_key"), data.get("status") or "draft") if ws else {"ok": False, "error": "no_workspace"})
        elif path == "/api/v1/research/plans/create":
            ws = _pipeline_workspace()
            self._json(research_create_plan(ws, data.get("title"), data.get("cluster_id"), data.get("tasks"), data.get("rationale"), data.get("idempotency_key")) if ws else {"ok": False, "error": "no_workspace"})
        elif path in ('/api/v1/research/schedule/start', '/api/v1/research/schedule/cancel'):
            ws = _pipeline_workspace()
            self._json((schedule_start(ws, data.get('plan_id'), data.get('expected_version'), data.get('cloud_authorized') is True, data.get('task_digest')) if path.endswith('/start') else schedule_cancel(ws)) if ws else {'ok': False, 'error': 'no_workspace'})
        else:
            return False
        return True

    def _post_content(self, path, params, data):
        if path == "/api/plot/check":
            render = bool(data.get("render"))
            cmd = [sys.executable, os.path.join(os.path.expanduser("~"), "ddj", "tools", "ddj_plot_check.py")]
            if render:
                cmd.append("--render")
            try:
                proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300 if render else 120)
                out = (proc.stdout or "") + "\n" + (proc.stderr or "")
                self._json({"ok": proc.returncode == 0, "code": proc.returncode, "text": out[-16000:]})
            except Exception as e:
                self._json({"ok": False, "text": f"plot check failed: {e}"})
        elif path == "/api/plot/generate":
            ws = _pipeline_workspace()
            py = venv_python("ds-stats")
            script = os.path.join(os.path.expanduser("~"), "ddj", "tools", "plot", "plot_from_csv.py")
            csv = str(data.get("csv") or "").strip()
            if not csv or not os.path.isfile(csv):
                self._json({"ok": False, "msg": "CSV 文件不存在或未填写"})
                return True
            out_dir = str(data.get("outDir") or "").strip() or (os.path.join(ws, "结果文件", "figures") if ws else "")
            if not out_dir:
                self._json({"ok": False, "msg": "未确定输出目录（请先设置工作区）"})
                return True
            safe_name = _re.sub(r"[^\w.-]", "_", str(data.get("name") or "figure")).rstrip(".")
            ext = "pdf" if data.get("format") == "pdf" else "svg" if data.get("format") == "svg" else "png"
            out_path = os.path.join(out_dir, f"{safe_name}.{ext}")
            args = ["--csv", csv, "--type", str(data.get("type") or "scatter"), "--out", out_path,
                    "--width", str(data.get("width") or 3.5), "--height", str(data.get("height") or 2.6),
                    "--dpi", str(data.get("dpi") or 300), "--style", str(data.get("style") or "nature"),
                    "--palette", str(data.get("palette") or "viridis")]
            for k in ("x", "y", "group", "title"):
                if data.get(k):
                    args += [f"--{k}", str(data[k])]
            if not (os.path.isfile(py) and os.path.isfile(script)):
                self._json({"ok": False, "msg": "绘图引擎未安装（缺少 ~/ddj 或脚本）"})
                return True
            try:
                os.makedirs(out_dir, exist_ok=True)
                proc = subprocess.run([py, script] + args, capture_output=True, text=True, timeout=180)
                m = _re.search(r"PLOT_OK:\s*(.+)", proc.stdout or "")
                if m:
                    # 图片审计数据源记录：CSV 指纹 + 绘图参数 → audit_manifest.json
                    try:
                        mpath = os.path.join(out_dir, FIG_AUDIT_MANIFEST)
                        recs = {}
                        if os.path.isfile(mpath):
                            try:
                                loaded = json.load(open(mpath, encoding="utf-8"))
                                recs = loaded if isinstance(loaded, dict) else {}
                            except Exception:
                                pass
                        recs[f"{safe_name}.{ext}"] = {
                            "csv": csv, "csv_sha256": _img_sha256(csv),
                            "img_sha256": _img_sha256(out_path), "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                            "params": {k: data.get(k) for k in ("type", "x", "y", "group", "title", "style", "palette")},
                        }
                        json.dump(recs, open(mpath, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
                    except Exception:
                        pass
                    self._json({"ok": True, "path": m.group(1).strip(), "msg": "生成成功"})
                else:
                    fm = _re.search(r"PLOT_FAIL:\s*(.+)", (proc.stdout or "") + "\n" + (proc.stderr or ""))
                    self._json({"ok": False, "msg": fm.group(1).strip() if fm else ((proc.stderr or proc.stdout or "出图失败")[:300])})
            except Exception as e:
                self._json({"ok": False, "msg": str(e)[:300]})
        else:
            return False
        return True

    def _post_pipeline(self, path, params, data):
        if path == "/api/pipeline/set-mode":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            mode = data.get("mode")
            if mode not in ("soft", "hard"):
                self._json({"ok": False, "error": "bad_mode"})
                return True
            st = pipeline_load(ws)
            if not st:
                self._json({"ok": False, "error": "no_pipeline"})
                return True
            st["enforcement_mode"] = mode
            pipeline_save(ws, st)
            record_activity(f"约束模式 → {'硬约束' if mode == 'hard' else '软约束'}", "P", f"scenario={st.get('scenario','')}")
            self._json({"ok": True, "pipeline": st})
        elif path == "/api/radiomics/mode":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            body = data if isinstance(data, dict) else {}
            self._json(radiomics_set_mode(ws, bool(body.get("enabled"))))
        elif path == "/api/radiomics/scan":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json(radiomics_scan(ws))
        elif path == "/api/radiomics/extract":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            body = data if isinstance(data, dict) else {}
            self._json(radiomics_extract(ws, bool(body.get("force"))))
        elif path == "/api/pipeline/create":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            body = data if isinstance(data, dict) else {}
            description = body.get("description") or body.get("scenario_desc") or ""
            scenario = body.get("scenario") or ""
            project = body.get("project") or ""
            self._json(pipeline_create(ws, description, project or None, scenario or None,
                                       body.get("steps"), bool(body.get("strict"))))
        elif path == "/api/pipeline/set-scenario":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            body = data if isinstance(data, dict) else {}
            self._json(pipeline_set_scenario(ws, body.get("scenario") or body.get("template") or "",
                                             body.get("keep_done", True), body.get("steps")))
        elif path == "/api/pipeline/advance":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            expected = data.get("expected_version") if isinstance(data, dict) else None
            try:
                expected = int(expected) if expected is not None else None
            except (TypeError, ValueError):
                self._json({"ok": False, "error": "invalid_expected_version"}, 400)
                return True
            key = data.get("idempotency_key") if isinstance(data, dict) else None
            if key is not None and (not isinstance(key, str) or not key or len(key) > 128):
                self._json({"ok": False, "error": "invalid_idempotency_key"}, 400)
                return True
            self._json(pipeline_advance(ws, expected, key))
        elif path == "/api/pipeline/rollback":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json(pipeline_rollback(ws))
        elif path == "/api/pipeline/reopen":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            step_id = data.get("step_id") or params.get("step")
            if not step_id:
                self._json({"ok": False, "error": "missing_step_id"})
                return True
            self._json(pipeline_reopen(ws, step_id))
        elif path == "/api/pipeline/reset":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json(pipeline_reset(ws))
        elif path == "/api/pipeline/clear":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json(pipeline_clear(ws))
        elif path == "/api/pipeline/add-step":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            body = data if isinstance(data, dict) else {}
            self._json(pipeline_add_step(
                ws, body.get("after_id"), body.get("label", "新步骤"),
                body.get("module", "自定义"), body.get("allowed"), body.get("required_artifacts"), body.get("blocked_paths")))
        elif path == "/api/pipeline/remove-step":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            st = pipeline_load(ws)
            if st and st.get("enforcement_mode") == "hard":
                self._json({"ok": False, "error": "hard_locked", "message": "⛔ 硬约束模式禁止在线修改步骤"})
                return True
            self._json(pipeline_remove_step(ws, data.get("step_id", "") if isinstance(data, dict) else ""))
        elif path == "/api/pipeline/move-step":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            st = pipeline_load(ws)
            if st and st.get("enforcement_mode") == "hard":
                self._json({"ok": False, "error": "hard_locked", "message": "⛔ 硬约束模式禁止在线修改步骤"})
                return True
            self._json(pipeline_move_step(ws, data.get("step_id", "") if isinstance(data, dict) else "", data.get("direction", "up") if isinstance(data, dict) else "up"))
        elif path == "/api/pipeline/update-step":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            st = pipeline_load(ws)
            if st and st.get("enforcement_mode") == "hard":
                self._json({"ok": False, "error": "hard_locked", "message": "⛔ 硬约束模式禁止在线修改步骤"})
                return True
            body = data if isinstance(data, dict) else {}
            self._json(pipeline_update_step(ws, body.get("step_id", ""), body.get("patch", {}) or {}))
        else:
            return False
        return True

    def _post_kb(self, path, params, data):
        if path == "/api/kb/add":
            ws = _pipeline_workspace()
            entry_type = data.get("type") or "learning"
            title = data.get("title") or "未命名笔记"
            body = data.get("body") or ""
            scope = data.get("scope") or "project"
            if entry_type in ("audit", "review"):
                if not ws:
                    self._json({"ok": False, "error": "no_workspace"})
                    return True
                saved = kb_append_audit_review(ws, entry_type, title, body)
                kb_regenerate_digest(ws)
                self._json({"ok": True, "path": saved, "scope": "project"})
                return True
            subdir_map = {"paper": "papers", "data-dict": "data-dicts", "sop": "sop", "journal": "journals"}
            subdir = data.get("subdir") or subdir_map.get(entry_type, "learnings")
            if scope == "global" and not kb_is_global_writable({"type": entry_type, "title": title, "source": data.get("source", ""), "tags": data.get("tags") or []}):
                scope = "project"
            file_name = data.get("fileName") or f"{int(time.time() * 1000)}.md"
            saved = kb_upsert_entry_body(subdir, file_name, body, {
                "type": entry_type, "title": title, "source": data.get("source", "手动"),
                "tags": data.get("tags") or [], "project": project_name_for(ws) if ws and scope == "project" else None,
                "scope": scope}, ws)
            kb_regenerate_digest(ws)
            self._json({"ok": True, "path": saved, "scope": scope})
        elif path == "/api/kb/backup":
            kb_dir = os.path.join(os.path.expanduser("~"), "ddj", "kb")
            try:
                subprocess.run(["git", "-C", kb_dir, "init", "-q"], capture_output=True)
                subprocess.run(["git", "-C", kb_dir, "add", "-A"], capture_output=True)
                cp = subprocess.run(["git", "-C", kb_dir, "commit", "-q", "-m", "kb backup {}".format(time.strftime("%Y-%m-%d %H:%M"))], capture_output=True)
                changed = "backup" if cp.returncode == 0 else "no-changes"
                self._json({"ok": True, "status": changed})
            except Exception as e:
                self._json({"ok": False, "error": str(e)[:200]})
        elif path == "/api/kb/regenerate":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace", "message": "未绑定工作区，拒绝重写全局摘要"})
                return True
            kb_regenerate_digest(ws)
            self._json({"ok": True})
        else:
            return False
        return True

    def _post_handoff(self, path, params, data):
        if path == "/api/handoff/write":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            p = handoff_write(ws, data.get("content") or "")
            self._json({"ok": True, "path": p})
        elif path == "/api/handoff/clear":
            ws = _pipeline_workspace()
            if not ws:
                self._json({"ok": False, "error": "no_workspace"})
                return True
            self._json({"ok": handoff_clear(ws)})
        else:
            return False
        return True

    def _post_notfound(self, path, params, data):
        self._json({"error": "Not found"}, 404)
        return True

    def do_POST(self):
        if not self._request_allowed():
            return
        self._begin_request_context()
        try:
            content_length = int(self.headers.get("Content-Length", 0))
        except (TypeError, ValueError):
            self._json({"ok": False, "error": "invalid_content_length"}, 400)
            return
        # The API only accepts short JSON control messages.  Bound request
        # bodies so a malformed local client cannot exhaust the dashboard
        # process before JSON parsing.
        if content_length < 0 or content_length > 1_048_576:
            self._json({"ok": False, "error": "request_too_large"}, 413)
            return
        body = self.rfile.read(content_length) if content_length else b""
        try:
            data = json.loads(body) if body else {}
        except (ValueError, UnicodeError):
            self._json({"ok": False, "error": "invalid_json"}, 400)
            return
        if not isinstance(data, dict):
            self._json({"ok": False, "error": "json_object_required"}, 400)
            return

        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        params = dict(urllib.parse.parse_qsl(parsed.query))
        for handler in (self._post_runs, self._post_admin, self._post_audit, self._post_status, self._post_research, self._post_content, self._post_pipeline, self._post_kb, self._post_handoff, self._post_notfound):
            try:
                if handler(path, params, data):
                    return
            except (BrokenPipeError, ConnectionResetError):
                self.close_connection = True
                return
            except Exception as exc:
                try:
                    self._json({"ok": False, "error": "internal_error", "message": str(exc)}, 500)
                except (BrokenPipeError, ConnectionResetError):
                    self.close_connection = True
                except Exception:
                    pass
                return
