#!/usr/bin/env python3.12
"""叮咚鸡后端 · 交接班与偏好设置域。

交接班：读取/写入/刷新快照/标记已处理（含审计状态摘要）；
偏好：~/.ddj/preferences.json 读写。
依赖 ddj_common（原子写/文件名）、ddj_store（管线状态）、ddj_kb、ddj_audit。
"""

import json
import os
import time

from ddj_common import HANDOFF_FILENAME, PREFERENCES_PATH, atomic_write_json as _atomic_write_json, atomic_write_text as _atomic_write_text
from ddj_audit import step_completion_check, validate_reproducibility, verify_manifest_chain
from ddj_kb import kb_regenerate_digest, kb_upsert_entry_body, project_name_for
from ddj_store import pipeline_load


# ── 交接班（handoff）──
def handoff_read(ws):
    p = os.path.join(ws, "工程文件", HANDOFF_FILENAME)
    if not os.path.isfile(p):
        return {"exists": False, "path": p}
    meta = {}
    try:
        text = open(p, encoding="utf-8").read()
        m = _re.search(r"<!-- handoff:(\{.*?\}) -->", text, _re.S)
        if m:
            meta = json.loads(m.group(1))
    except Exception:
        pass
    return {"exists": True, "path": p, "meta": meta, "updated": meta.get("lastHandoffAt", "")}


def _handoff_ensure_template(ws):
    tpl_p = os.path.join(ws, "工程文件", "交接班模板.md")
    if os.path.isfile(tpl_p):
        return tpl_p
    os.makedirs(os.path.dirname(tpl_p), exist_ok=True)
    tpl = """# 🔄 交接班模板

> 暂停项目时由叮咚鸡自动填充管线状态；本节为人工填写指引。

## 一、交接内容
- 已完成：
- 当前待办：
- 遗留问题：

## 二、管线状态（自动）

## 三、待办计划（自动）

## 四、后续计划（自动）

## 五、下一步行动

## 六、知识库指针
- 全局库：~/ddj/kb/_digest.md
- 项目库：工程文件/kb/
"""
    open(tpl_p, "w", encoding="utf-8").write(tpl)
    return tpl_p


def _handoff_summarize_work(ws):
    """工作痕迹自动总结（移植 summarizeWork 核心）。"""
    lines = []
    lit_dir = os.path.join(ws, "结果文件", "literature")
    if os.path.isdir(lit_dir):
        log = os.path.join(lit_dir, "search_log.md")
        if os.path.isfile(log):
            try:
                rows = _re.findall(r"^\|\s*\d+\s*\|.*\|$", open(log, encoding="utf-8").read(), _re.M)[:6]
                if rows:
                    lines.append("检索动作（search_log）：" + "; ".join(r.strip() for r in rows[:6]))
            except Exception:
                pass
        try:
            n = sum(1 for n in os.listdir(lit_dir) if n.lower().endswith(".ris"))
            if n:
                lines.append(f"文献库：{n} 篇（RIS）")
        except Exception:
            pass
    for sub in ("tables", "figures", "data"):
        d = os.path.join(ws, "结果文件", sub)
        if os.path.isdir(d):
            try:
                recent = sorted(os.listdir(d), key=lambda n: os.path.getmtime(os.path.join(d, n)), reverse=True)[:5]
                if recent:
                    lines.append(f"{sub} 产出：{'、'.join(recent)}")
            except Exception:
                pass
    try:
        scripts = []
        for root, _dirs, files in os.walk(os.path.join(ws, "工程文件")):
            for n in files:
                if n.endswith((".py", ".R")) and n not in ("dashboard_server.py", "ddj.py", "ddj_mcp_check.py", "ddj_plot_check.py", "r_plot_check.R"):
                    scripts.append(n)
        scripts = sorted(scripts, key=lambda n: os.path.getmtime(os.path.join(root, n)), reverse=True)[:6] if scripts else []
        if scripts:
            lines.append("本窗口脚本：" + "、".join(scripts))
    except Exception:
        pass
    return lines


def _handoff_audit_status(ws):
    lines = []
    chain = verify_manifest_chain(ws)
    lines.append("指纹哈希链：" + ("✅ " + chain["message"] if chain["ok"] else "⚠️ " + chain["message"]))
    st = pipeline_load(ws)
    cur = next((s for s in (st or {}).get("steps", []) if s["id"] == (st or {}).get("current_step")), None)
    repro = validate_reproducibility(ws, cur)
    if repro and repro["warnings"]:
        lines.append("可复现性：" + "；".join(repro["warnings"]))
    if os.path.isfile(os.path.join(ws, "结果文件", "literature", "prisma_flow_data.csv")):
        lines.append("PRISMA 流程数据：已生成")
    return lines


def handoff_write(ws, content):
    _handoff_ensure_template(ws)
    state = pipeline_load(ws)
    p = os.path.join(ws, "工程文件", HANDOFF_FILENAME)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    cur = next((s for s in (state or {}).get("steps", []) if s["id"] == (state or {}).get("current_step")), None)
    gate = step_completion_check(ws, state) if state else None
    n = 1
    old_meta = {}
    if os.path.isfile(p):
        try:
            text = open(p, encoding="utf-8").read()
            m = _re.search(r"<!-- handoff:(\{.*?\}) -->", text, _re.S)
            if m:
                old_meta = json.loads(m.group(1))
                n = int(old_meta.get("handoffCount", 0)) + 1
        except Exception:
            pass
    meta = {
        "createdAt": old_meta.get("createdAt") or time.strftime("%Y-%m-%dT%H:%M:%S"),
        "scenario": (state or {}).get("scenario", ""),
        "currentStep": (state or {}).get("current_step", ""),
        "nextStep": cur.get("next", "") if cur else "",
        "missingArtifacts": (gate or {}).get("missing", []),
        "plan": [{"label": s.get("label", ""), "status": s.get("status", "")} for s in (state or {}).get("steps", [])],
        "upcoming": [s.get("label", "") for s in (state or {}).get("steps", []) if s.get("status") in ("pending", "stale")][:6],
        "processed": False,
        "handoffCount": n,
        "lastHandoffAt": time.strftime("%Y-%m-%d %H:%M"),
        "lastHandoffContent": (content or "")[:200],
    }
    stamp = time.strftime("%Y-%m-%d %H:%M")
    work = _handoff_summarize_work(ws)
    audit_lines = _handoff_audit_status(ws)
    entry = "### 📋 交接 #{} · {}\n\n".format(n, stamp)
    if work:
        entry += "**自动工作总结**\n" + "\n".join("- " + w for w in work) + "\n\n"
    if audit_lines:
        entry += "**审计状态**\n" + "\n".join("- " + a for a in audit_lines) + "\n\n"
    entry += "**交接说明**\n" + (content or "（未填写具体交接内容，以管线状态快照为准）") + "\n\n"
    entry += "**管线快照**\n" + ("- 场景: {} | 当前: {} | 下一步: {}".format((state or {}).get("scenario", ""), cur.get("label", "") if cur else "", cur.get("next", "") if cur else "")) + "\n"
    header = "<!-- handoff:{} -->\n# 🔄 交接班 — 叮咚鸡项目协同档案\n\n> 由叮咚鸡生成：交接内容 + 管线快照，供下一位 Claude 接手。\n\n".format(json.dumps(meta, ensure_ascii=False))
    if os.path.isfile(p) and old_meta:
        text = open(p, encoding="utf-8").read()
        text = _re.sub(r"<!-- handoff:\{.*?\} -->", "<!-- handoff:{} -->".format(json.dumps(meta, ensure_ascii=False)), text, count=1, flags=_re.S)
        _atomic_write_text(p, text.rstrip() + "\n\n" + entry)
    else:
        _atomic_write_text(p, header + entry)
    # 交接痕迹沉淀（recordHandoffTrace + regenerateDigest）
    try:
        kb_upsert_entry_body("memory", "handoff_{}.md".format(int(time.time())), "\n".join(work) if work else content or "",
                             {"type": "handoff_trace", "title": "交接 #{}：{}".format(n, (content or "")[:40]),
                              "source": "交接班", "tags": ["handoff"], "project": project_name_for(ws), "scope": "project"}, ws)
        kb_regenerate_digest(ws)
    except Exception:
        pass
    return p


def handoff_refresh_snapshot(ws):
    """推进后刷新文件头 meta（refreshHandoffSnapshot），正文不动。"""
    p = os.path.join(ws, "工程文件", HANDOFF_FILENAME)
    if not os.path.isfile(p):
        return False
    try:
        text = open(p, encoding="utf-8").read()
        m = _re.search(r"<!-- handoff:(\{.*?\}) -->", text, _re.S)
        if not m:
            return False
        meta = json.loads(m.group(1))
        state = pipeline_load(ws)
        cur = next((s for s in (state or {}).get("steps", []) if s["id"] == (state or {}).get("current_step")), None)
        gate = step_completion_check(ws, state) if state else None
        meta["scenario"] = (state or {}).get("scenario", "")
        meta["currentStep"] = (state or {}).get("current_step", "")
        meta["nextStep"] = cur.get("next", "") if cur else ""
        meta["missingArtifacts"] = (gate or {}).get("missing", [])
        meta["plan"] = [{"label": s.get("label", ""), "status": s.get("status", "")} for s in (state or {}).get("steps", [])]
        meta["upcoming"] = [s.get("label", "") for s in (state or {}).get("steps", []) if s.get("status") in ("pending", "stale")][:6]
        text = _re.sub(r"<!-- handoff:\{.*?\} -->", "<!-- handoff:{} -->".format(json.dumps(meta, ensure_ascii=False)), text, count=1, flags=_re.S)
        _atomic_write_text(p, text)
        return True
    except Exception:
        return False


def handoff_clear(ws):
    p = os.path.join(ws, "工程文件", HANDOFF_FILENAME)
    if not os.path.isfile(p):
        return False
    try:
        text = open(p, encoding="utf-8").read()
        m = _re.search(r"<!-- handoff:(\{.*?\}) -->", text, _re.S)
        if m:
            meta = json.loads(m.group(1))
            meta["processed"] = True
            meta["processedAt"] = time.strftime("%Y-%m-%d %H:%M")
            text = _re.sub(r"<!-- handoff:\{.*?\} -->", "<!-- handoff:{} -->".format(json.dumps(meta, ensure_ascii=False)), text, count=1, flags=_re.S)
            _atomic_write_text(p, text)
            return True
    except Exception:
        pass
    return False


# ── 偏好设置 ──
def prefs_load():
    try:
        d = json.load(open(PREFERENCES_PATH, encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def prefs_save(prefs):
    try:
        _atomic_write_json(PREFERENCES_PATH, prefs)
    except Exception:
        pass
