#!/usr/bin/env python3.12
"""叮咚鸡后端 · 扩展工具注册与能力快照域。"""

import json
import os
import shutil
import time
from pathlib import Path

import ddj_state
from ddj_common import atomic_write_json as _atomic_write_json
from ddj_kb import _kb_ensure_project_library, kb_regenerate_digest, kb_upsert_entry_body, project_name_for
from ddj_state import STATE, record_activity
from ddj_security import SECURITY as _SECURITY


EXT_TOOLS_FILE = os.path.expanduser("~/ddj/ext_tools.json")

def ext_tools_load():
    try:
        if os.path.exists(EXT_TOOLS_FILE):
            with open(EXT_TOOLS_FILE, encoding="utf-8") as fh:
                data = json.load(fh)
            for tool in data.get("tools", []):
                tool.setdefault("version", "unversioned")
                tool.setdefault("input_schema", {})
                tool.setdefault("output_schema", {})
                tool.setdefault("permissions", [])
                tool.setdefault("network_use", "unspecified")
                tool.setdefault("timeout_seconds", None)
                tool.setdefault("validation", "not_yet_verified")
                tool.setdefault("last_verified", None)
            return data
    except Exception:
        pass
    return {"tools": []}

def ext_tools_save(data):
    try:
        os.makedirs(os.path.dirname(EXT_TOOLS_FILE), exist_ok=True)
        _atomic_write_json(EXT_TOOLS_FILE, data)
    except Exception:
        pass

def ext_tools_register(name, kind="mcp", desc="", url="", version="", input_schema=None,
                       output_schema=None, permissions=None, network_use="", timeout_seconds=None,
                       validation=""):
    """Register a versioned tool contract, rather than an uncheckable name.

    The registry deliberately records what was declared separately from a
    successful invocation.  Callers may later set ``last_verified`` only
    after an execution task has produced its validation artifact.
    """
    data = ext_tools_load()
    tools = data["tools"]
    is_new = not any(t.get("name") == name for t in tools)
    if is_new:
        tools.append({
            "name": name,
            "kind": kind,
            "desc": desc,
            "url": url,
            "version": version or "unversioned",
            "input_schema": input_schema if isinstance(input_schema, dict) else {},
            "output_schema": output_schema if isinstance(output_schema, dict) else {},
            "permissions": permissions if isinstance(permissions, list) else [],
            "network_use": network_use or "unspecified",
            "timeout_seconds": timeout_seconds if isinstance(timeout_seconds, int) and timeout_seconds > 0 else None,
            "validation": validation or "not_yet_verified",
            "last_verified": None,
            "registered": time.strftime("%Y-%m-%d %H:%M:%S"),
        })
        ext_tools_save(data)
        record_activity(f"智能体注册扩展工具: {name}", "F", f"kind={kind}")
        _kb_record_tool(name, kind, desc, url)
    return data["tools"]

def _kb_record_tool(name, kind, desc, url):
    """注册扩展工具时，在全局知识库新增一条 learning 条目。"""
    try:
        kb_root = os.path.expanduser("~/ddj/kb")
        learn_dir = os.path.join(kb_root, "learnings")
        os.makedirs(learn_dir, exist_ok=True)
        stamp = time.strftime("%Y%m%d%H%M%S")
        title = f"扩展工具注册: {name}"
        safe = name.replace("/", "_").replace("\\", "_")
        body = f"# 🔌 扩展工具: {name}\n\n- 类型: {kind}\n- 说明: {desc}\n- 来源: {url}\n- 注册时间: {time.strftime('%Y-%m-%d %H:%M:%S')}\n\n> 由叮咚鸡智能体自动注册，可在「工具管理 → 扩展工具」查看。\n"
        fp = os.path.join(learn_dir, f"{stamp}_{safe}.md")
        with open(fp, "w", encoding="utf-8") as f:
            f.write(body)
        # 更新 index.json
        idx_path = os.path.join(kb_root, "index.json")
        idx = {"updated": time.strftime("%Y-%m-%dT%H:%M:%S"), "entries": []}
        if os.path.exists(idx_path):
            try:
                idx = json.load(open(idx_path, encoding="utf-8"))
            except Exception:
                pass
        idx.setdefault("entries", []).insert(0, {
            "type": "learning",
            "title": title,
            "source": "智能体扩展工具",
            "tags": ["ext-tool", kind, name],
            "path": fp,
            "mtime": int(time.time() * 1000),
            "scope": "global",
        })
        _atomic_write_json(idx_path, idx)
    except Exception:
        pass

def ext_tools_list():
    return ext_tools_load()["tools"]


def _probe_cli_tool(tool):
    """判定 kind=cli 的注册工具是否真的可调用（存在性探测，不执行）。

    2026-11-25 审计：ext_tools.json 有 24 条契约，validation 全是 not_yet_verified，
    其中 wps-cli 的二进制在本机根本不存在 —— 面板却一律显示为"已注册"。
    这里给出 available/probe 字段，让"注册"与"可调用"分开呈现。
    """
    name = str(tool.get("name") or "").strip()
    url = str(tool.get("url") or "").strip()
    candidates = []
    if url and not url.startswith(("http://", "https://")):
        head = url.split(" ")[0].strip()
        if head:
            candidates.append(os.path.expanduser(head))
    if name:
        candidates.append(name)
    for cand in candidates:
        if os.sep in cand:
            if os.path.isfile(cand) and os.access(cand, os.X_OK):
                return {"available": True, "probe": "file", "resolved": cand}
            continue
        found = shutil.which(cand)
        if found:
            return {"available": True, "probe": "which", "resolved": found}
        # 后端进程的 PATH 未必含 ~/.local/bin（面板进程就是这样），显式补查
        for base in (os.path.expanduser("~/.local/bin"), "/opt/homebrew/bin", "/usr/local/bin"):
            guess = os.path.join(base, cand)
            if os.path.isfile(guess) and os.access(guess, os.X_OK):
                return {"available": True, "probe": "known_dir", "resolved": guess}
    return {"available": False, "probe": "not_found",
            "probe_detail": f"未找到可执行文件：{name or '?'}（url={url or '空'}）"}


def _probe_skill_tool(tool):
    """判定 kind=skill 的注册项是否真有对应技能目录（有 SKILL.md 才算）。"""
    name = str(tool.get("name") or "").strip()
    url = str(tool.get("url") or "").strip()
    root = os.path.expanduser("~/ddj/skills")
    candidates = []
    if url and not url.startswith(("http://", "https://")):
        candidates.append(os.path.expanduser(url))
    if name:
        candidates.append(os.path.join(root, name))
        candidates.append(os.path.join(root, name.replace("_", "-")))
        # 注册名与目录名常不一致（clinical-trial-protocol vs *-skill、
        # instrument-data-allotrope vs instrument-data-to-allotrope），做一次归一化匹配
        def _norm(s):
            return "".join(ch for ch in str(s).lower() if ch.isalnum())
        want = _norm(name)
        try:
            for entry in sorted(os.listdir(root)):
                entry_path = os.path.join(root, entry)
                if not os.path.isdir(entry_path):
                    continue
                norm_entry = _norm(entry)
                if (norm_entry == want or norm_entry == want + "skill" or want == norm_entry + "skill"
                        or (len(want) >= 12 and (want in norm_entry or norm_entry in want))):
                    candidates.append(entry_path)
        except OSError:
            pass
    for cand in candidates:
        skill_md = cand if cand.endswith("SKILL.md") else os.path.join(cand, "SKILL.md")
        if os.path.isfile(skill_md):
            return {"available": True, "probe": "skill_md", "resolved": skill_md}
    return {"available": False, "probe": "skill_missing",
            "probe_detail": f"未找到 SKILL.md：~/ddj/skills/{name}（url={url or '空'}）"}


def ext_tools_with_availability():
    """注册工具清单 + 可调用性探测（cli 才探测；mcp/其它返回 None=不适用）。"""
    out = []
    for tool in ext_tools_list():
        item = dict(tool)
        kind = str(tool.get("kind") or "").lower()
        if kind == "cli":
            item.update(_probe_cli_tool(tool))
        elif kind == "skill":
            item.update(_probe_skill_tool(tool))
        else:
            item.setdefault("available", None)
        out.append(item)
    return out


def capability_snapshot():
    """Report host integration by evidence level; discovery is not execution.

    2026-11-25 审计修复：原实现只有 4 条且全是 Codex/VSCode 口径，对 DSH 时代
    （preset / MCP / 浏览器 / 远程 / 移动端）零覆盖。现按"能拿到的真实证据"补齐，
    并显式把旧口径标为 legacy —— 不假装 DSH 条目已做过调用验证。
    """
    home = Path.home()
    extension = home / ".vscode" / "extensions" / "DingdongChilk.dingdongji-2.4.0"
    codex_skills = home / ".codex" / "skills"
    dsh_desktop_pkg = home / ".dsh" / "profiles" / "desktop" / "package.json"
    mcp_json = home / "ddj" / ".mcp.json"
    ego_bin = home / ".local" / "bin" / "ego-browser"
    dashboard_live = ddj_state.STARTUP_COMPLETE or ddj_state.STARTUP_TIME is not None

    def _json(path):
        try:
            with open(path, encoding="utf-8") as fh:
                return json.load(fh)
        except Exception:  # noqa: BLE001
            return None

    desktop = _json(dsh_desktop_pkg) or {}
    bundles = list(((desktop.get("dsh") or {}).get("profile") or {}).get("bundles") or [])
    ddj_bundles = [b for b in bundles if "ddj" in str(b).lower()]
    remote_bundle = next((b for b in bundles if "remote" in str(b).lower()), None)
    mcp_servers = list((_json(mcp_json) or {}).get("mcpServers") or {})
    tools = ext_tools_list()
    cli_tools = [x for x in tools if str(x.get("kind") or "").lower() == "cli"]
    cli_probed = [_probe_cli_tool(x) for x in cli_tools]
    cli_available = sum(1 for x in cli_probed if x.get("available"))

    caps = [
        {"id": "dashboard_control_plane", "host": "local",
         "level": "available" if dashboard_live else "unknown",
         "evidence": "bound local dashboard process" if dashboard_live else "dashboard not started"},
        {"id": "dsh_desktop_profile", "host": "dsh",
         "level": "configured" if ddj_bundles else "unknown",
         "evidence": f"desktop bundles: {', '.join(ddj_bundles)}" if ddj_bundles else f"{dsh_desktop_pkg} 未见 ddj bundle"},
        {"id": "mcp_runtime", "host": "ddj",
         "level": "configured" if mcp_servers else "unknown",
         "evidence": f"{len(mcp_servers)} 台已在 ~/ddj/.mcp.json 声明：{', '.join(mcp_servers)}；"
                     "是否真的连通需 GET /api/mcp/check 或 `ddj mcp-check`（握手≠可用）"},
        {"id": "browser_ego_lite", "host": "local",
         "level": "configured" if ego_bin.exists() else "unknown",
         "evidence": str(ego_bin) if ego_bin.exists() else "ego-browser CLI 未安装"},
        {"id": "remote_access", "host": "dsh",
         "level": "configured" if remote_bundle else "unknown",
         "evidence": f"bundle: {remote_bundle}" if remote_bundle else "desktop profile 未装远程访问 bundle"},
        {"id": "mobile_via_remote", "host": "dsh",
         "level": "configured" if remote_bundle else "unknown",
         "evidence": ("手机访问统一走 ds-harness-remote（P2P 远程），远端即完整工作台；"
                      "局域网门户、QQ 桥与 ddj-go 精简面板已于 2026-11-25 退役")
                     if remote_bundle else "未安装远程访问 bundle"},
        {"id": "registered_tools", "host": "ddj", "level": "configured" if tools else "unknown",
         "evidence": f"{len(tools)} 条注册契约；CLI 类可执行探测 {cli_available}/{len(cli_tools)} 通过"},
        {"id": "codex_vscode_adapter", "host": "codex_legacy",
         "level": "configured" if extension.exists() else "unknown",
         "evidence": str(extension) if extension.exists() else "extension path not found"},
        {"id": "codex_skills", "host": "codex_legacy",
         "level": "discovered" if codex_skills.is_dir() else "unknown",
         "evidence": str(codex_skills) if codex_skills.is_dir() else "skills directory not found"},
    ]
    return {
        "ok": True,
        "captured_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "levels": ["unknown", "discovered", "configured", "invocation_verified", "available"],
        "capabilities": caps,
        "note": ("configured/discovered 只表示「声明/发现」，不代表调用成功；"
                 "MCP 与浏览器是否真的握手请用 /api/mcp/check 与 ego_browser_run 验证。"),
    }


