#!/usr/bin/env python3.12
"""叮咚鸡后端 · 项目体检与补登记（intake）。

背景（2026-11-28 审计）：ASD 干预研究项目实际产出了 1130 条 RIS、8 版手稿、
PRISMA 图与提取表，但管线在第 2/8 步停了两天、结论库为空、artifact_manifest 缺失、
知识库 papers 为 0 —— 也就是说「活干完了，登记系统一无所知」。

本模块提供两个能力：
- `project_audit(ws)`：只读体检，把「盘上有、库里没有」「步骤没推进但后续产物已出现」
  「交接班早于最新产物」这类断层按严重度列出来。
- `project_sync(ws, ...)`：显式补登记（RIS → 知识库、产物 → manifest 指纹、重算摘要）。

设计原则：体检只读、不猜科学结论；补登记是显式动作（API/CLI 触发），绝不自动改科研判断。
"""

from __future__ import annotations

import glob
import json
import os
import time

from ddj_common import atomic_write_json as _atomic_write_json
from ddj_audit import (
    _file_hash,
    _manifest_chain_hash,
    artifact_exists,
    read_artifact_manifest,
    step_completion_check,
)
from ddj_conclusions import conclusions_load
from ddj_kb import _find_ris_files, _kb_parse_ris, kb_ingest_ris, kb_regenerate_digest, project_name_for
from ddj_research import research_list_objects
from ddj_store import pipeline_load

SCAN_DIRS = ("结果文件", "手稿文书")
MANUSCRIPT_SUFFIXES = (".docx", ".md", ".pdf", ".tex")


# ──────────────────────────────────────────────────────────────
# 工具
# ──────────────────────────────────────────────────────────────
def _walk_files(ws, subdirs=SCAN_DIRS, limit=4000):
    out = []
    for sub in subdirs:
        root = os.path.join(ws, sub)
        if not os.path.isdir(root):
            continue
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = [d for d in dirnames if not d.startswith(".") and d != "__pycache__"]
            for name in filenames:
                if name.startswith("."):
                    continue
                full = os.path.join(dirpath, name)
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                out.append({
                    "rel": os.path.relpath(full, ws).replace(os.sep, "/"),
                    "abs": full,
                    "size": st.st_size,
                    "mtime": st.st_mtime,
                })
                if len(out) >= limit:
                    return out
    return out


def _norm_stem(name):
    """归一化文件名：去扩展名、去版本号/语言/译稿等修饰，用于"命名不符"启发式。"""
    import re as _re
    stem = os.path.splitext(os.path.basename(name))[0].lower()
    stem = _re.sub(r"[_\- ](v\d+|final|draft|en|zh|cn)\b", "", stem)
    stem = _re.sub(r"(_中文译稿|_润色|_humanized)", "", stem)
    stem = _re.sub(r"[^a-z0-9\u4e00-\u9fff]+", "", stem)
    return stem


def _near_miss(ws, pattern, limit=3):
    """找"名字相近但不符合契约"的产物，例如契约要 manuscript_v1.docx，盘上是 manuscript_v1_en.docx。"""
    if pattern.endswith("/") or any(ch in pattern for ch in "*?["):
        return []
    full = os.path.join(ws, pattern)
    if os.path.exists(full):
        return []
    base_dir = os.path.dirname(full)
    want = _norm_stem(pattern)
    if not want or not os.path.isdir(base_dir):
        return []
    hits = []
    try:
        for name in os.listdir(base_dir):
            if name.startswith("."):
                continue
            if _norm_stem(name) == want or want in _norm_stem(name) or _norm_stem(name) in want:
                hits.append(os.path.relpath(os.path.join(base_dir, name), ws))
    except OSError:
        return []
    return hits[:limit]


def _ris_records(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            return len(_kb_parse_ris(fh.read()))
    except Exception:
        return 0


def _count_papers(ws):
    """知识库 papers 目录里的条目数（kb_ingest_ris 的落点）。"""
    d = os.path.join(ws, "工程文件", "kb", "papers")
    try:
        return len([n for n in os.listdir(d) if not n.startswith(".")])
    except OSError:
        return 0


def _claims_hint(ws):
    """粗略提示"手稿里可能有多少条可登记断言"——只用于提醒，不当作科学判断。"""
    d = os.path.join(ws, "手稿文书")
    md_files = []
    all_files = []
    try:
        for name in os.listdir(d):
            if name.startswith(".") or not name.endswith(MANUSCRIPT_SUFFIXES):
                continue
            full = os.path.join(d, name)
            try:
                st = os.stat(full)
            except OSError:
                continue
            all_files.append((full, st.st_mtime))
            if name.endswith(".md"):
                md_files.append((full, st.st_mtime))
    except OSError:
        return {"file": "", "headings": 0, "citations": 0}
    if not all_files:
        return {"file": "", "headings": 0, "citations": 0}
    newest_any = max(all_files, key=lambda x: x[1])
    # 标题/引用计数优先读最新 .md（docx 无法廉价解析）；没有 .md 时只报文件名
    source = max(md_files, key=lambda x: x[1]) if md_files else None
    headings = citations = 0
    if source:
        try:
            with open(source[0], encoding="utf-8", errors="replace") as fh:
                for line in fh:
                    s = line.strip()
                    if s.startswith("#"):
                        headings += 1
                    if "]" in s:
                        citations += s.count("[")
        except OSError:
            pass
    return {"file": os.path.relpath(newest_any[0], ws), "headings": headings,
            "citations": citations, "counted_from": os.path.relpath(source[0], ws) if source else ""}


def _runs_summary(ws):
    p = os.path.join(ws, "工程文件", ".ddj_runs.json")
    try:
        data = json.load(open(p, encoding="utf-8"))
        runs = data.get("runs") if isinstance(data, dict) else data
        runs = runs or []
        failed = [r for r in runs if isinstance(r, dict) and str(r.get("status")) == "failed"]
        return {"total": len(runs), "failed": len(failed),
                "last_error": (str((failed[-1] or {}).get("error") or ""))[:200] if failed else ""}
    except Exception:
        return {"total": 0, "failed": 0, "last_error": ""}


# ──────────────────────────────────────────────────────────────
# 体检
# ──────────────────────────────────────────────────────────────
def project_audit(ws):
    """只读体检：返回 checks（带严重度）与 summary。"""
    checks = []

    def add(level, key, title, detail, action=""):
        checks.append({"level": level, "key": key, "title": title, "detail": detail, "action": action})

    if not ws or not os.path.isdir(ws):
        return {"ok": False, "error": "no_workspace", "checks": [], "summary": {}}

    # 1) 管线状态
    state = pipeline_load(ws) or {}
    steps = state.get("steps") or []
    current = next((s for s in steps if s.get("id") == state.get("current_step")), None)
    done = [s for s in steps if str(s.get("status")) == "done"]
    if not state:
        add("critical", "pipeline", "管线未创建",
            "工程文件/00_pipeline_state.json 不存在：所有后续产物都没有步骤归属，门禁与审计链不成立",
            "先创建管线（选场景），或让智能体 `ddj create`")
    else:
        idx = steps.index(current) + 1 if current else 0
        mode = state.get("enforcement_mode") or "soft"
        add("info" if mode == "hard" else "warn", "pipeline", "管线进度",
            f"{state.get('scenario')} · 第 {idx}/{len(steps)} 步「{(current or {}).get('label', '?')}」 · {mode} 约束",
            "" if mode == "hard" else "投稿/交付前建议切硬约束，让产物门真正拦截")

    # 2) 当前步产物门
    try:
        gate = step_completion_check(ws, state) if state else None
    except Exception as exc:  # noqa: BLE001
        gate = {"missing": [f"门禁校验异常：{exc}"]}
    missing_now = (gate or {}).get("missing") or []
    if missing_now:
        add("critical", "step_gate", "当前步骤产物不全",
            "；".join(str(m) for m in missing_now[:6]),
            "补齐上述产物后 `ddj advance`；面板仪表盘同步显示缺失项")

    # 2.5) 产物命名与步骤契约不一致（闸门最常见的"假缺失"来源）
    name_misses = []
    for step in steps:
        for art in (step.get("required_artifacts") or []):
            if artifact_exists(ws, art):
                continue
            near = _near_miss(ws, art)
            if near:
                name_misses.append(f"{step.get('label')} 要 {art}，盘上却是 {', '.join(near)}")
    if name_misses:
        add("warn", "naming", "产物文件名与步骤契约不符",
            "；".join(name_misses[:4]),
            "把文件改成契约名，或修改该步骤的 required_artifacts（`ddj step update --artifacts`）")

    # 3) 超出当前步骤的产物（干完没登记）
    if current:
        later = steps[steps.index(current) + 1:]
        ahead = []
        for step in later:
            arts = step.get("required_artifacts") or []
            if not arts:
                continue
            present = [a for a in arts if artifact_exists(ws, a)]
            if present:
                ahead.append(f"{step.get('label')}: {len(present)}/{len(arts)}")
        if ahead:
            add("critical", "off_pipeline", "后续步骤的产物已出现，但管线没推进",
                "；".join(ahead[:6]),
                "说明工作越过了步骤门：先补当前步产物 → 逐步 advance（不要跳步）")

    # 4) 产物登记（manifest）
    files = _walk_files(ws)
    manifest = read_artifact_manifest(ws)
    tracked = set((manifest.get("artifacts") or {}).keys())
    untracked = [f for f in files if f["rel"] not in tracked]
    if not tracked:
        add("critical", "manifest", "产物未登记指纹",
            f"artifact_manifest.json {'不存在' if not os.path.exists(os.path.join(ws, '工程文件/artifact_manifest.json')) else '为空'}；"
            f"盘上有 {len(files)} 个产物文件（结果文件/手稿文书）",
            "`ddj sync-project --manifest` 补指纹；以后每次推进由系统同步")
    elif untracked:
        add("warn", "manifest", "有产物未纳入指纹清单",
            f"{len(untracked)} 个未登记（例：{'、'.join(f['rel'] for f in untracked[:3])}）",
            "`ddj sync-project --manifest` 增量登记")

    # 5) 文献：RIS vs 知识库
    ris_files = _find_ris_files(ws)
    ris_total = sum(_ris_records(p) for p in ris_files)
    papers = _count_papers(ws)
    if ris_total and not papers:
        add("critical", "literature", "RIS 已导出但文献库为空",
            f"{len(ris_files)} 个 RIS / {ris_total} 条记录；工程文件/kb/papers 为 0",
            "`ddj sync-project --ris` 把 RIS 灌入知识库（按标题/DOI 去重）")
    elif ris_total and papers < ris_total:
        # 入库会按标题/DOI 去重，少量差额是正常现象；只有差距很大才当异常
        if papers >= ris_total * 0.9:
            add("ok", "literature", "文献库已覆盖 RIS",
                f"RIS {ris_total} 条 / 知识库 {papers} 条（差额为标题或 DOI 去重）")
        else:
            add("warn", "literature", "文献库条目明显少于 RIS 记录",
                f"RIS {ris_total} 条 vs 知识库 {papers} 条（可能只入库了一部分，或去重未完成）",
                "`ddj sync-project --ris` 幂等补齐")
    elif ris_total:
        add("ok", "literature", "文献库与 RIS 一致", f"RIS {ris_total} 条 / 知识库 {papers} 条")

    # 6) 结论库
    try:
        concl = (conclusions_load(ws).get("conclusions") or [])
    except Exception:  # noqa: BLE001
        concl = []
    claim = _claims_hint(ws)
    # 已生成候选清单但尚未登记时，降级提示（避免误报 critical）
    cand_files = []
    try:
        for name in os.listdir(os.path.join(ws, "工程文件")):
            if "结论候选" in name and name.endswith(".md"):
                cand_files.append(name)
    except OSError:
        pass
    if not concl and cand_files:
        add("warn", "conclusions", "有候选清单但结论库仍为空",
            f"已生成 {', '.join(cand_files[:3])}，但结论库 0 条",
            "按候选清单逐条登记（面板结论库 → 新建，或 /api/conclusions/upsert）")
    elif not concl and claim["file"]:
        add("critical", "conclusions", "手稿已有、结论库为空",
            f"最新手稿 {claim['file']}（标题 {claim['headings']} 个、疑似引用 {claim['citations']} 处），但结论库 0 条",
            "把关键论断登记为 candidate 并挂证据；候选/未核验结论不能写进手稿")
    elif concl:
        add("info", "conclusions", "结论库", f"{len(concl)} 条（状态：{', '.join(sorted({str(c.get('status')) for c in concl}))}）")

    # 7) 交接班时效
    hp = os.path.join(ws, "工程文件", "交接班.md")
    if os.path.isfile(hp) and files:
        newest = max(f["mtime"] for f in files)
        if os.path.getmtime(hp) < newest - 60:
            add("warn", "handoff", "交接班早于最新产物",
                f"交接班 {time.strftime('%m-%d %H:%M', time.localtime(os.path.getmtime(hp)))}，"
                f"最新产物 {time.strftime('%m-%d %H:%M', time.localtime(newest))}",
                "补写交接班（项目知识库 → 写入交接班），否则下一位接手会漏掉这段工作")
    elif not os.path.isfile(hp) and state:
        add("warn", "handoff", "没有交接班", "换窗口/换人会丢失上下文", "写一次交接班")

    # 8) 科学问题 / 计划
    try:
        qobjs = (research_list_objects(ws, "question").get("objects") or [])
    except Exception:  # noqa: BLE001
        qobjs = []
    agreed = [q for q in qobjs if str((q.get("payload") or {}).get("status")) in ("agreed", "resolved")]
    try:
        plans = (research_list_objects(ws, "plan").get("objects") or [])
    except Exception:  # noqa: BLE001
        plans = []
    if state.get("scenario") != "software_development":
        if len(qobjs) < 3:
            add("warn", "questions", "科学问题不足", f"当前 {len(qobjs)} 个（门禁要求 ≥3）",
                "仪表盘「科学问题 → 发散」补齐并讨论")
        elif not agreed:
            add("warn", "questions", "没有问题定稿", f"{len(qobjs)} 个问题但 0 个 agreed/resolved",
                "挑一个「定稿」；或挂可核验证据后解决")
        if not plans:
            add("info", "plans", "没有任务计划", "闭环第二环空缺（可选，但复杂项目建议建）",
                "仪表盘「任务计划」绑定问题后创建")

    # 9) 运行失败
    runs = _runs_summary(ws)
    if runs["failed"]:
        add("warn", "runs", "有失败的异步运行", f"{runs['failed']}/{runs['total']} 失败；最近错误：{runs['last_error']}",
            "看 `/api/runs` 与 `ddj` 运行日志；修好后重试")

    counts = {"critical": 0, "warn": 0, "info": 0, "ok": 0}
    for c in checks:
        counts[c["level"]] = counts.get(c["level"], 0) + 1
    top = [c for c in checks if c["level"] in ("critical", "warn")]
    return {
        "ok": True,
        "workspace": ws,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "pipeline": {
            "scenario": state.get("scenario"), "current_step": state.get("current_step"),
            "current_label": (current or {}).get("label"), "steps_total": len(steps),
            "steps_done": len(done), "mode": state.get("enforcement_mode"),
            "state_version": state.get("state_version"),
        },
        "counts": counts,
        "checks": checks,
        "summary": {
            "critical": counts.get("critical", 0), "warn": counts.get("warn", 0),
            "ok": counts.get("ok", 0), "info": counts.get("info", 0),
            "headline": ("发现 {} 项严重、{} 项提醒".format(counts.get("critical", 0), counts.get("warn", 0))
                         if top else "体检通过"),
        },
    }


# ──────────────────────────────────────────────────────────────
# 补登记（显式）
# ──────────────────────────────────────────────────────────────
def project_sync(ws, do_ris=True, do_manifest=True, do_digest=True):
    """把盘上已有的产物补登记进叮咚鸡：RIS → 知识库、文件 → manifest、重算摘要。

    幂等：重复调用不会重复入库（标题/DOI 去重）、manifest 只更新变化的指纹。
    """
    if not ws or not os.path.isdir(ws):
        return {"ok": False, "error": "no_workspace"}
    report = {"ok": True, "workspace": ws, "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S")}

    if do_ris:
        project = project_name_for(ws)
        total_added = 0
        files = _find_ris_files(ws)
        for path in files:
            try:
                total_added += int(kb_ingest_ris(path, project, ws) or 0)
            except Exception as exc:  # noqa: BLE001
                report.setdefault("errors", []).append(f"RIS {os.path.basename(path)}: {exc}")
        report["ris"] = {"files": len(files), "added": total_added}

    if do_manifest:
        manifest = read_artifact_manifest(ws)
        artifacts = manifest.get("artifacts") or {}
        added = updated = unchanged = 0
        now = time.strftime("%Y-%m-%dT%H:%M:%S")
        for f in _walk_files(ws):
            digest = _file_hash(f["abs"])
            if not digest:
                continue
            prev = artifacts.get(f["rel"]) or {}
            if prev.get("hash") == digest:
                unchanged += 1
                continue
            artifacts[f["rel"]] = {
                "hash": digest, "mtime": int(f["mtime"] * 1000),
                "producedBy": "project_sync",
                "provenance": "补登记：2026-11-28 intake sync",
            }
            added += 0 if prev else 1
            updated += 1 if prev else 0
        manifest["artifacts"] = artifacts
        manifest["updated"] = now
        manifest["chain_count"] = (manifest.get("chain_count") or 0) + updated
        manifest["chain_hash"] = _manifest_chain_hash(manifest)
        os.makedirs(os.path.join(ws, "工程文件"), exist_ok=True)
        _atomic_write_json(os.path.join(ws, "工程文件", "artifact_manifest.json"), manifest)
        report["manifest"] = {"tracked": len(artifacts), "added": added,
                             "updated": updated, "unchanged": unchanged}

    if do_digest:
        try:
            kb_regenerate_digest(ws)
            report["digest"] = "ok"
        except Exception as exc:  # noqa: BLE001
            report["digest"] = f"failed: {exc}"

    return report
