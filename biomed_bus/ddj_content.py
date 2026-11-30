#!/usr/bin/env python3.12
"""叮咚鸡后端 · 内容视图域：文献列表聚合与 API 清单。"""

import json
import os

from ddj_common import KEY_STORE
from ddj_kb import _find_ris_files, _kb_parse_ris, kb_read_index
from ddj_security import SECURITY as _SECURITY
from ddj_state import STATE


def literature_list(ws):
    """合并全项目 RIS 与知识库 paper 条目，返回结构化文献列表。"""
    out = []
    seen = set()
    for ris_p in _find_ris_files(ws):
        try:
            for r in _kb_parse_ris(open(ris_p, encoding="utf-8", errors="replace").read()):
                t = (r.get("T1") or "未命名文献").strip()
                if not t or t in seen:
                    continue
                seen.add(t)
                out.append({"title": t, "authors": r.get("AU", ""), "year": r.get("PY", ""),
                            "journal": r.get("JO", "") or r.get("JF", ""), "doi": r.get("DO", ""),
                            "abstract": r.get("AB", ""), "source": "RIS: " + os.path.basename(ris_p)})
        except Exception:
            pass
    papers_dir = os.path.join(ws, "工程文件", "kb", "papers")
    if os.path.isdir(papers_dir):
        for n in sorted(os.listdir(papers_dir)):
            if not n.endswith(".md"):
                continue
            try:
                body = open(os.path.join(papers_dir, n), encoding="utf-8", errors="replace").read()
                title = ""
                for line in body.splitlines()[:24]:
                    line = line.strip()
                    if line.startswith("| T1 |"):
                        title = line.split("|")[2].strip()
                        break
                if not title:
                    title = n[:-3]
                if title in seen:
                    continue
                seen.add(title)
                out.append({"title": title, "authors": "", "year": "", "journal": "", "doi": "",
                            "abstract": "", "source": "知识库: " + n, "body": body[:1200]})
            except Exception:
                pass
    out.sort(key=lambda x: str(x.get("year") or ""), reverse=True)
    return out


def api_inventory():
    """本地管理的 API（不含 DeepSeek 模型 API）：api_keys.json 键名脱敏清单 + 后端状态。"""
    keys = []
    kf = KEY_STORE
    if os.path.isfile(kf):
        try:
            d, _ = _SECURITY.read_key_store(kf)
            if isinstance(d, dict):
                for k in sorted(d):
                    if k.startswith('_') or any(t in k.lower() for t in ("deepseek", "openai", "gpt", "glm", "zhipu", "vision")):
                        continue  # 模型 API 不在本地管理范围
                    entry = d[k]
                    keys.append({"name": k, "set": bool(entry.get('key')) if isinstance(entry, dict) else False, "masked": True})
        except Exception:
            pass
    return {"keys": keys, "backend_ts": STATE.get("timestamp", ""), "backend_ok": True,
            "registration_required": True,
            "registration_guide": ["由用户在服务提供方官网注册并申请数据库或搜索 API 权限", "叮咚鸡与智能体可协助说明官网入口、申请步骤和所需材料；不代替审批", "凭据仅写入本地后端 api_keys.json，不粘贴到对话、截图或版本库", "配置环境变量映射后执行自检；密钥存在不代表授权或配额有效"]}


# ── RIS 导出（Phase 5「RIS 文库建立」的落地实现）─────────────────────
# 2026-11-25：该职责此前只挂在 /api/export/ris 的占位响应上（status=reserved），
# 管线 required_artifacts 却要求 结果文件/literature/literature_library.ris，
# 形成"要产物但没有生成器"的断点。此处补上生成器，格式按 RIS 规范（TY/ER 成对）。

_RIS_TAG_ORDER = ("TY", "TI", "T1", "AU", "PY", "JO", "JF", "DO", "AB", "UR", "ER")


def _ris_escape(value):
    return str(value or "").replace("\r", " ").replace("\n", " ").strip()


def build_ris(entries):
    """把 literature_list() 的结构化条目渲染为 RIS 文本（纯函数，便于单测）。"""
    out = []
    for e in entries or []:
        title = _ris_escape(e.get("title"))
        if not title:
            continue
        authors = e.get("authors") or ""
        # 作者字段可能是 "A; B; C" / "A, B, C" / list
        if isinstance(authors, (list, tuple)):
            author_list = [_ris_escape(a) for a in authors]
        else:
            author_list = [_ris_escape(a) for a in str(authors).replace(";", ",").split(",") if a.strip()]
        out.append("TY  - JOUR")
        out.append(f"TI  - {title}")
        for a in author_list:
            out.append(f"AU  - {a}")
        if e.get("year"):
            out.append(f"PY  - {_ris_escape(e['year'])}")
        journal = _ris_escape(e.get("journal"))
        if journal:
            out.append(f"JO  - {journal}")
        if e.get("doi"):
            out.append(f"DO  - {_ris_escape(e['doi'])}")
        if e.get("abstract"):
            out.append(f"AB  - {_ris_escape(e['abstract'])[:1200]}")
        if e.get("source"):
            out.append(f"DB  - {_ris_escape(e['source'])}")
        out.append("ER  - ")
        out.append("")
    return "\n".join(out)


def literature_ris_export(ws, stem="literature_library"):
    """把当前项目文献列表导出为 RIS，返回 {ok, path, records, skipped}。"""
    import time as _time
    entries = literature_list(ws)
    body = build_ris(entries)
    if not body.strip():
        return {"ok": False, "error": "empty_library",
                "message": "当前项目没有可导出的文献条目（RIS/知识库 papers 均为空）"}
    # 目标：既有管线约定的 literature_library.ris，也有带时间戳的快照，便于审计追溯
    lit_dir = os.path.join(ws, "结果文件", "literature")
    export_dir = os.path.join(lit_dir, "exports")
    os.makedirs(export_dir, exist_ok=True)
    canonical = os.path.join(lit_dir, f"{stem}.ris")
    stamp = _time.strftime("%Y%m%dT%H%M%S")
    snapshot = os.path.join(export_dir, f"{stem}_{stamp}.ris")
    for path in (canonical, snapshot):
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            fh.write(body)
        os.replace(tmp, path)
    records = body.count("TY  - ")  # 每条记录一个 TY；比数 ER 更不易被换行差异坑到
    return {"ok": True, "path": canonical, "snapshot": snapshot,
            "records": records, "skipped": max(0, len(entries) - records),
            "bytes": len(body.encode("utf-8"))}


# ── HTTP Handler ────────────────────────────────────────────────────
