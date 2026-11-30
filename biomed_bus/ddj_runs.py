#!/usr/bin/env python3.12
"""叮咚鸡后端 · 运行任务域（runs）：提交/列表/取消/重试 + 后台执行。

依赖 ddj_store（运行记录/事件）、ddj_state（线程池）、ddj_vision/stats/conclusions（具体任务）。
"""

import time
import uuid

from ddj_agent import AGENT as _AGENT_ADAPTER
from ddj_common import _PERSISTENCE_LOCK, atomic_write_json as _atomic_write_json
from ddj_state import RUN_EXECUTOR as _RUN_EXECUTOR
from ddj_store import _read_runs, _run_by_id, _write_runs, append_project_event, pipeline_load
from ddj_citations import CITATIONS as _CITATIONS
from ddj_stats import stats_report
from ddj_vision import audit_figures
from ddj_conclusions import conclusions_load, conclusions_upsert


def _execute_registered_run(workspace, run_id):
    with _PERSISTENCE_LOCK:
        runs, run = _run_by_id(workspace, run_id)
        if not run or run.get("status") != "queued":
            return
        run["status"] = "running"
        run["started_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        _write_runs(workspace, runs)
        append_project_event(workspace, "run.started", {"run_id": run_id, "task_type": run.get("task_type")})
    try:
        if run["task_type"] == "stats_report":
            result = stats_report(workspace)
        elif run["task_type"] == "figure_audit":
            # Cloud vision requires an explicit task-level authorization.
            result = audit_figures(workspace, ai=bool(run.get("input", {}).get("cloud_authorized", False)))
        elif run['task_type'] == 'citation_audit':
            def citation_cancelled():
                with _PERSISTENCE_LOCK:
                    _, latest = _run_by_id(workspace, run_id)
                    return not latest or latest['status'] == 'cancel_requested'
            result = _CITATIONS.audit(workspace, _atomic_write_json, cancelled=citation_cancelled,
                                      force=run.get('input', {}).get('force') is True)
        elif run['task_type'] in ('codex_agent', 'conclusion_extract'):
            def is_cancelled():
                with _PERSISTENCE_LOCK:
                    _, latest = _run_by_id(workspace, run_id)
                    return not latest or latest['status'] == 'cancel_requested'
            result = _AGENT_ADAPTER.execute_agent(workspace, run['input'], is_cancelled)
            if not is_cancelled():
                result['candidate_claims'] = result.pop('claims', [])
        else:
            raise ValueError("unsupported_task_type")
        ok = bool(result.get("ok", True))
        with _PERSISTENCE_LOCK:
            runs, current = _run_by_id(workspace, run_id)
            if not current:
                return
            cancelled = current.get("status") == "cancel_requested"
            current["status"] = "cancelled" if cancelled else ("succeeded" if ok else "failed")
            current["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            if not cancelled:
                current["result"] = result
                if ok and run['task_type'] in ('codex_agent', 'conclusion_extract'):
                    # Persist extraction output before insertion; partial failures
                    # retain the source run and never promote to supported.
                    _write_runs(workspace, runs)
                    saved = []
                    for claim in result.get('candidate_claims', []):
                        prior = next((c for c in conclusions_load(workspace).get('conclusions', []) if c.get('statement') == claim['statement'] and {e.get('ref') for e in c.get('evidence', []) if e.get('type') == 'analysis'} == set(claim['evidence'])), None)
                        if prior:
                            saved.append({'ok': True, 'existing_conclusion_id': prior['id']})
                            continue
                        evidence = [{'type': 'analysis', 'ref': ref, 'note': '智能体自动提取；待科学复核'} for ref in claim['evidence']]
                        evidence.append({'type': 'run', 'ref': run_id, 'note': '候选结论提取来源'})
                        inserted = conclusions_upsert(workspace, claim['statement'], evidence, status='candidate')
                        if not inserted.get('ok'):
                            raise ValueError('candidate_insertion_failed')
                        saved.append(inserted)
                    result['saved_candidates'] = saved
            if cancelled:
                current["error"] = "任务已请求取消；底层执行完成后结果未作为研究产物接受"
            elif not ok:
                current["error"] = str(result.get("msg") or result.get("error") or "任务失败")[:500]
            _write_runs(workspace, runs)
            append_project_event(workspace, "run.finished", {"run_id": run_id, "status": current["status"]})
    except Exception as e:
        with _PERSISTENCE_LOCK:
            runs, current = _run_by_id(workspace, run_id)
            if current:
                current["status"] = "failed"
                current["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
                current["error"] = str(e)[:500]
                _write_runs(workspace, runs)
                append_project_event(workspace, "run.finished", {"run_id": run_id, "status": "failed", "error": str(e)[:200]})


def submit_registered_run(workspace, task_type, task_input=None):
    if task_type not in ("stats_report", "figure_audit", 'codex_agent', 'conclusion_extract', 'citation_audit'):
        return {"ok": False, "error": "unsupported_task_type"}
    task_input = task_input if isinstance(task_input, dict) else {}
    if task_type in ('codex_agent', 'conclusion_extract'):
        if task_input.get('cloud_authorized') is not True:
            return {'ok': False, 'error': 'explicit_model_data_authorization_required'}
        try:
            _AGENT_ADAPTER.validate_contract(workspace, task_input)
        except (OSError, ValueError) as error:
            return {'ok': False, 'error': str(error)}
    run_id = str(uuid.uuid4())
    with _PERSISTENCE_LOCK:
        runs = _read_runs(workspace)
        if task_type == 'citation_audit':
            active = next((r for r in runs if r.get('task_type') == task_type and r.get('status') in ('queued', 'running', 'cancel_requested')), None)
            if active:
                return {'ok': True, 'run': active, 'existing': True}
        run = {"run_id": run_id, "project_id": (pipeline_load(workspace) or {}).get("project_id", ""),
               "task_type": task_type, "input": ({'force': task_input.get('force') is True} if task_type == 'citation_audit' else dict(task_input) if task_type in ('codex_agent', 'conclusion_extract') else {"cloud_authorized": bool(task_input.get("cloud_authorized", False))}),
               "status": "queued", "created_at": time.strftime("%Y-%m-%dT%H:%M:%S")}
        runs.append(run)
        _write_runs(workspace, runs)
        append_project_event(workspace, "run.queued", {"run_id": run_id, "task_type": task_type})
    _RUN_EXECUTOR.submit(_execute_registered_run, workspace, run_id)
    return {"ok": True, "run": run}


def list_registered_runs(workspace, limit=50):
    runs = _read_runs(workspace)
    try:
        limit = int(limit)
    except (TypeError, ValueError):
        limit = 50
    return {"ok": True, "runs": runs[-max(1, min(limit, 200)):]} 


def cancel_registered_run(workspace, run_id):
    with _PERSISTENCE_LOCK:
        runs, run = _run_by_id(workspace, run_id)
        if not run:
            return {"ok": False, "error": "no_run"}
        if run.get("status") == "queued":
            run["status"] = "cancelled"
            run["finished_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        elif run.get("status") == "running":
            run["status"] = "cancel_requested"
        else:
            return {"ok": False, "error": "not_cancellable", "status": run.get("status")}
        _write_runs(workspace, runs)
        append_project_event(workspace, "run.cancel_requested", {"run_id": run_id, "status": run["status"]})
        return {"ok": True, "run": run}


def retry_registered_run(workspace, run_id):
    runs, run = _run_by_id(workspace, run_id)
    if not run:
        return {"ok": False, "error": "no_run"}
    if run.get("status") not in ("failed", "cancelled", "interrupted"):
        return {"ok": False, "error": "not_retryable", "status": run.get("status")}
    result = submit_registered_run(workspace, run.get("task_type"), run.get("input"))
    if result.get("ok"):
        result["retry_of"] = run_id
    return result
