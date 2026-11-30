#!/usr/bin/env python3.12
"""叮咚鸡后端 · 知识库域（两级库：全局 ~/ddj/kb + 项目 工程文件/kb）。

包含条目写入/索引/摘要、项目资料库、RIS 查找/解析/摄取。kb_enrich_workspace 依赖
主模块的其它扫描能力，仍留在 dashboard_server.py。
"""

import hashlib as _hl
import json
import os
import re as _re
import time

from ddj_common import (
    HANDOFF_FILENAME,
    KB_ROOT,
    KB_SUBDIRS,
    PROJECT_AUDIT_FILE,
    PROJECT_REVIEW_FILE,
    _PERSISTENCE_LOCK,
    atomic_write_json as _atomic_write_json,
    atomic_write_text as _atomic_write_text,
)


def project_name_for(ws):
    try:
        mp = os.path.join(ws, "工程文件", "00_bus_manifest.json")
        if os.path.isfile(mp):
            m = json.load(open(mp, encoding="utf-8"))
            if m.get("project"):
                return m["project"]
    except Exception:
        pass
    return os.path.basename(ws)


# ── 知识库（KB）──
def _project_kb_root(ws):
    return os.path.join(ws, "工程文件", "kb")


def _find_ris_files(ws):
    """全项目递归收集 *.ris（结果文件 + 工程文件 下任意位置，去重）。"""
    found = []
    seen = set()
    for base in ("结果文件", "工程文件"):
        d = os.path.join(ws, base)
        if os.path.isdir(d):
            for root, _dirs, files in os.walk(d):
                for n in files:
                    if n.lower().endswith(".ris"):
                        p = os.path.join(root, n)
                        if p not in seen:
                            seen.add(p)
                            found.append(p)
    return found


def _kb_entry_belongs_to_project(entry, project_name, project_root):
    """Match declared project entries exactly; use paths only for legacy records."""
    if entry.get("scope") != "project":
        return False
    declared = str(entry.get("project") or "")
    if declared:
        return bool(project_name) and declared == project_name
    root = os.path.abspath(project_root) if project_root else ""
    item_path = os.path.abspath(str(entry.get("path") or "")) if entry.get("path") else ""
    return bool(root and item_path and (item_path == root or item_path.startswith(root + os.sep)))


def _kb_scope_dir(ws, scope, subdir):
    if scope == "project" and ws:
        return os.path.join(_project_kb_root(ws), subdir)
    return os.path.join(KB_ROOT, subdir)


def kb_is_global_writable(meta):
    hay = " ".join(str(x) for x in [meta.get("type"), meta.get("title"), meta.get("source")] + list(meta.get("tags") or []) if x)
    if meta.get("type") == "lesson":
        return True
    if _re.search(r"扩展工具|ext-tool|智能体扩展|工具注册", hay, _re.I):
        return True
    return False


def kb_ensure():
    for d in KB_SUBDIRS:
        os.makedirs(os.path.join(KB_ROOT, d), exist_ok=True)
    p = os.path.join(KB_ROOT, "index.json")
    if not os.path.isfile(p):
        _atomic_write_json(p, {"updated": time.strftime("%Y-%m-%dT%H:%M:%S"), "entries": []})


def kb_read_index():
    kb_ensure()
    try:
        with open(os.path.join(KB_ROOT, "index.json"), encoding="utf-8") as fh:
            d = json.load(fh)
        entries = d.get("entries") if isinstance(d.get("entries"), list) else []
        return {"updated": d.get("updated", ""), "entries": entries}
    except Exception:
        return {"updated": "", "entries": []}


def kb_write_index(index):
    _atomic_write_json(os.path.join(KB_ROOT, "index.json"), index)


def kb_add_entry(entry):
    full = dict(entry)
    full.setdefault("scope", "global")
    full["mtime"] = int(time.time() * 1000)
    # Keep read-modify-write together; atomic replacement alone cannot prevent
    # one simultaneous request from silently dropping another new KB entry.
    with _PERSISTENCE_LOCK:
        index = kb_read_index()
        index["entries"] = [e for e in index["entries"] if e.get("path") != full.get("path")]
        index["entries"].insert(0, full)
        index["updated"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        kb_write_index(index)
    return full


def kb_upsert_entry_body(subdir, file_name, body, meta, ws=None):
    kb_ensure()
    scope = meta.get("scope") or "global"
    d = _kb_scope_dir(ws, scope, subdir)
    file_p = os.path.join(d, file_name)
    os.makedirs(d, exist_ok=True)
    _atomic_write_text(file_p, body)
    meta = dict(meta)
    meta["scope"] = scope
    meta["path"] = file_p
    kb_add_entry(meta)
    return file_p


# 检索同义词扩展（中英/简称→全称），缓解子串匹配盲区
_SYNONYMS = {
    "meta": "meta analysis 荟萃分析 系统评价 meta-analysis",
    "meta-analysis": "meta 荟萃分析 meta-analysis",
    "荟萃": "meta meta-analysis 系统评价",
    "偏倚": "bias risk of bias 风险",
    "bias": "偏倚 risk of bias",
    "pico": "population intervention comparison outcome 人群 干预 对照",
    "prisma": "系统评价 检索策略 prisma flow",
    "生存": "survival km kaplan-meier cox",
    "survival": "生存 km kaplan",
    "富集": "enrichment go kegg gsea",
    "enrichment": "富集 go kegg gsea",
    "单细胞": "single-cell scrna scanpy seurat",
    "single-cell": "单细胞 scrna scanpy seurat",
}


def kb_search_entries(query, type_, scope, ws):
    index = kb_read_index()
    q = (query or "").lower().strip()
    # 同义词扩展：原词 + 同义词表中的匹配项（中英混合场景提升召回）
    q_terms = [q]
    if q:
        for k, v in _SYNONYMS.items():
            if k in q:
                q_terms.append(v)
    q_all = " ".join(t for t in q_terms if t)
    proj_name = project_name_for(ws) if scope == "project" and ws else ""
    proj_root = _project_kb_root(ws) if ws else ""
    out = []
    for e in index["entries"]:
        if type_ and e.get("type") != type_:
            continue
        if scope and e.get("scope") != scope:
            continue
        if e.get("scope") == "project" and proj_name:
            if e.get("project") and e.get("project") != proj_name:
                continue
            if not e.get("project") and proj_root and not str(e.get("path", "")).startswith(proj_root):
                continue
        if q:
            hay = "{} {} {}".format(e.get("title", ""), " ".join(e.get("tags") or []), e.get("source", "")).lower()
            if not any(t in hay for t in q_all.split()):
                continue
        out.append(e)
    out.sort(key=lambda e: e.get("mtime", 0), reverse=True)
    return out


def kb_regenerate_digest(ws=None):
    kb_ensure()
    index = kb_read_index()
    proj_name = project_name_for(ws) if ws else ""
    proj_root = _project_kb_root(ws) if ws else ""
    entries = index["entries"]
    global_entries = [e for e in entries if e.get("scope") != "project"]
    proj_entries = [e for e in entries if _kb_entry_belongs_to_project(e, proj_name, proj_root)] if ws else []
    lines = ["# 🧠 叮咚鸡跨窗口记忆", "", "> 更新: {} | 全局: {} | 项目: {}".format(time.strftime("%Y-%m-%d %H:%M"), len(global_entries), len(proj_entries)), "> 阅读顺序：先全局库 → 再交接班 → 最后项目库", ""]
    lessons = [e for e in entries if e.get("scope") == "global" and e.get("type") == "lesson"][:5]
    if lessons:
        lines.append("## 💡 【全局教训】（跨项目复用）")
        for l in lessons:
            lines.append("- 💡 {}".format(l.get("title", "")))
        lines.append("")
    traces = sorted([e for e in proj_entries if e.get("type") == "handoff_trace"], key=lambda e: e.get("mtime", 0), reverse=True)[:3]
    if traces:
        lines.append("## 🔄 最近交接痕迹")
        for t in traces:
            lines.append("- 🔄 {}".format(t.get("title", "")))
        lines.append("")
    mems = sorted([e for e in proj_entries if e.get("type") == "project_memory"], key=lambda e: e.get("mtime", 0), reverse=True)[:5]
    if mems:
        lines.append("## 🧠 【{}】近期工作记忆".format(proj_name or "项目"))
        for mm in mems:
            preview = ""
            try:
                with open(mm.get("path", ""), encoding="utf-8") as fh:
                    body = fh.read()
                preview = " ".join(l for l in body.split("\n") if l and not l.startswith("#") and not l.startswith(">"))[:100]
            except Exception:
                pass
            lines.append("- {}{}".format(mm.get("title", ""), "：{}…".format(preview) if preview else ""))
        lines.append("")
    learn = sorted([e for e in proj_entries if e.get("type") == "learning"], key=lambda e: e.get("mtime", 0), reverse=True)[:5]
    if learn:
        lines.append("## 📁 【{}】维护记录与笔记".format(proj_name or "项目"))
        for l in learn:
            lines.append("- 🔧 {}".format(l.get("title", "")))
        lines.append("")
    sops = [e for e in global_entries if e.get("type") == "sop"][:4]
    if sops:
        lines.append("## 📐 全局 SOP / 经验")
        for s in sops:
            lines.append("- 📐 {}".format(s.get("title", "")))
        lines.append("")
    _atomic_write_text(os.path.join(KB_ROOT, "_digest.md"), "\n".join(lines))


def _kb_ensure_project_library(ws):
    proj_kb = _project_kb_root(ws)
    for sub in KB_SUBDIRS:
        os.makedirs(os.path.join(proj_kb, sub), exist_ok=True)
    audit_p = os.path.join(proj_kb, PROJECT_AUDIT_FILE)
    review_p = os.path.join(proj_kb, PROJECT_REVIEW_FILE)
    if not os.path.isfile(audit_p):
        open(audit_p, "w", encoding="utf-8").write("# 📋 审计记录\n\n> 由叮咚鸡自动追加：偏倚风险、审计告警、审稿意见等。\n\n")
    if not os.path.isfile(review_p):
        open(review_p, "w", encoding="utf-8").write("# 💬 审稿意见\n\n> 由叮咚鸡自动追加：期刊审稿意见与处理记录。\n\n")


def kb_append_audit_review(ws, kind, title, body):
    _kb_ensure_project_library(ws)
    file_name = PROJECT_AUDIT_FILE if kind == "audit" else PROJECT_REVIEW_FILE
    file_p = os.path.join(_project_kb_root(ws), file_name)
    stamp = time.strftime("%Y-%m-%d %H:%M")
    with open(file_p, "a", encoding="utf-8") as f:
        f.write("### {} · {}\n{}\n\n".format(stamp, title, body))
    kb_add_entry({"type": "audit" if kind == "audit" else "review", "title": title, "source": "手动",
                  "tags": ["audit"] if kind == "audit" else ["review"], "project": project_name_for(ws),
                  "scope": "project", "path": file_p})
    return file_p


def kb_list_project_library(ws):
    _kb_ensure_project_library(ws)
    proj_kb = _project_kb_root(ws)
    out = {}
    for sub in KB_SUBDIRS:
        d = os.path.join(proj_kb, sub)
        items = []
        if os.path.isdir(d):
            for n in sorted(os.listdir(d)):
                if n.endswith(".md"):
                    items.append({"name": n, "path": os.path.join(d, n)})
        out[sub] = items
    out["audit"] = [{"name": PROJECT_AUDIT_FILE, "path": os.path.join(proj_kb, PROJECT_AUDIT_FILE)}]
    out["review"] = [{"name": PROJECT_REVIEW_FILE, "path": os.path.join(proj_kb, PROJECT_REVIEW_FILE)}]
    lit_dir = os.path.join(ws, "结果文件", "literature")
    ris_files = []
    search_logs = []
    for p in _find_ris_files(ws):
        ris_files.append({"name": os.path.basename(p), "path": p, "kind": "ris"})
    if os.path.isdir(lit_dir):
        for n in sorted(os.listdir(lit_dir)):
            p = os.path.join(lit_dir, n)
            if n == "search_log.md" or n.startswith("search_log"):
                search_logs.append({"name": n, "path": p, "kind": "search-log"})
    out["risFiles"] = ris_files
    out["searchLogs"] = search_logs
    return out


def _kb_parse_ris(text):
    records = []
    cur = None
    for line in text.splitlines():
        m = _re.match(r"^([A-Z0-9]{2})\s{2}-\s?(.*)$", line)
        if not m:
            continue
        tag, val = m.group(1), m.group(2)
        if tag == "ER":
            if cur:
                records.append(cur)
            cur = None
            continue
        if tag == "TY":
            cur = {"TY": val}
            continue
        if cur is None:
            continue
        if tag in ("T1", "TI"):
            cur["T1"] = (cur.get("T1", "") + " " + val).strip()
        elif tag in ("AU", "A1"):
            cur.setdefault("AU", []).append(val)
        elif tag == "PY":
            cur["PY"] = val
        elif tag in ("JF", "JO", "T2"):
            cur["JF"] = val
        elif tag == "DO":
            cur["DO"] = val
        elif tag == "AN":
            cur["AN"] = val
        elif tag in ("AB", "N2"):
            cur["AB"] = (cur.get("AB", "") + " " + val).strip()
    if cur:
        records.append(cur)
    return records


def kb_ingest_ris(ris_path, project, ws):
    if not os.path.isfile(ris_path):
        return 0
    records = _kb_parse_ris(open(ris_path, encoding="utf-8").read())
    added = 0
    # 去重（#19）：标题或 DOI 已入库的文献跳过（双键，避免同名不同文献误去重）
    existing_titles = {e.get("title", "") for e in kb_read_index()["entries"] if e.get("type") == "paper"}
    existing_dois = {str(e.get("doi", "")).lower() for e in kb_read_index()["entries"] if e.get("type") == "paper" and e.get("doi")}
    for r in records:
        title = r.get("T1", "未命名文献")
        doi = str(r.get("DO", "") or "").strip().lower()
        if title in existing_titles or (doi and doi in existing_dois):
            continue
        file_name = "{}.md".format(_hl.md5(title.encode()).hexdigest()[:10])
        body = "| 字段 | 值 |\n|---|---|\n" + "\n".join("| {} | {} |".format(k, str(v)[:200]) for k, v in r.items())
        body += "\n\n> RIS 自动摄取（{}）".format(project or "")
        kb_upsert_entry_body("papers", file_name, body,
                             {"type": "paper", "title": title, "source": "RIS", "tags": ["literature"],
                              "doi": doi, "project": project, "scope": "project"}, ws)
        existing_titles.add(title)
        if doi:
            existing_dois.add(doi)
        added += 1
    return added


def kb_enrich_workspace(ws):
    papers = 0
    for ris_p in _find_ris_files(ws):
        papers += kb_ingest_ris(ris_p, project_name_for(ws), ws)
    try:
        digest_chars = len(open(os.path.join(KB_ROOT, "_digest.md"), encoding="utf-8").read())
    except Exception:
        digest_chars = 0
    return {"papersIngested": papers, "digestChars": digest_chars}
