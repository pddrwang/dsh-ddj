#!/usr/bin/env python3.12
"""叮咚鸡后端 · 结论库域。

结论的增删改查、证据解析/时效性、归档快照、对账与溯源审计。
依赖 ddj_common（原子写）、ddj_state（活动日志）、ddj_store（项目 JSON/事件）。
"""

import hashlib
import json
import os
import threading
import time
import uuid

from ddj_common import atomic_write_text as _atomic_write_text
from ddj_state import ACTIVITY_LOG
from ddj_store import _load_project_json, _read_runs, _save_project_json, append_project_event


def conclusions_audit(ws):
    """结论全流程溯源审计：完整性 + 证据有效性 + 状态合规 + 演变。"""
    data = conclusions_load(ws)
    concls = data.get("conclusions", [])
    summary = {"total": len(concls), "no_evidence": 0, "stale_evidence": 0,
               "supported_unsafe": 0, "by_status": {}, "updated": data.get("updated", "")}
    details = []
    for c in concls:
        status = c.get("status", "?")
        summary["by_status"][status] = summary["by_status"].get(status, 0) + 1
        issues = []
        evs = c.get("evidence") or []
        if not evs:
            issues.append("无证据（不满足溯源要求）")
            summary["no_evidence"] += 1
        stale = 0
        for e in evs:
            if e.get("type") in ("artifact", "analysis") and e.get("ref"):
                target = os.path.realpath(os.path.join(ws, str(e.get("ref"))))
                ok = target.startswith(os.path.realpath(ws) + os.sep) and os.path.isfile(target)
                if ok:
                    try:
                        h = hashlib.sha256()
                        with open(target, "rb") as fh:
                            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                                h.update(chunk)
                        cur = h.hexdigest()
                        if e.get("sha256") and cur != e.get("sha256"):
                            issues.append("证据产物已被修改（sha256 不符）：" + str(e.get("ref")))
                            stale += 1
                            summary["stale_evidence"] += 1
                    except OSError as exc:
                        issues.append("证据读取失败：" + str(e.get("ref")) + "：" + str(exc))
                        stale += 1
                        summary["stale_evidence"] += 1
                else:
                    issues.append("证据产物缺失：" + str(e.get("ref")))
                    stale += 1
                    summary["stale_evidence"] += 1
        refreshed = [_current_evidence(ws, item) for item in evs]
        unverifiable = any(not item.get('verifiable') for item in refreshed)
        if status == "supported" and (not evs or stale > 0 or unverifiable):
            issues.append("supported 的证据为空、失效或不可核验，需重新审核")
            summary["supported_unsafe"] += 1
        if issues:
            details.append({"id": c.get("id"), "statement": str(c.get("statement", ""))[:60],
                            "status": status, "issues": issues[:4],
                            "evidence_count": len(evs)})
    return {"ok": True, "summary": summary, "details": details[:60]}


def conclusions_load(workspace):
    return _load_project_json(workspace, ".ddj_conclusions.json", {"version": 1, "conclusions": []})


def _conclusion_library_paths(workspace):
    """Return project-local paths; never allow conclusion artifacts outside ws."""
    root = os.path.realpath(workspace)
    kb_dir = os.path.realpath(os.path.join(root, "工程文件", "kb"))
    archives = os.path.realpath(os.path.join(kb_dir, "research_archives"))
    if not kb_dir.startswith(root + os.sep) or not archives.startswith(kb_dir + os.sep):
        raise ValueError("invalid_conclusion_library_path")
    return root, kb_dir, archives


def _archive_conclusion_snapshot(workspace, conclusion):
    """Persist an immutable, content-addressed conclusion snapshot for every save."""
    root, _, archives = _conclusion_library_paths(workspace)
    os.makedirs(archives, exist_ok=True)
    # Archive metadata is derived from this function. Excluding it prevents an
    # otherwise endless hash chain on every reconcile operation.
    record = {key: value for key, value in conclusion.items() if key != "archive"}
    snapshot = {
        "kind": "research_conclusion",
        "record": record,
        "archived_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
    }
    # The timestamp is deliberately excluded from the digest so a replay maps to
    # the same immutable record rather than proliferating duplicate files.
    stable = {"kind": snapshot["kind"], "record": record}
    digest = hashlib.sha256(json.dumps(stable, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()
    safe_id = "".join(ch for ch in str(conclusion.get("id", "unknown")) if ch.isalnum() or ch in "-_")[:64] or "unknown"
    target = os.path.join(archives, f"conclusion-{safe_id}-{digest[:16]}.md")
    if os.path.lexists(target):
        if os.path.islink(target):
            raise ValueError("conclusion_archive_target_is_symlink")
    else:
        content = "# 叮咚鸡研究结论归档\n\n```json\n" + json.dumps(snapshot, ensure_ascii=False, indent=2, sort_keys=True) + "\n```\n"
        temporary = target + f".tmp-{os.getpid()}-{threading.get_ident()}"
        try:
            with open(temporary, "x", encoding="utf-8") as fh:
                fh.write(content)
                fh.flush()
                os.fsync(fh.fileno())
            try:
                os.link(temporary, target)
            except FileExistsError:
                pass
        finally:
            try:
                if os.path.exists(temporary):
                    os.unlink(temporary)
            except OSError:
                pass
    return {"path": os.path.relpath(target, root), "sha256": digest}


def _write_conclusion_library_index(workspace, conclusions):
    """Materialize a human-readable index so project KB and webview stay aligned."""
    _, kb_dir, _ = _conclusion_library_paths(workspace)
    lines = ["# 研究结论库", "", "> 本文件由叮咚鸡自动整理；权威记录为 `工程文件/.ddj_conclusions.json`，每次写入另有不可变归档快照。", ""]
    if not conclusions:
        lines += ["当前没有已登记的研究结论。", ""]
    for index, item in enumerate(reversed(conclusions), 1):
        lines += [f"## {index}. {item.get('statement', '未命名结论')}", "", f"- 状态：{item.get('status', 'candidate')}", f"- ID：{item.get('id', '')}", f"- 更新时间：{item.get('updated_at', item.get('created_at', ''))}"]
        evidence = item.get("evidence") or []
        if evidence:
            lines.append("- 证据：")
            for evidence_item in evidence:
                lines.append(f"  - `{evidence_item.get('type', 'unknown')}`：`{evidence_item.get('ref', '')}`；{evidence_item.get('note', '')}")
        else:
            lines.append("- 证据：未登记")
        archive = item.get("archive") or {}
        if archive.get("path"):
            lines.append(f"- 归档：`{archive['path']}`")
        lines.append("")
    index_path = os.path.join(kb_dir, "research_conclusions.md")
    _atomic_write_text(index_path, "\n".join(lines))
    return os.path.relpath(index_path, os.path.realpath(workspace))


def conclusions_reconcile(workspace):
    """Repair/migrate a project conclusion library without inventing new claims."""
    data = conclusions_load(workspace)
    conclusions = data.get("conclusions", [])
    if not isinstance(conclusions, list):
        return {"ok": False, "error": "invalid_conclusion_store"}
    repaired = 0
    for item in conclusions:
        if not isinstance(item, dict) or not item.get("id"):
            continue
        archive = _archive_conclusion_snapshot(workspace, item)
        if item.get("archive") != archive:
            item["archive"] = archive
            repaired += 1
    data["version"] = max(int(data.get("version") or 1), 2)
    data["updated"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    _save_project_json(workspace, ".ddj_conclusions.json", data)
    index_path = _write_conclusion_library_index(workspace, conclusions)
    append_project_event(workspace, "conclusion.library_reconciled", {"count": len(conclusions), "repaired": repaired, "index": index_path})
    return {"ok": True, "count": len(conclusions), "repaired": repaired, "index_path": index_path}


def _resolve_evidence(workspace, evidence):
    resolved = []
    for item in evidence if isinstance(evidence, list) else []:
        if not isinstance(item, dict) or item.get("type") not in {"artifact", "analysis", "literature", "run"}:
            continue
        entry = {"type": item["type"], "ref": str(item.get("ref") or "")[:1000], "note": str(item.get("note") or "")[:2000]}
        entry["verifiable"] = False
        if item["type"] in {"artifact", "analysis"} and entry["ref"]:
            target = os.path.realpath(os.path.join(workspace, entry["ref"]))
            if target.startswith(os.path.realpath(workspace) + os.sep) and os.path.isfile(target):
                entry["exists"] = True
                digest = hashlib.sha256()
                with open(target, "rb") as fh:
                    for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                        digest.update(chunk)
                entry["sha256"] = digest.hexdigest()
                entry["verifiable"] = os.path.getsize(target) > 0
            else:
                entry["exists"] = False
        if item["type"] == "run":
            runs = _read_runs(workspace)
            entry["run_found"] = any(r.get("run_id") == entry["ref"] for r in runs)
            entry["verifiable"] = any(r.get("run_id") == entry["ref"] and r.get("status") == "succeeded" for r in runs)
        resolved.append(entry)
    return resolved


def _current_evidence(workspace, evidence):
    """Recheck facts now; stored flags are a snapshot, never authority."""
    if not isinstance(evidence, dict):
        return {'verifiable': False, 'verification_issue': 'invalid_evidence'}
    current = _resolve_evidence(workspace, [evidence])
    if not current:
        return {**evidence, 'verifiable': False, 'verification_issue': 'unknown_evidence_type'}
    item = current[0]
    if item['type'] in {'artifact', 'analysis'}:
        if not evidence.get('sha256') or evidence.get('sha256') != item.get('sha256'):
            item.update(verifiable=False, verification_issue='evidence_missing_changed_or_unfingerprinted')
    return item


def conclusions_upsert(workspace, statement, evidence, conclusion_id=None, status="candidate"):
    if not isinstance(statement, str) or len(statement.strip()) < 8:
        return {"ok": False, "error": "statement_too_short",
                "message": "结论正文至少 8 个字符"}
    if evidence is not None and not isinstance(evidence, list):
        return {"ok": False, "error": "evidence_not_list",
                "message": ("evidence 必须是数组，每项是对象："
                            '{"type":"artifact|analysis|literature|run","ref":"<路径或标识>","note":"..."}；'
                            "纯路径字符串会自动升级为 artifact 证据，其它类型会被拒绝")}
    if isinstance(evidence, list):
        normalized = []
        for item in evidence:
            if isinstance(item, str):
                # 允许纯路径字符串，统一升级为 artifact 证据，避免"静默丢失证据"
                normalized.append({"type": "artifact", "ref": item, "note": "由字符串自动转成 artifact 证据"})
            elif isinstance(item, dict):
                normalized.append(item)
            else:
                return {"ok": False, "error": "invalid_evidence_item",
                        "message": "evidence 每项必须是对象或路径字符串"}
        evidence = normalized
    if status not in {"candidate", "supported", "contested", "superseded"}:
        return {"ok": False, "error": "invalid_status"}
    data = conclusions_load(workspace)
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    resolved_evidence = _resolve_evidence(workspace, evidence)
    invalid = [item for item in resolved_evidence if not item.get("verifiable")]
    if status == "supported" and (not resolved_evidence or invalid or not isinstance(evidence, list) or len(resolved_evidence) != len(evidence)):
        return {"ok": False, "error": "supported_evidence_not_verifiable",
                "message": "标记为 supported 前，至少需要一项可核验且未失效的证据"}
    record = next((item for item in data["conclusions"] if item.get("id") == conclusion_id), None) if conclusion_id else None
    if conclusion_id and record is None:
        return {"ok": False, "error": "conclusion_not_found"}
    if record is None:
        record = {"id": str(uuid.uuid4()), "created_at": now}
        data["conclusions"].append(record)
    record.update({"statement": statement.strip(), "status": status, "evidence": resolved_evidence, "updated_at": now})
    # A direct dashboard write must receive the same durable archive treatment
    # as a CLI-gateway write; previously only the latter generated snapshots.
    record["archive"] = _archive_conclusion_snapshot(workspace, record)
    data["version"] = max(int(data.get("version") or 1), 2)
    data["updated"] = now
    _save_project_json(workspace, ".ddj_conclusions.json", data)
    _write_conclusion_library_index(workspace, data["conclusions"])
    append_project_event(workspace, "conclusion.upserted", {"conclusion_id": record["id"], "status": status, "evidence_count": len(record["evidence"])})
    return {"ok": True, "conclusion": record}


def conclusion_trace(workspace, conclusion_id):
    record = next((item for item in conclusions_load(workspace).get("conclusions", []) if item.get("id") == conclusion_id), None)
    if not record:
        return {"ok": False, "error": "conclusion_not_found"}
    evidence_steps = []
    type_names = {"analysis": "分析产物", "artifact": "项目产物", "literature": "文献记录", "run": "受控运行"}
    for number, evidence in enumerate(record.get("evidence") or [], 1):
        evidence = _current_evidence(workspace, evidence)
        kind = str(evidence.get("type") or "unknown")
        source = str(evidence.get("ref") or "未命名来源")
        note = str(evidence.get("note") or "未提供补充说明")
        if kind in {"analysis", "artifact"}:
            if evidence.get("exists") and evidence.get("verifiable"):
                verification = "文件当前存在、非空，且 SHA-256 与登记指纹一致；不代表内容科学正确"
            elif evidence.get("exists"):
                verification = "文件存在，但已变化或缺少有效指纹，当前不能作为可核验证据"
            else:
                verification = "文件当前缺失，不能支撑该结论"
        elif kind == "run":
            verification = "受控运行已成功完成" if evidence.get("run_found") and evidence.get("verifiable") else "运行记录不存在或未成功完成"
        else:
            verification = "已保留引用信息；需按文献工作流进一步核验"
        evidence_steps.append({
            "number": number,
            "label": type_names.get(kind, "其他来源"),
            "source": source,
            "note": note,
            "verification": verification,
            "sha256": evidence.get("sha256", ""),
            "verifiable": bool(evidence.get("verifiable")),
        })
    status = record.get("status", "candidate")
    status_note = {
        "supported": "该结论已标记为 supported；所有已登记证据均须保持可访问和可核验。",
        "candidate": "该结论仍为 candidate，证据链可查看，但尚未被提升为已支持结论。",
        "contested": "该结论存在争议；阅读时应同时寻找反证或替代解释。",
        "superseded": "该结论已被后续结论替代，不应用作当前判断的唯一依据。",
    }.get(status, "该结论状态未知，需要人工复核。")
    return {"ok": True, "conclusion": record, "trace": {
        "conclusion": record["statement"],
        "status": status,
        "summary": f"本结论由 {len(evidence_steps)} 个已登记证据支点组成；以下按保存顺序说明每一环的来源、作用和当前可核验状态。",
        "steps": evidence_steps,
        "status_note": status_note,
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
    }}
    # Trim to 50 entries
    if len(ACTIVITY_LOG) > 50:
        del ACTIVITY_LOG[50:]
