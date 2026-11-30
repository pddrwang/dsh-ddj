import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from test_reliability import dashboard as d

a = d._AGENT_ADAPTER


class AgentTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = self.tmp.name
        (Path(self.ws) / 'result.csv').write_text('n,value\n1,3\n')
        self.spec = {'prompt': '分析输入中的数据', 'files': ['result.csv'], 'cloud_authorized': True}

    def tearDown(self):
        self.tmp.cleanup()

    def fake(self, content):
        def popen(command, **kwargs):
            self.assertNotIn('--dangerously-bypass-approvals-and-sandbox', command)
            self.assertIn('--ignore-user-config', command)
            self.assertNotIn('API_KEY', kwargs['env'])
            Path(command[command.index('-o') + 1]).write_text(json.dumps(content))
            class Process:
                stdin = io.BytesIO()
                returncode = 0
                def poll(self): return 0
            return Process()
        return popen

    def test_structured_claim_and_manifest(self):
        result = a.execute_agent(self.ws, self.spec, popen=self.fake({'summary': '测试结果', 'claims': [{'statement': '仅用于测试的候选科学结论', 'evidence': ['result.csv']}]}))
        self.assertTrue(result['ok'])
        self.assertEqual(result['input_manifest']['input-0.csv']['ref'], 'result.csv')

    def test_hallucinated_reference_rejected(self):
        with self.assertRaisesRegex(ValueError, 'unapproved_evidence_reference'):
            a.execute_agent(self.ws, self.spec, popen=self.fake({'summary': '', 'claims': [{'statement': '仅用于测试的候选科学结论', 'evidence': ['invented.csv']}]}))

    def test_no_authorization_no_process(self):
        with self.assertRaisesRegex(ValueError, 'authorization_required'):
            a.execute_agent(self.ws, {**self.spec, 'cloud_authorized': False})

    def test_path_escape_rejected(self):
        with self.assertRaisesRegex(ValueError, 'invalid_input_path'):
            a.validate_contract(self.ws, {**self.spec, 'files': ['../secret.csv']})

    def test_future_dependency_inputs_checked_at_execution(self):
        future = {**self.spec, 'files': ['future.csv']}
        self.assertIn('future.csv', a.validate_contract(self.ws, future, allow_missing=True))
        with self.assertRaisesRegex(ValueError, 'missing'):
            a.validate_contract(self.ws, future)

    def test_cancelled_output_not_accepted(self):
        with self.assertRaisesRegex(ValueError, 'agent_cancelled'):
            a.execute_agent(self.ws, self.spec, cancelled=lambda: True, popen=self.fake({'summary': '', 'claims': []}))

    def test_run_persists_candidate_not_supported(self):
        run = {'run_id': 'fixture', 'task_type': 'conclusion_extract', 'input': self.spec, 'status': 'queued'}
        d._write_runs(self.ws, [run])
        output = {'ok': True, 'summary': '摘要', 'claims': [{'statement': '测试中需要进一步复核的科学结论', 'evidence': ['result.csv']}]}
        with patch.object(a, 'execute_agent', return_value=output):
            d._execute_registered_run(self.ws, 'fixture')
        claims = d.conclusions_load(self.ws)['conclusions']
        self.assertEqual(claims[0]['status'], 'candidate')
        self.assertTrue(claims[0]['evidence'][0]['sha256'])
        self.assertEqual(d._read_runs(self.ws)[0]['status'], 'succeeded')


if __name__ == '__main__': unittest.main()
