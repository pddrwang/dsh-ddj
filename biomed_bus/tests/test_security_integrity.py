"""Synthetic credentials only. No live model, database, or production writes."""
import http.client
import importlib.util
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('audit_server', ROOT / 'dashboard_server.py')
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class SecurityIntegrityTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.keys = self.root / 'keys.json'
        self.keys.write_text('{}')
        # KEY_STORE 现由 ddj_selfcheck/ddj_store 等模块各自解析，补丁要覆盖实际读取方
        self.patch = patch.object(server, 'KEY_STORE', self.keys)
        self.patch_selfcheck = patch.object(server.ddj_selfcheck, 'KEY_STORE', self.keys)
        self.patch_content = patch.object(server.ddj_content, 'KEY_STORE', self.keys)
        self.patch.start(); self.patch_selfcheck.start(); self.patch_content.start()

    def tearDown(self):
        self.patch.stop(); self.patch_selfcheck.stop(); self.patch_content.stop()
        self.tmp.cleanup()

    def test_recursive_redaction_and_known_secret_in_free_text(self):
        marker = 'FAKE_audit_credential_9201'
        self.keys.write_text(json.dumps({'fixture': {'key': marker}}))
        server._SECURITY.read_key_store(self.keys)
        output = server._SECURITY.redact({'nested': [{'api_key': marker}], 'detail': 'upstream: ' + marker})
        self.assertNotIn(marker, json.dumps(output))
        self.assertIn('[REDACTED]', output['detail'])
        self.assertEqual(server._SECURITY.redact('Bearer placeholder-value'), 'Bearer [REDACTED]')

    def test_missing_or_invalid_store_clears_stale_credentials(self):
        state = {'deepseek_key': 'old-value'}
        for content in ('{broken', '[]', '{"deepseek":null,"_pending":[1]}'):
            self.keys.write_text(content)
            server.check_keys(state)
            self.assertEqual(state['deepseek_key'], '')
            self.assertEqual(state['db_pending_list'], [])

    def test_inventory_metadata_is_not_a_configured_key(self):
        self.keys.write_text(json.dumps({'_pending': {'db': {}}, 'service': {'key': '', 'env_var': 'FIXTURE'}}))
        self.assertEqual(server.api_inventory()['keys'], [{'name': 'service', 'set': False, 'masked': True}])
        self.assertTrue(server.api_inventory()['registration_required'])

    def test_request_guard(self):
        for headers in ({'Origin': 'https://evil.invalid'}, {'Origin': 'null'}, {'Host': 'evil.invalid:19999'}, {'Sec-Fetch-Site': 'cross-site'}):
            self.assertFalse(server._SECURITY.request_allowed(headers, 19999))
        self.assertTrue(server._SECURITY.request_allowed({'Host': '127.0.0.1:19999'}, 19999))
        self.assertTrue(server._SECURITY.request_allowed({'Origin': 'http://127.0.0.1:19999'}, 19999))

    def test_real_http_rejects_cross_site_and_malformed_requests(self):
        httpd = server.http.server.ThreadingHTTPServer(('127.0.0.1', 0), server.BusHandler)
        worker = threading.Thread(target=httpd.serve_forever, daemon=True)
        worker.start()
        try:
            marker = 'FAKE_HTTP_credential_7302'
            self.keys.write_text(json.dumps({'fixture': {'key': marker}}))
            with patch.dict(server.STATE, {'deepseek_key': marker, 'nested': {'detail': marker}}):
                conn = http.client.HTTPConnection(*httpd.server_address, timeout=2)
                conn.request('GET', '/api/status')
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                body = response.read().decode()
                self.assertNotIn(marker, body)
                self.assertIn('[REDACTED]', body)
                conn.close()
            for body, headers, expected in [('{}', {'Origin': 'https://evil.invalid'}, 403), ('[1]', {}, 400), ('{', {}, 400)]:
                conn = http.client.HTTPConnection(*httpd.server_address, timeout=2)
                conn.request('POST', '/api/set-context', body=body, headers=headers)
                response = conn.getresponse()
                self.assertEqual(response.status, expected)
                self.assertIn('error', json.loads(response.read()))
                conn.close()
        finally:
            httpd.shutdown(); httpd.server_close(); worker.join()

    def test_cookie_after_another_cookie_keeps_project_identity(self):
        handler = object.__new__(server.BusHandler)
        handler.headers = {'Cookie': 'other=x; ddj_context=abcdefghijklmnop'}
        handler._begin_request_context()
        self.assertEqual(server._REQUEST_LOCAL.context_id, 'abcdefghijklmnop')
        self.assertFalse(handler._new_context_cookie)

    def test_changed_evidence_trace_revalidates_now(self):
        file = self.root / 'result.csv'
        file.write_text('a,b\n1,2\n')
        item = server.conclusions_upsert(str(self.root), '测试结论必须具有真实可核验依据', [{'type': 'analysis', 'ref': 'result.csv'}], status='supported')['conclusion']
        file.write_text('a,b\n3,4\n')
        trace = server.conclusion_trace(str(self.root), item['id'])
        self.assertFalse(trace['trace']['steps'][0]['verifiable'])

    def test_failed_run_cannot_remain_supported(self):
        server._write_runs(str(self.root), [{'run_id': 'r1', 'status': 'succeeded'}])
        server.conclusions_upsert(str(self.root), '成功运行的证据后来失效应触发审计', [{'type': 'run', 'ref': 'r1'}], status='supported')
        server._write_runs(str(self.root), [{'run_id': 'r1', 'status': 'failed'}])
        self.assertEqual(server.conclusions_audit(str(self.root))['summary']['supported_unsafe'], 1)

    def test_unknown_evidence_cannot_be_silently_dropped(self):
        file = self.root / 'result.csv'; file.write_text('a,b\n1,2\n')
        result = server.conclusions_upsert(str(self.root), '无效证据不能静默丢弃后成为已支持结论', [{'type': 'analysis', 'ref': 'result.csv'}, {'type': 'imaginary', 'ref': 'fake'}], status='supported')
        self.assertFalse(result['ok'])

    def test_artifact_symlink_escape_is_rejected(self):
        with tempfile.TemporaryDirectory() as outside:
            target = Path(outside) / 'result.txt'; target.write_text('outside evidence should not count')
            (self.root / 'alias.txt').symlink_to(target)
            self.assertTrue(server._missing_artifacts(str(self.root), {'required_artifacts': ['alias.txt']}))

    def test_dashboard_output_escapes_untrusted_html(self):
        row = server.item_row({'name': '<script>bad()</script>', 'url': 'javascript:bad()', 'detail': '<b>unsafe</b>'})
        self.assertNotIn('<script>', row)
        self.assertNotIn('javascript:', row)
        self.assertIn('&lt;b&gt;', row)


if __name__ == '__main__':
    unittest.main()
