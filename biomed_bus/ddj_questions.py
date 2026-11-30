#!/usr/bin/env python3.12
"""叮咚鸡后端 · 研究问题域（立项 / 讨论阶段）。

把原本分裂的两套东西合并成同一个事实来源：
  - 「想法（Idea）」：research 对象 type=idea（读侧兼容）
  - 「科学问题集群」：type=question_cluster + type=question（读侧兼容）
写侧统一为 type=question，具体讨论状态放在 payload 里。

三条硬规则（对应「充分讨论才能进入执行」）：
  1. 讨论期产出可交互问题清单：每个问题可追加讨论记录（内容丰度），可定稿（agreed）；
  2. 问题只有挂上可核验的结果/证据（artifact / analysis / literature / run）才能标记 resolved，
     否则返回 evidence_required——解决判定取决于「结果与证据」，不取决于口头确认；
  3. questions_gate() 判定讨论是否充分：问题数不足 / 无定稿问题 / 有问题零讨论 → 不放行。
"""

import time
import uuid

from ddj_conclusions import _resolve_evidence
from ddj_research import research_list_objects, research_upsert_object
from ddj_store import append_project_event

QUESTION_STATUS = ("discussing", "agreed", "resolved", "parked")
QUESTION_KINDS = ("idea", "question")
MIN_QUESTIONS = 3
MIN_STATEMENT_CHARS = 8
MIN_DISCUSSION_CHARS = 2


def _question_objects(ws):
    """读侧合并：idea / question 都视为研究问题（cluster 仅作分组信息）。"""
    return [obj for obj in research_list_objects(ws).get("objects", [])
            if obj.get("type") in ("idea", "question")]


def _diverge_prompts(seed):
    """把一句研究构想发散成 6 个可讨论的问题草案（原 Idea 树的价值，并入立项模块）。"""
    kernel = str(seed or "未命名研究构想").strip()
    return [
        ("临床/公共卫生价值", f"{kernel} 针对的未满足需求、目标人群和可改变结局是什么？"),
        ("机制与可证伪假设", f"{kernel} 的主要机制假设、竞争解释和可证伪预测是什么？"),
        ("现有证据与缺口", f"应检索哪些研究类型来确认 {kernel} 的新颖性、矛盾证据和证据等级？"),
        ("可行研究设计", f"针对 {kernel}，队列、系统综述、组学或量表验证中哪种设计最能回答核心问题？"),
        ("数据与资源可行性", f"{kernel} 需要哪些数据、样本量、许可、技能和计算资源？"),
        ("关键风险与替代路径", f"若主要假设、数据获取或效应量不成立，{kernel} 的 go/no-go 条件和替代问题是什么？"),
    ]


def questions_diverge(ws, seed):
    """一句构想 → 主问题 + 6 个问题草案（全部进入讨论态，不直接执行）。"""
    kernel = str(seed or "").strip()
    if len(kernel) < 4:
        return {"ok": False, "error": "seed_too_short", "message": "请至少输入 4 个字符的研究构想"}
    root = questions_upsert(ws, {"statement": kernel, "kind": "question", "status": "discussing",
                                 "note": "由一句构想发散出的主问题"})
    if not root.get("ok"):
        return root
    root_id = root["object"]["id"]
    created = []
    for label, prompt in _diverge_prompts(kernel):
        item = questions_upsert(ws, {"statement": prompt, "kind": "question", "status": "discussing",
                                     "parent_id": root_id, "note": f"草案·{label}"})
        if item.get("ok"):
            created.append(item["object"])
    append_project_event(ws, "question.diverged", {"root_id": root_id, "drafts": len(created)})
    return {"ok": True, "root": root["object"], "questions": created}


def _normalize(obj, ws=None):
    payload = obj.get("payload") if isinstance(obj.get("payload"), dict) else {}
    status = str(payload.get("status") or "")
    if status not in QUESTION_STATUS:
        legacy = str(obj.get("status") or "")
        status = {"exploring": "discussing", "draft": "discussing", "confirmed": "agreed",
                  "selected": "agreed", "frozen": "agreed", "completed": "resolved"}.get(legacy, "discussing")
    discussion = payload.get("discussion") if isinstance(payload.get("discussion"), list) else []
    return {
        "id": obj.get("id"),
        "type": obj.get("type"),
        "statement": str(payload.get("statement") or payload.get("text") or "").strip(),
        "kind": str(payload.get("kind") or ("idea" if obj.get("type") == "idea" else "question")),
        "status": status,
        "parent_id": payload.get("parent_id"),
        "cluster_id": payload.get("cluster_id"),
        "hypothesis": payload.get("hypothesis") or "",
        "note": payload.get("note") or "",
        "conclusion_id": payload.get("conclusion_id"),
        "discussion": discussion,
        "evidence": payload.get("evidence") if isinstance(payload.get("evidence"), list) else [],
        "stale_evidence": False,
        "version": obj.get("version"),
        "updated_at": obj.get("updated_at"),
    }


def _with_current_evidence(obj, ws):
    """已解决问题的证据必须**现在仍可核验**；文件被删/改后不得继续算已解决。"""
    item = _normalize(obj, ws)
    if item["status"] == "resolved" and item["evidence"] and ws:
        current = _resolve_evidence(ws, item["evidence"])
        item["evidence"] = current
        item["stale_evidence"] = (not current) or any(not e.get("verifiable") for e in current)
    return item


def questions_gate_from(items):
    """讨论充分性判定（纯函数，便于管线与前端共用同一套规则）。"""
    active = [q for q in items if q.get("status") != "parked"]
    missing = []
    if len(active) < MIN_QUESTIONS:
        missing.append(f"问题清单至少需要 {MIN_QUESTIONS} 个问题（当前 {len(active)}）")
    settled = [q for q in active if q.get("status") in ("agreed", "resolved") and not q.get("stale_evidence")]
    if not settled:
        missing.append("至少需要 1 个问题在充分讨论后定稿（agreed），或凭当前仍有效的证据解决")
    stale = [q for q in active if q.get("stale_evidence")]
    if stale:
        missing.append(f"{len(stale)} 个已解决问题的证据已失效，需要重新提供结果/证据")
    undiscussed = [q for q in active if not q.get("discussion")]
    if undiscussed:
        missing.append(f"{len(undiscussed)} 个问题尚无讨论记录")
    return {"ok": not missing, "missing": missing, "total": len(active),
            "agreed": sum(1 for q in active if q.get("status") == "agreed"),
            "resolved": sum(1 for q in active if q.get("status") == "resolved"),
            "undiscussed": [q.get("id") for q in undiscussed]}


def questions_gate(ws):
    return questions_gate_from([_with_current_evidence(obj, ws) for obj in _question_objects(ws)])


def questions_list(ws):
    """可交互问题清单：问题 + 讨论记录 + 证据 + 门槛判定。"""
    items = [_with_current_evidence(obj, ws) for obj in _question_objects(ws)]
    items.sort(key=lambda q: (str(q.get("updated_at") or ""), str(q.get("id"))))
    summary = {
        "total": len(items),
        "discussing": sum(1 for q in items if q["status"] == "discussing"),
        "agreed": sum(1 for q in items if q["status"] == "agreed"),
        "resolved": sum(1 for q in items if q["status"] == "resolved"),
        "parked": sum(1 for q in items if q["status"] == "parked"),
        "discussed": sum(1 for q in items if q["discussion"]),
        "with_evidence": sum(1 for q in items if q["evidence"]),
    }
    return {"ok": True, "questions": items, "summary": summary, "gate": questions_gate_from(items)}


def _find(ws, question_id):
    for obj in _question_objects(ws):
        if obj.get("id") == question_id:
            return obj
    return None


def _payload_for_update(obj, current, **overrides):
    payload = dict(obj.get("payload") or {})
    payload.update({"statement": current["statement"], "kind": current["kind"],
                    "hypothesis": current["hypothesis"], "parent_id": current["parent_id"],
                    "cluster_id": current["cluster_id"], "conclusion_id": current["conclusion_id"],
                    "discussion": current["discussion"], "evidence": current["evidence"],
                    "note": current["note"]})
    payload.update(overrides)
    return payload


def questions_upsert(ws, payload, question_id=None, expected_version=None, status="draft"):
    if not isinstance(payload, dict):
        return {"ok": False, "error": "invalid_payload"}
    statement = str(payload.get("statement") or "").strip()
    if len(statement) < MIN_STATEMENT_CHARS:
        return {"ok": False, "error": "statement_too_short",
                "message": f"问题描述至少 {MIN_STATEMENT_CHARS} 个字符"}
    kind = str(payload.get("kind") or "question")
    if kind not in QUESTION_KINDS:
        return {"ok": False, "error": "invalid_kind"}
    discussion_status = str(payload.get("status") or "discussing")
    if discussion_status not in QUESTION_STATUS:
        return {"ok": False, "error": "invalid_status"}
    evidence = payload.get("evidence") if isinstance(payload.get("evidence"), list) else []
    if discussion_status == "resolved":
        # 与 questions_resolve 同一把尺子：不能借 upsert 绕过证据校验。
        resolved_evidence = _resolve_evidence(ws, evidence)
        if not resolved_evidence or any(not item.get("verifiable") for item in resolved_evidence):
            return {"ok": False, "error": "evidence_required",
                    "message": "问题只有挂上可核验且未失效的结果/证据后才能标记为已解决",
                    "resolved": resolved_evidence}
        evidence = resolved_evidence
    # 2026-11-25 修复：upsert 是**整对象覆盖**，此前未带 discussion/evidence 就会把历史讨论
    # 和证据清空 —— 表现为"一定稿就变成未讨论"，随后 gate 反而拦住推进。
    # 现在：更新已有问题时，未显式提供的字段沿用旧值（深合并一层）。
    prev = {}
    if question_id:
        try:
            from ddj_research import research_list_objects
            for obj in (research_list_objects(ws, "question").get("objects") or []):
                if str(obj.get("id")) == str(question_id):
                    prev = obj.get("payload") or {}
                    break
        except Exception:  # noqa: BLE001
            prev = {}

    def _keep(key, default, cast=None):
        if key in payload and payload.get(key) is not None:
            val = payload.get(key)
        else:
            val = prev.get(key, default)
        if cast is not None:
            val = cast(val)
        return val

    body = {
        "statement": statement, "kind": kind, "status": discussion_status,
        "hypothesis": str(_keep("hypothesis", ""))[:2000],
        "note": str(_keep("note", ""))[:2000],
        "parent_id": _keep("parent_id", None),
        "cluster_id": _keep("cluster_id", None),
        "conclusion_id": _keep("conclusion_id", None),
        "discussion": _keep("discussion", [], lambda v: v if isinstance(v, list) else []),
        "evidence": (evidence if ("evidence" in payload and isinstance(payload.get("evidence"), list))
                     else (prev.get("evidence") if isinstance(prev.get("evidence"), list) else [])),
    }
    if discussion_status == "resolved" and "evidence" in payload:
        body["evidence"] = evidence
    result = research_upsert_object(ws, "question", body, question_id,
                                    expected_version=expected_version, status=status)
    if result.get("ok"):
        append_project_event(ws, "question.upserted",
                             {"question_id": result["object"]["id"], "status": discussion_status})
    return result


def questions_discuss(ws, question_id, text, by="user"):
    """追加一条讨论记录——立项阶段的内容丰度靠它累积。"""
    note = str(text or "").strip()
    if len(note) < MIN_DISCUSSION_CHARS:
        return {"ok": False, "error": "discussion_too_short"}
    obj = _find(ws, question_id)
    if not obj:
        return {"ok": False, "error": "question_not_found"}
    current = _normalize(obj)
    discussion = current["discussion"] + [{"id": str(uuid.uuid4()), "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                                           "by": str(by or "user")[:40], "text": note[:4000]}]
    payload = _payload_for_update(obj, current, discussion=discussion)
    result = research_upsert_object(ws, obj["type"], payload, obj["id"], expected_version=obj["version"])
    if result.get("ok"):
        append_project_event(ws, "question.discussed", {"question_id": obj["id"], "chars": len(note)})
    return result


def questions_resolve(ws, question_id, evidence, note=""):
    """解决判定取决于「结果与证据」：无可核验证据一律拒绝。"""
    obj = _find(ws, question_id)
    if not obj:
        return {"ok": False, "error": "question_not_found"}
    resolved = _resolve_evidence(ws, evidence)
    if not resolved or any(not item.get("verifiable") for item in resolved):
        return {"ok": False, "error": "evidence_required",
                "message": "解决该问题前，至少需要一项可核验且未失效的结果/证据（artifact/analysis/literature/run）",
                "resolved": resolved}
    current = _normalize(obj)
    payload = _payload_for_update(obj, current, status="resolved", evidence=resolved,
                                  note=str(note or "")[:2000],
                                  resolved_at=time.strftime("%Y-%m-%dT%H:%M:%S"))
    result = research_upsert_object(ws, obj["type"], payload, obj["id"],
                                    expected_version=obj["version"], status="confirmed")
    if result.get("ok"):
        append_project_event(ws, "question.resolved",
                             {"question_id": obj["id"], "evidence_count": len(resolved)})
    return result


def questions_reopen(ws, question_id, reason=""):
    obj = _find(ws, question_id)
    if not obj:
        return {"ok": False, "error": "question_not_found"}
    current = _normalize(obj)
    discussion = current["discussion"] + [{"id": str(uuid.uuid4()), "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                                           "by": "system",
                                           "text": f"重开讨论：{str(reason or '未说明原因')[:400]}"}]
    payload = _payload_for_update(obj, current, status="discussing", discussion=discussion)
    result = research_upsert_object(ws, obj["type"], payload, obj["id"],
                                    expected_version=obj["version"], status="draft")
    if result.get("ok"):
        append_project_event(ws, "question.reopened", {"question_id": obj["id"]})
    return result
