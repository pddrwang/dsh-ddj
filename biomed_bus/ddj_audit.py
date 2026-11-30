#!/usr/bin/env python3.12
"""叮咚鸡后端 · 审计链域（B2/B3）。

工件指纹与哈希链、产物门槛校验、推进验收辅助（step_completion_check）、
PRISMA 流程数据、可复现性校验。依赖 ddj_common 的原子写。
"""

import csv
import fnmatch as _fm
import glob
import hashlib as _hl
import json
import os
import re as _re
import time

from ddj_common import atomic_write_json as _atomic_write_json, atomic_write_text as _atomic_write_text


def _file_hash(fp):
    try:
        st = os.stat(fp)
        if not os.path.isfile(fp) or st.st_size > 50_000_000:
            return None
        h = _hl.sha256()
        with open(fp, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()[:16]
    except Exception:
        return None


def read_artifact_manifest(ws):
    p = os.path.join(ws, "工程文件", "artifact_manifest.json")
    try:
        m = json.load(open(p, encoding="utf-8"))
        if isinstance(m, dict):
            return m
    except Exception:
        pass
    return {"updated": "", "artifacts": {}, "inputs": {}}


def _manifest_chain_hash(m):
    lines = []
    for rel in sorted((m.get("artifacts") or {}).keys()):
        rec = m["artifacts"][rel]
        lines.append("{}|{}|{}|{}".format(rel, rec.get("hash", ""), rec.get("producedBy", "") or "", rec.get("provenance", "") or ""))
    return _hl.sha256("\n".join(lines).encode()).hexdigest()[:16]


def verify_manifest_chain(ws):
    m = read_artifact_manifest(ws)
    if not m.get("chain_hash"):
        return {"ok": True, "message": "清单尚无哈希链（首次记录后自动建立）", "chainHash": m.get("chain_hash", "")}
    # The chain validates the manifest record, but it cannot by itself tell
    # whether a tracked file was changed after fingerprinting.  Verify both
    # layers and report concrete mismatches instead of a vague tamper warning.
    chain_ok = _manifest_chain_hash(m) == m.get("chain_hash")
    mismatches = []
    for rel, rec in (m.get("artifacts") or {}).items():
        if not isinstance(rec, dict):
            mismatches.append({"path": rel, "reason": "invalid_record"})
            continue
        target = os.path.realpath(os.path.join(ws, rel))
        workspace_root = os.path.realpath(ws)
        if target != workspace_root and not target.startswith(workspace_root + os.sep):
            mismatches.append({"path": rel, "reason": "path_outside_workspace"})
            continue
        actual = _file_hash(target)
        expected = rec.get("hash", "")
        if actual is None:
            mismatches.append({"path": rel, "reason": "missing"})
        elif expected and actual != expected:
            mismatches.append({"path": rel, "reason": "fingerprint_mismatch", "expected": expected, "actual": actual})
    ok = chain_ok and not mismatches
    if ok:
        message = "哈希链与产物指纹完整，无篡改"
    else:
        issues = []
        if not chain_ok:
            issues.append("清单链不匹配")
        if mismatches:
            issues.append("{} 个产物指纹异常".format(len(mismatches)))
        message = "⚠️ 审计异常：{}，请复核后重新生成受影响产物/指纹".format("；".join(issues))
    return {"ok": ok, "message": message, "chainHash": m.get("chain_hash", ""),
            "chainOk": chain_ok, "mismatches": mismatches}


def fingerprint_artifact(ws, rel, produced_by=None, provenance=None):
    m = read_artifact_manifest(ws)
    abs_p = os.path.join(ws, rel)
    h = _file_hash(abs_p)
    if h:
        rec = {"hash": h, "mtime": os.stat(abs_p).st_mtime * 1000}
        if produced_by:
            rec["producedBy"] = produced_by
        if provenance:
            rec["provenance"] = provenance
        m.setdefault("artifacts", {})[rel] = rec
        m["chain_count"] = (m.get("chain_count") or 0) + 1
        m["chain_hash"] = _manifest_chain_hash(m)
        m["updated"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        try:
            d = os.path.join(ws, "工程文件")
            os.makedirs(d, exist_ok=True)
            _atomic_write_json(os.path.join(d, "artifact_manifest.json"), m)
        except Exception:
            pass
    return m


def artifact_exists(ws, pattern):
    if pattern.endswith("/"):
        return os.path.isdir(os.path.join(ws, pattern))
    if "*" not in pattern:
        return os.path.isfile(os.path.join(ws, pattern))
    parts = pattern.rsplit("/", 1)
    base = os.path.join(ws, parts[0]) if len(parts) == 2 and parts[0] else ws
    last = parts[1] if len(parts) == 2 else pattern
    if not os.path.isdir(base):
        return False
    try:
        return any(_fm.fnmatch(n, last) for n in os.listdir(base))
    except Exception:
        return False


def validate_step_artifacts(ws, step):
    """验收必需产物：存在性 + 内容可用性（与面板显示同口径）。

    2026-11-25 审计修复：此前只用 artifact_exists（只判路径），0 字节文件/空目录
    也能过闸，而面板显示的 _missing_artifacts 却是严格版 —— 两套严度不一致。
    现统一走 ddj_pipeline._artifact_validation_issue（惰性导入避免循环依赖）。
    """
    try:
        from ddj_pipeline import _artifact_validation_issue  # 惰性：ddj_pipeline 反向依赖本模块
    except Exception:  # noqa: BLE001 - 退化时不阻断
        _artifact_validation_issue = None
    import glob as _glob
    missing = []
    root = os.path.realpath(ws)

    def _issue(candidate):
        target = os.path.realpath(candidate)
        if target != root and not target.startswith(root + os.sep):
            return "产物超出项目范围"
        if _artifact_validation_issue is None:
            return None
        try:
            return _artifact_validation_issue(candidate)
        except Exception:  # noqa: BLE001
            return "产物无法校验"

    for pat in (step.get("required_artifacts") or []):
        if not artifact_exists(ws, pat):
            missing.append(pat)
            continue
        full = os.path.join(ws, pat)
        if pat.endswith("/"):
            issue = _issue(full)
            if issue:
                missing.append(f"{pat}（{issue}）")
        elif any(ch in pat for ch in "*?["):
            candidates = _glob.glob(full, recursive=True)
            if candidates and all(_issue(c) for c in candidates):
                missing.append(f"{pat}（匹配产物均未通过内容验收）")
        else:
            issue = _issue(full)
            if issue:
                missing.append(f"{pat}（{issue}）")
    return missing


def step_completion_check(ws, state):
    if not state:
        return None
    cur = next((s for s in state["steps"] if s["id"] == state["current_step"]), None)
    if not cur:
        return None
    return {"step": cur, "missing": validate_step_artifacts(ws, cur)}


def generate_prisma_data(ws):
    lit_dir = os.path.join(ws, "结果文件", "literature")
    log = os.path.join(lit_dir, "search_log.md")
    unknown = {"eligibility": None, "included": None}
    empty = {"ok": True, "data": {"identified": 0, "screened": 0, **unknown}, "incomplete": True}
    if not os.path.isfile(log):
        return empty
    try:
        text = open(log, encoding="utf-8").read()
        rows = _re.findall(r"^\|\s*\d+\s*\|.*\|$", text, _re.M)[:20]
        identified = screened = deduped_total = 0
        for row in rows:
            cells = [c.strip() for c in row.split("|") if c.strip()]
            if len(cells) >= 6:
                try:
                    total = int(cells[-4] or "0")
                    retrieved = int(cells[-3] or "0")
                    deduped = int(cells[-2] or "0")
                except ValueError:
                    continue
                identified += total
                screened += retrieved
                deduped_total += deduped
        data = {"identified": identified, "screened": deduped_total or screened, **unknown}
        out_p = os.path.join(lit_dir, "prisma_flow_data.csv")
        os.makedirs(lit_dir, exist_ok=True)
        csv = "\n".join([
            "stage,count",
            "identified,{}".format(data["identified"]),
            "screened,{}".format(data["screened"]),
            "eligibility,NA",
            "included,NA",
            "note,各库合计为上限;去重后为screened;eligibility/included尚未报告，需人工确认",
        ])
        _atomic_write_text(out_p, csv)
        return {"ok": True, "data": data, "path": out_p, "incomplete": True}
    except Exception:
        return {"ok": False, "data": empty["data"]}


def validate_reproducibility(ws, step):
    if not step or not step.get("required_artifacts"):
        return {"ok": True, "warnings": []}
    m = read_artifact_manifest(ws)
    warnings = []
    for pat in step["required_artifacts"]:
        if "*" not in pat and os.path.isfile(os.path.join(ws, pat)):
            rec = (m.get("artifacts") or {}).get(pat)
            cur = _file_hash(os.path.join(ws, pat))
            if not rec:
                warnings.append("产出物 {} 未记录指纹（新产出，建议校验）".format(pat))
            elif cur and rec.get("hash") != cur:
                warnings.append("产出物 {} 已被修改且指纹不一致（需复核）".format(pat))
    return {"ok": len(warnings) == 0, "warnings": warnings}
