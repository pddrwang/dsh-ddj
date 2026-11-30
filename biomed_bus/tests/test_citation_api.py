"""HTTP-level tests for the citation verification endpoints.

Synthetic metadata only: the actual audit worker is patched, so no PubMed or
Crossref request leaves the machine.  Covers auto-start, explicit re-run and
the compact UI projection.
"""
import http.client
import importlib.util
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('audit_server', ROOT / 'dashboard_server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)

MANUSCRIPT = """# Test manuscript

We reported an effect [1].

## References

[1] Smith J. Effect of X on Y. Journal of Testing. 2020. doi:10.1000/abc
"""


class CitationApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.keys = self.root / 'keys.json'
        self.keys.write_text('{}')
        self.patches = [
            patch.object(server, 'KEY_STORE', self.keys),
            # 当前工作区状态已抽到 ddj_state（见 ddj_state.py），补丁需打到该模块。
            patch.object(server.ddj_state, 'CONTEXT_PATH', str(self.root)),
        ]
        for item in self.patches:
            item.start()
        self.httpd = server.http.server.ThreadingHTTPServer(('127.0.0.1', 0), server.BusHandler)
        self.worker = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.worker.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.worker.join()
        for item in self.patches:
            item.stop()
        self.tmp.cleanup()

    def request(self, method, path, body=None):
        conn = http.client.HTTPConnection(*self.httpd.server_address, timeout=5)
        conn.request(method, path, body=json.dumps(body) if body is not None else None,
                     headers={'Content-Type': 'application/json'} if body is not None else {})
        response = conn.getresponse()
        payload = json.loads(response.read())
        conn.close()
        return response.status, payload

    def test_status_needs_references_without_any_reference(self):
        status, payload = self.request('GET', '/api/audit/citations')
        self.assertEqual(status, 200)
        self.assertTrue(payload['ok'])
        self.assertEqual(payload['status'], 'needs_references')
        self.assertEqual(payload['reference_count'], 0)

    def test_auto_parameter_queues_one_audit_only_when_stale(self):
        (self.root / '手稿文书').mkdir()
        (self.root / '手稿文书' / 'manuscript.md').write_text(MANUSCRIPT, encoding='utf-8')
        with patch.object(server.ddj_runs, 'submit_registered_run', return_value={'ok': True, 'run': {'run_id': 'r1'}}) as submit:
            _, payload = self.request('GET', '/api/audit/citations?auto=0')
            self.assertEqual(payload['status'], 'pending')
            submit.assert_not_called()
            _, payload = self.request('GET', '/api/audit/citations?auto=1')
            self.assertEqual(payload['status'], 'pending')
            self.assertEqual(payload['run_id'], 'r1')
            submit.assert_called_once()
            self.assertEqual(submit.call_args[0][1], 'citation_audit')

    def test_post_triggers_explicit_force_reverification(self):
        # POST 处理器仍解析主模块绑定；GET 的自动排队走 ddj_runs 绑定，两处都要打补丁。
        queued = {'ok': True, 'run': {'run_id': 'r2'}}
        with patch.object(server.ddj_http, 'submit_registered_run', return_value=queued) as submit, \
                patch.object(server.ddj_runs, 'submit_registered_run', return_value=queued):
            status, payload = self.request('POST', '/api/audit/citations', {'force': True})
        self.assertEqual(status, 200)
        self.assertEqual(payload['queued'], 'r2')
        self.assertEqual(submit.call_args[0][1], 'citation_audit')
        self.assertTrue(submit.call_args[0][2]['force'])

    def test_current_report_is_compacted_and_not_reverified(self):
        (self.root / '手稿文书').mkdir()
        (self.root / '手稿文书' / 'manuscript.md').write_text(MANUSCRIPT, encoding='utf-8')
        snapshot = server._CITATIONS.collect(str(self.root))
        report = {
            **snapshot,
            'results': [{'citation': snapshot['entries'][0], 'status': 'verified', 'reason': 'x',
                         'sources': [{'provider': 'pubmed', 'state': 'matched', 'records': [{'secret': 'raw'}],
                                      'match': {'doi': '10.1000/abc', 'url': 'https://example.invalid'}}]}],
            'complete': True, 'passed': True, 'finished_at': time.time(),
            'counts': {'verified': 1, 'conflict': 0, 'unavailable': 0, 'not_found': 0,
                       'needs_review': 0, 'pending': 0},
        }
        target = self.root / server._CITATIONS.REPORT
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(report), encoding='utf-8')

        with patch.object(server.ddj_runs, 'submit_registered_run') as submit:
            _, payload = self.request('GET', '/api/audit/citations?auto=1')
        submit.assert_not_called()
        self.assertTrue(payload['passed'])
        self.assertFalse(payload['stale'])
        self.assertEqual(payload['results'][0]['status'], 'verified')
        self.assertNotIn('records', payload['results'][0]['sources'][0])

    def test_cross_site_request_is_rejected(self):
        conn = http.client.HTTPConnection(*self.httpd.server_address, timeout=5)
        conn.request('GET', '/api/audit/citations', headers={'Origin': 'https://evil.invalid'})
        response = conn.getresponse()
        self.assertEqual(response.status, 403)
        conn.close()


if __name__ == '__main__':
    unittest.main()
