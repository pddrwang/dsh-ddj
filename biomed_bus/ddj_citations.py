#!/usr/bin/env python3.12
"""叮咚鸡后端 · 引用核验域：装载 citation_verification 并提供跨库核验状态视图。"""

import importlib.util
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location('ddj_citation_verification', Path(__file__).with_name('citation_verification.py'))
CITATIONS = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(CITATIONS)
_CITATIONS = CITATIONS  # 兼容既有函数体里的引用名


def citation_status(workspace, auto_start=False):
    """Per-reference cross-database verification state (fail-closed).

    ``passed`` is true only when a fresh, complete report verifies every
    reference from two independent databases.  The returned ``results`` are a
    compact view for the extension UI; the authoritative report with raw
    provider payloads stays in 工程文件/citation_verification.json.
    """
    snapshot = _CITATIONS.collect(workspace)
    prior = _CITATIONS.load_report(workspace)
    current = _CITATIONS.is_current(prior, snapshot)
    result = {'ok': True, 'passed': bool(current and prior.get('passed') is True),
              'status': 'complete' if current and prior.get('complete') else 'pending',
              'reference_count': len(snapshot['entries']), 'coverage_issues': snapshot['issues'],
              'counts': prior.get('counts', {}) if isinstance(prior.get('counts'), dict) else {},
              'report_path': _CITATIONS.REPORT,
              'fingerprint': snapshot['fingerprint'],
              'checked_at': prior.get('finished_at') if isinstance(prior, dict) else None,
              'stale': not current,
              'results': [_CITATIONS.view(r) for r in prior.get('results', []) if isinstance(r, dict)] if isinstance(prior.get('results'), list) else []}
    if not snapshot['entries']:
        result.update(passed=False, status='needs_references')
    elif auto_start and (not current or not prior.get('complete')):
        from ddj_runs import submit_registered_run  # 惰性导入破环：runs 反向依赖本模块的 CITATIONS
        queued = submit_registered_run(workspace, 'citation_audit')
        result.update(status='pending', run_id=queued.get('run', {}).get('run_id'))
    return result
