#!/usr/bin/env python3.12
"""叮咚鸡后端 · 计划日程域（scheduler）：预览/启动/tick/取消。"""

import hashlib
import json
import os
import uuid
import threading
import time

from ddj_agent import AGENT as _AGENT_ADAPTER
from ddj_common import _PERSISTENCE_LOCK, atomic_write_json as _atomic_write_json
from ddj_research import _research_connection, _research_project_id, research_list_objects
from ddj_runs import cancel_registered_run, submit_registered_run
from ddj_store import _run_by_id, append_project_event, pipeline_load
from ddj_state import record_activity


_SCHEDULE_THREADS = {}


def _schedule_path(workspace):
    return os.path.join(workspace, '工程文件', '.ddj_schedule.json')


def schedule_status(workspace):
    try:
        with open(_schedule_path(workspace), encoding='utf-8') as source:
            job = json.load(source)
    except FileNotFoundError:
        return {'ok': True, 'job': None}
    except (OSError, ValueError) as error:
        return {'ok': False, 'error': 'schedule_read_failed', 'message': str(error)}
    if job.get('status') == 'active' and not _SCHEDULE_THREADS.get(os.path.realpath(workspace), False):
        job = {**job, 'status': 'interrupted', 'message': '调度服务已中断；先核对在途运行，禁止自动重复提交。'}
    return {'ok': True, 'job': job}


def schedule_preview(workspace, plan_id):
    conn = _research_connection(workspace)
    try:
        rows = conn.execute("SELECT o.payload_json FROM objects o JOIN relations r ON r.target_id=o.id WHERE r.source_id=? AND r.kind='contains' AND r.project_id=? AND o.type='task' ORDER BY o.rowid", (plan_id, _research_project_id(workspace))).fetchall()
        tasks = [json.loads(row['payload_json']) for row in rows]
        digest = hashlib.sha256(json.dumps(tasks, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        return {'ok': bool(tasks), 'tasks': tasks, 'task_digest': digest, 'model_required': any(t.get('executor') in ('codex_agent', 'conclusion_extract') for t in tasks)}
    finally:
        conn.close()


def _schedule_save(workspace, job):
    job['updated_at'] = time.strftime('%Y-%m-%dT%H:%M:%S')
    _atomic_write_json(_schedule_path(workspace), job)


def schedule_start(workspace, plan_id, expected_version, cloud_authorized=False, task_digest=None):
    """Explicit user-started local batch. Unsupported agents fail closed."""
    with _PERSISTENCE_LOCK:
        current = schedule_status(workspace)
        if _SCHEDULE_THREADS.get(os.path.realpath(workspace)):
            return {'ok': False, 'error': 'scheduler_still_running'}
        if not current['ok']:
            return current
        if current['job'] and current['job']['status'] not in ('completed', 'cancelled'):
            return {'ok': False, 'error': 'schedule_exists_review_or_cancel_first'}
        if current['job'] and any((_run_by_id(workspace, t.get('run_id'))[1] or {}).get('status') in ('queued', 'running', 'cancel_requested') for t in current['job']['tasks'] if t.get('run_id')):
            return {'ok': False, 'error': 'previous_run_not_settled'}
        conn = _research_connection(workspace)
        try:
            pid = _research_project_id(workspace)
            plan = conn.execute("SELECT * FROM objects WHERE id=? AND project_id=? AND type='plan'", (plan_id, pid)).fetchone()
            if not plan or type(expected_version) is not int or plan['version'] != expected_version:
                return {'ok': False, 'error': 'plan_missing_or_stale'}
            rows = conn.execute("SELECT o.* FROM objects o JOIN relations r ON r.target_id=o.id WHERE r.source_id=? AND r.kind='contains' AND r.project_id=? AND o.type='task' ORDER BY o.rowid", (plan_id, pid)).fetchall()
            tasks = [{'id': r['id'], 'version': r['version'], 'payload': json.loads(r['payload_json']), 'status': 'pending'} for r in rows]
        finally:
            conn.close()
        if not tasks:
            return {'ok': False, 'error': 'empty_plan'}
        if any(t['payload'].get('executor') in ('codex_agent', 'conclusion_extract') for t in tasks):
            if task_digest != schedule_preview(workspace, plan_id)['task_digest']:
                return {'ok': False, 'error': 'task_approval_snapshot_changed'}
        for index, task in enumerate(tasks):
            payload = task['payload']
            deps = payload.get('depends_on', [])
            is_agent = payload.get('executor') in ('codex_agent', 'conclusion_extract')
            if payload.get('executor') not in ('stats_report', 'figure_audit', 'codex_agent', 'conclusion_extract', 'citation_audit'):
                return {'ok': False, 'error': 'executor_not_connected', 'task_id': task['id'], 'executor': payload.get('executor')}
            if is_agent:
                if cloud_authorized is not True:
                    return {'ok': False, 'error': 'explicit_model_data_authorization_required'}
                try:
                    _AGENT_ADAPTER.validate_contract(workspace, payload.get('input_contract'), allow_missing=bool(payload.get('depends_on')))
                except (OSError, ValueError) as error:
                    return {'ok': False, 'error': str(error)}
            if (not is_agent and payload.get('input_contract')) or payload.get('output_contract'):
                return {'ok': False, 'error': 'custom_contract_not_supported_by_legacy_executor', 'task_id': task['id']}
            if not isinstance(deps, list) or any(type(d) is not int or not 0 <= d < index for d in deps):
                return {'ok': False, 'error': 'invalid_dependencies'}
        pipeline = pipeline_load(workspace)
        if not pipeline:
            return {'ok': False, 'error': 'pipeline_required'}
        job = {'id': str(uuid.uuid4()), 'plan_id': plan_id, 'plan_version': expected_version, 'pipeline': pipeline,
               'status': 'active', 'cloud_authorized': cloud_authorized is True, 'acceptance_mode': 'executor_result_only_not_scientific_review', 'tasks': tasks, 'created_at': time.strftime('%Y-%m-%dT%H:%M:%S')}
        _schedule_save(workspace, job)
        key = os.path.realpath(workspace)
        _SCHEDULE_THREADS[key] = True
        def loop():
            try:
                while schedule_tick(workspace):
                    time.sleep(1)
            except Exception as error:
                with _PERSISTENCE_LOCK:
                    loaded = schedule_status(workspace)
                    if loaded.get('job'):
                        loaded['job'].update(status='blocked', error=str(error)[:500])
                        _schedule_save(workspace, loaded['job'])
            finally:
                _SCHEDULE_THREADS.pop(key, None)
        threading.Thread(target=loop, daemon=True).start()
        return {'ok': True, 'job': job}


def schedule_tick(workspace):
    with _PERSISTENCE_LOCK:
        loaded = schedule_status(workspace)
        job = loaded.get('job')
        if not loaded['ok'] or not job or job['status'] != 'active':
            return False
        pipeline = pipeline_load(workspace)
        # Any control-plane edit invalidates this batch's original authorization.
        if pipeline != job['pipeline']:
            job.update(status='blocked', error='pipeline_changed_review_required')
            _schedule_save(workspace, job)
            return False
        objects = {o['id']: o for o in research_list_objects(workspace)['objects']}
        if objects.get(job['plan_id'], {}).get('version') != job['plan_version'] or any(objects.get(t['id'], {}).get('version') != t['version'] for t in job['tasks']):
            job.update(status='blocked', error='plan_or_task_changed')
            _schedule_save(workspace, job)
            return False
        for task in job['tasks']:
            if task['status'] == 'running':
                _, run = _run_by_id(workspace, task['run_id'])
                if run and run['status'] in ('queued', 'running', 'cancel_requested'):
                    return True
                if not run or run['status'] != 'succeeded':
                    task['status'] = 'failed'
                    job.update(status='blocked', error='run_failed_or_missing')
                    _schedule_save(workspace, job)
                    return False
                task.update(status='completed', result=run.get('result'))
                _schedule_save(workspace, job)
        ready = next((t for t in job['tasks'] if t['status'] == 'pending' and all(job['tasks'][d]['status'] == 'completed' for d in t['payload'].get('depends_on', []))), None)
        if not ready:
            job['status'] = 'completed' if all(t['status'] == 'completed' for t in job['tasks']) else 'blocked'
            _schedule_save(workspace, job)
            append_project_event(workspace, 'schedule.finished', {'id': job['id'], 'status': job['status']})
            return False
        step = next((s for s in pipeline.get('steps', []) if s['id'] == pipeline.get('current_step')), None)
        # These legacy executors scan whole result folders. Refuse constrained
        # steps until they support per-file enforcement, rather than bypass gates.
        if not step or step.get('blocked_paths'):
            job.update(status='blocked', error='executor_cannot_enforce_step_paths')
            _schedule_save(workspace, job)
            return False
        ready['status'] = 'dispatching'
        _schedule_save(workspace, job)  # Crash here requires review, never resubmit silently.
        is_agent = ready['payload']['executor'] in ('codex_agent', 'conclusion_extract')
        task_input = {**ready['payload'].get('input_contract', {}), 'cloud_authorized': job.get('cloud_authorized', False)} if is_agent else {'cloud_authorized': False}
        result = submit_registered_run(workspace, ready['payload']['executor'], task_input)
        if not result.get('ok'):
            job.update(status='blocked', error=result.get('error'))
        else:
            ready.update(status='running', run_id=result['run']['run_id'])
        _schedule_save(workspace, job)
        return job['status'] == 'active'


def schedule_cancel(workspace):
    with _PERSISTENCE_LOCK:
        loaded = schedule_status(workspace)
        job = loaded.get('job')
        if not loaded['ok'] or not job:
            return loaded
        for task in job['tasks']:
            if task.get('run_id') and task['status'] == 'running':
                cancel_registered_run(workspace, task['run_id'])
        job['status'] = 'cancelled'
        _schedule_save(workspace, job)
        return {'ok': True, 'job': job}


# ── Item Row Rendering ──────────────────────────────────────────────

# ── Item Row Rendering ──────────────────────────────────────────────

# ── Main Self-Check Orchestrator ────────────────────────────────────

# ── HTML Rendering ──────────────────────────────────────────────────

# ── API JSON Helpers ────────────────────────────────────────────────

# ── 审计链 / 知识库 / 交接班 / 绘图（完整移植自 VSCode 扩展 pipeline.ts · knowledgeBase.ts · handoff.ts）──



# ── B2/B3 工件指纹与审计 ──
