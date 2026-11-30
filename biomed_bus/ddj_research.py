#!/usr/bin/env python3.12
"""叮咚鸡后端 · 科研对象域（项目级事务存储 R1）。

对象/关系版本化存储（SQLite + outbox 幂等）、问题簇与研究计划创建。
依赖 ddj_common（持久化锁）与 ddj_store（事件日志、管线状态）。
"""

import json
import os
import sqlite3
import time
import uuid

from ddj_common import _PERSISTENCE_LOCK
from ddj_store import append_project_event, pipeline_load


# ── 科学研究对象：项目级事务存储（R1） ────────────────────────────
RESEARCH_OBJECT_TYPES = frozenset({
    "research_cycle", "idea", "question_cluster", "question", "plan",
    "task", "artifact_version", "study", "report", "evidence_link",
    "conclusion", "decision", "audit_check", "manuscript", "claim",
})
RESEARCH_RELATION_TYPES = frozenset({
    "contains", "answers", "depends_on", "supports", "contradicts",
    "uses_data", "produces", "derived_from", "maps_to", "supersedes",
})
RESEARCH_STATUS = frozenset({"draft", "exploring", "confirmed", "active", "frozen", "completed", "stale", "archived"})


def _research_project_id(workspace):
    state = pipeline_load(workspace)
    return (state or {}).get("project_id") or str(uuid.uuid5(uuid.NAMESPACE_URL, "ddj:" + os.path.realpath(workspace)))


def _research_db_path(workspace):
    return os.path.join(workspace, "工程文件", ".ddj", "research.sqlite")


def _research_connection(workspace):
    db_path = _research_db_path(workspace)
    os.makedirs(os.path.dirname(db_path), exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS objects (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL, type TEXT NOT NULL,
          version INTEGER NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_objects_project_type ON objects(project_id, type, updated_at DESC);
        CREATE TABLE IF NOT EXISTS object_revisions (
          object_id TEXT NOT NULL, version INTEGER NOT NULL, snapshot_json TEXT NOT NULL,
          PRIMARY KEY(object_id, version)
        );
        CREATE TABLE IF NOT EXISTS relations (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_id TEXT NOT NULL,
          target_id TEXT NOT NULL, kind TEXT NOT NULL, payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY(source_id) REFERENCES objects(id), FOREIGN KEY(target_id) REFERENCES objects(id)
        );
        CREATE INDEX IF NOT EXISTS idx_relations_source ON relations(project_id, source_id);
        CREATE INDEX IF NOT EXISTS idx_relations_target ON relations(project_id, target_id);
        CREATE TABLE IF NOT EXISTS commands (
          project_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, result_json TEXT NOT NULL,
          created_at TEXT NOT NULL, PRIMARY KEY(project_id, idempotency_key)
        );
        CREATE TABLE IF NOT EXISTS event_outbox (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL, event_type TEXT NOT NULL,
          payload_json TEXT NOT NULL, created_at TEXT NOT NULL, delivered_at TEXT
        );
    """)
    return conn


def _research_flush_outbox(workspace):
    """Deliver committed object events to the existing append-only project ledger."""
    with _PERSISTENCE_LOCK:
        conn = _research_connection(workspace)
        try:
            pending = conn.execute("SELECT * FROM event_outbox WHERE delivered_at IS NULL ORDER BY created_at").fetchall()
            for event in pending:
                append_project_event(workspace, event["event_type"], json.loads(event["payload_json"]))
                conn.execute("UPDATE event_outbox SET delivered_at=? WHERE id=?", (time.strftime("%Y-%m-%dT%H:%M:%S"), event["id"]))
            conn.commit()
        finally:
            conn.close()


def research_upsert_object(workspace, object_type, payload, object_id=None, expected_version=None,
                           idempotency_key=None, status="draft"):
    """Single writer for research objects with version and idempotency semantics."""
    if not isinstance(object_type, str) or object_type not in RESEARCH_OBJECT_TYPES:
        return {"ok": False, "error": "invalid_object_type"}
    if not isinstance(status, str) or status not in RESEARCH_STATUS or not isinstance(payload, dict):
        return {"ok": False, "error": "invalid_object",
                "message": ("status 只接受对象级版本态："
                            + "/".join(sorted(RESEARCH_STATUS))
                            + "；科学问题的讨论态（discussing/agreed/resolved/parked）应放在 payload.status，"
                              "不要放进 object 的 status 字段"),
                "allowed_status": sorted(RESEARCH_STATUS)}
    if expected_version is not None and (type(expected_version) is not int or expected_version < 1):
        return {"ok": False, "error": "invalid_expected_version"}
    if idempotency_key is not None and (not isinstance(idempotency_key, str) or not idempotency_key or len(idempotency_key) > 128):
        return {"ok": False, "error": "invalid_idempotency_key"}
    # 「后续再研究」必须能追溯到来源结论：校验 id 是否存在，缺快照时按结论库自动补
    if object_type == "research_cycle" and isinstance(payload, dict) \
            and str(payload.get("workflow_kind") or "") == "continuation":
        ids = payload.get("source_conclusion_ids")
        if not isinstance(ids, list) or not ids:
            return {"ok": False, "error": "source_conclusion_required",
                    "message": ("workflow_kind=continuation 必须带 source_conclusion_ids（来源结论 id 数组）；"
                                "先用 GET /api/conclusions 查 id")}
        try:
            from ddj_conclusions import conclusions_load
            known = {str(c.get("id")): c for c in (conclusions_load(workspace).get("conclusions") or [])}
        except Exception:  # noqa: BLE001
            known = {}
        missing = [str(i) for i in ids if str(i) not in known]
        if missing:
            return {"ok": False, "error": "source_conclusion_not_found",
                    "message": "这些来源结论 id 不在结论库里：" + ", ".join(missing[:5]),
                    "missing": missing}
        payload = dict(payload)
        if not isinstance(payload.get("source_conclusion_snapshot"), list) or not payload.get("source_conclusion_snapshot"):
            payload["source_conclusion_snapshot"] = [
                {"id": str(i), "statement": str(known[str(i)].get("statement") or ""),
                 "status": str(known[str(i)].get("status") or ""),
                 "evidence_count": len(known[str(i)].get("evidence") or []),
                 "captured_at": time.strftime("%Y-%m-%dT%H:%M:%S")}
                for i in ids
            ]

    project_id = _research_project_id(workspace)
    with _PERSISTENCE_LOCK:
        conn = _research_connection(workspace)
        try:
            if idempotency_key:
                prior = conn.execute("SELECT result_json FROM commands WHERE project_id=? AND idempotency_key=?", (project_id, idempotency_key)).fetchone()
                if prior:
                    result = json.loads(prior["result_json"])
                    result["idempotent_replay"] = True
                    return result
            now = time.strftime("%Y-%m-%dT%H:%M:%S")
            row = conn.execute("SELECT * FROM objects WHERE id=? AND project_id=?", (object_id, project_id)).fetchone() if object_id else None
            if object_id and not row:
                return {"ok": False, "error": "object_not_found"}
            if row and row["type"] != object_type:
                return {"ok": False, "error": "object_type_mismatch"}
            if row and expected_version is None:
                return {"ok": False, "error": "expected_version_required",
                        "message": f"更新已有对象必须带 expected_version（当前版本 {row['version']}）",
                        "current_version": row["version"]}
            if row and expected_version is not None and int(expected_version) != int(row["version"]):
                return {"ok": False, "error": "stale_object_version",
                        "message": (f"版本已变化（你传 {expected_version}，当前 {row['version']}）——"
                                    "讨论/编辑都会让版本 +1，请重新 GET 后再提交；不要删了重建"),
                        "version": row["version"], "current_version": row["version"]}
            oid = object_id or str(uuid.uuid4())
            version = int(row["version"]) + 1 if row else 1
            if row:
                conn.execute("INSERT OR IGNORE INTO object_revisions VALUES(?,?,?)",
                             (row["id"], row["version"], json.dumps(dict(row), ensure_ascii=False)))
                conn.execute("UPDATE objects SET version=?, status=?, payload_json=?, updated_at=? WHERE id=?", (version, status, json.dumps(payload, ensure_ascii=False), now, oid))
            else:
                conn.execute("INSERT INTO objects(id,project_id,type,version,status,payload_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                             (oid, project_id, object_type, version, status, json.dumps(payload, ensure_ascii=False), now, now))
            event_payload = {"project_id": project_id, "object_id": oid, "object_type": object_type, "version": version, "status": status}
            conn.execute("INSERT INTO event_outbox(id,project_id,event_type,payload_json,created_at) VALUES(?,?,?,?,?)",
                         (str(uuid.uuid4()), project_id, "research.object.upserted", json.dumps(event_payload, ensure_ascii=False), now))
            result = {"ok": True, "object": {"id": oid, "project_id": project_id, "type": object_type, "version": version, "status": status, "payload": payload, "updated_at": now}}
            if idempotency_key:
                conn.execute("INSERT INTO commands(project_id,idempotency_key,result_json,created_at) VALUES(?,?,?,?)",
                             (project_id, idempotency_key, json.dumps(result, ensure_ascii=False), now))
            conn.commit()
        finally:
            conn.close()
    _research_flush_outbox(workspace)
    return result


def research_link_objects(workspace, source_id, target_id, kind, payload=None):
    if kind not in RESEARCH_RELATION_TYPES:
        return {"ok": False, "error": "invalid_relation_type"}
    project_id = _research_project_id(workspace)
    with _PERSISTENCE_LOCK:
        conn = _research_connection(workspace)
        try:
            found = conn.execute("SELECT COUNT(*) AS count FROM objects WHERE project_id=? AND id IN (?,?)", (project_id, source_id, target_id)).fetchone()["count"]
            if found != 2:
                return {"ok": False, "error": "relation_object_not_found"}
            relation = {"id": str(uuid.uuid4()), "project_id": project_id, "source_id": source_id, "target_id": target_id, "kind": kind, "payload": payload if isinstance(payload, dict) else {}}
            conn.execute("INSERT INTO relations(id,project_id,source_id,target_id,kind,payload_json,created_at) VALUES(?,?,?,?,?,?,?)",
                         (relation["id"], project_id, source_id, target_id, kind, json.dumps(relation["payload"], ensure_ascii=False), time.strftime("%Y-%m-%dT%H:%M:%S")))
            conn.commit()
            return {"ok": True, "relation": relation}
        finally:
            conn.close()


def research_list_objects(workspace, object_type=None):
    project_id = _research_project_id(workspace)
    conn = _research_connection(workspace)
    try:
        query = "SELECT * FROM objects WHERE project_id=?" + (" AND type=?" if object_type else "") + " ORDER BY updated_at DESC"
        rows = conn.execute(query, (project_id, object_type) if object_type else (project_id,)).fetchall()
        return {"ok": True, "project_id": project_id, "objects": [{"id": row["id"], "type": row["type"], "version": row["version"], "status": row["status"], "payload": json.loads(row["payload_json"]), "created_at": row["created_at"], "updated_at": row["updated_at"]} for row in rows]}
    finally:
        conn.close()


def research_create_plan(workspace, title, cluster_id, tasks, rationale="", idempotency_key=None):
    """Create an immutable first plan revision and its task dependency graph."""
    if not isinstance(title, str) or len(title.strip()) < 8:
        return {"ok": False, "error": "plan_title_too_short",
                "message": "计划标题至少 8 个字符"}
    if not isinstance(tasks, list) or not tasks:
        return {"ok": False, "error": "tasks_required"}
    if any(not isinstance(task, dict) or len(str(task.get("title", "")).strip()) < 3 for task in tasks):
        return {"ok": False, "error": "invalid_task"}
    for index, task in enumerate(tasks):
        deps = task.get("depends_on", [])
        if not isinstance(deps, list) or any(not isinstance(dep, int) or dep < 0 or dep >= index for dep in deps):
            return {"ok": False, "error": "invalid_task_dependency", "task_index": index}
    if idempotency_key is not None and (not isinstance(idempotency_key, str) or not idempotency_key or len(idempotency_key) > 128):
        return {"ok": False, "error": "invalid_idempotency_key"}
    project_id = _research_project_id(workspace)
    with _PERSISTENCE_LOCK:
        conn = _research_connection(workspace)
        try:
            if idempotency_key:
                prior = conn.execute("SELECT result_json FROM commands WHERE project_id=? AND idempotency_key=?", (project_id, idempotency_key)).fetchone()
                if prior:
                    result = json.loads(prior["result_json"])
                    result["idempotent_replay"] = True
                    return result
            cluster = conn.execute("SELECT * FROM objects WHERE id=? AND project_id=? AND type IN ('question','question_cluster')", (cluster_id, project_id)).fetchone()
            if not cluster:
                return {"ok": False, "error": "question_or_cluster_not_found",
                        "message": ("计划必须绑定到一个已存在的科学问题或问题簇：把 cluster_id 设为 "
                                    "GET /api/v1/research/objects?type=question 返回的某个 id"
                                    "（文件式的 project 问题清单与 SQLite 对象库不是同一批，需先 upsert 成对象）")}
            now = time.strftime("%Y-%m-%dT%H:%M:%S")
            plan_id = str(uuid.uuid4())
            plan_payload = {"title": title.strip(), "cluster_id": cluster_id, "rationale": str(rationale or "")[:2000], "task_count": len(tasks), "revision": 1}
            plan = {"id": plan_id, "project_id": project_id, "type": "plan", "version": 1, "status": "draft", "payload": plan_payload, "updated_at": now}
            conn.execute("INSERT INTO objects(id,project_id,type,version,status,payload_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                         (plan_id, project_id, "plan", 1, "draft", json.dumps(plan_payload, ensure_ascii=False), now, now))
            conn.execute("INSERT INTO relations(id,project_id,source_id,target_id,kind,payload_json,created_at) VALUES(?,?,?,?,?,?,?)",
                         (str(uuid.uuid4()), project_id, plan_id, cluster_id, "derived_from", "{}", now))
            created = []
            for index, task in enumerate(tasks):
                task_id = str(uuid.uuid4())
                task_payload = {"title": task["title"].strip(), "acceptance": str(task.get("acceptance", ""))[:2000], "input_contract": task.get("input_contract", {}), "output_contract": task.get("output_contract", {}), "depends_on": task.get("depends_on", []), "executor": task.get("executor", "unassigned")}
                item = {"id": task_id, "project_id": project_id, "type": "task", "version": 1, "status": "draft", "payload": task_payload, "updated_at": now}
                conn.execute("INSERT INTO objects(id,project_id,type,version,status,payload_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                             (task_id, project_id, "task", 1, "draft", json.dumps(task_payload, ensure_ascii=False), now, now))
                conn.execute("INSERT INTO relations(id,project_id,source_id,target_id,kind,payload_json,created_at) VALUES(?,?,?,?,?,?,?)",
                             (str(uuid.uuid4()), project_id, plan_id, task_id, "contains", "{}", now))
                for dependency_index in task_payload["depends_on"]:
                    conn.execute("INSERT INTO relations(id,project_id,source_id,target_id,kind,payload_json,created_at) VALUES(?,?,?,?,?,?,?)",
                                 (str(uuid.uuid4()), project_id, task_id, created[dependency_index]["id"], "depends_on", "{}", now))
                created.append(item)
            event_payload = {"project_id": project_id, "plan_id": plan_id, "cluster_id": cluster_id, "task_ids": [item["id"] for item in created]}
            conn.execute("INSERT INTO event_outbox(id,project_id,event_type,payload_json,created_at) VALUES(?,?,?,?,?)",
                         (str(uuid.uuid4()), project_id, "research.plan.created", json.dumps(event_payload, ensure_ascii=False), now))
            result = {"ok": True, "plan": plan, "tasks": created}
            if idempotency_key:
                conn.execute("INSERT INTO commands(project_id,idempotency_key,result_json,created_at) VALUES(?,?,?,?)",
                             (project_id, idempotency_key, json.dumps(result, ensure_ascii=False), now))
            conn.commit()
        finally:
            conn.close()
    _research_flush_outbox(workspace)
    return result
