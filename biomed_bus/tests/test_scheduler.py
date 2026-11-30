import os
import tempfile
import unittest
from unittest.mock import patch
from test_reliability import dashboard as d


class SchedulerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = self.tmp.name
        d.pipeline_save(self.ws, {'project': 'test', 'scenario': 'test', 'current_step': 'analysis', 'steps': [{'id': 'analysis', 'blocked_paths': []}]})
        root = d.ddj_questions.questions_upsert(self.ws, {'statement': '用于测试的主要科学问题描述'})['object']
        self.plan = d.research_create_plan(self.ws, '用于测试的研究计划名称', root['id'], [
            {'title': '统计报告任务', 'executor': 'stats_report'},
            {'title': '本地审计任务', 'executor': 'figure_audit', 'depends_on': [0]}])['plan']

    def tearDown(self):
        d._SCHEDULE_THREADS.pop(os.path.realpath(self.ws), None)
        self.tmp.cleanup()

    def start(self):
        with patch.object(d.threading, 'Thread'):
            return d.schedule_start(self.ws, self.plan['id'], 1)

    def test_dependencies_and_single_dispatch(self):
        self.assertTrue(self.start()['ok'])
        submitted = []
        def submit(ws, executor, inputs):
            submitted.append(executor)
            run = {'run_id': str(len(submitted)), 'status': 'queued'}
            d._write_runs(ws, d._read_runs(ws) + [run])
            return {'ok': True, 'run': run}
        with patch.object(d.ddj_schedule, 'submit_registered_run', side_effect=submit):
            d.schedule_tick(self.ws)
            d.schedule_tick(self.ws)
            self.assertEqual(submitted, ['stats_report'])
            runs = d._read_runs(self.ws); runs[0]['status'] = 'succeeded'; d._write_runs(self.ws, runs)
            d.schedule_tick(self.ws)
            self.assertEqual(submitted, ['stats_report', 'figure_audit'])
            runs = d._read_runs(self.ws); runs[1]['status'] = 'succeeded'; d._write_runs(self.ws, runs)
            self.assertFalse(d.schedule_tick(self.ws))
            self.assertEqual(d.schedule_status(self.ws)['job']['status'], 'completed')

    def test_changes_block_execution(self):
        self.start()
        pipeline = d.pipeline_load(self.ws); pipeline['current_step'] = 'other'; d.pipeline_save(self.ws, pipeline)
        with patch.object(d.ddj_schedule, 'submit_registered_run') as submit:
            self.assertFalse(d.schedule_tick(self.ws)); submit.assert_not_called()

    def test_failed_run_never_releases_dependencies(self):
        self.start()
        with patch.object(d.ddj_schedule, 'submit_registered_run', return_value={'ok': True, 'run': {'run_id': 'failure'}}) as submit:
            d.schedule_tick(self.ws)
            d._write_runs(self.ws, [{'run_id': 'failure', 'status': 'failed'}])
            self.assertFalse(d.schedule_tick(self.ws))
            self.assertEqual(submit.call_count, 1)
            self.assertEqual(d.schedule_status(self.ws)['job']['status'], 'blocked')

    def test_restart_does_not_resubmit(self):
        self.start()
        d._SCHEDULE_THREADS.clear()
        self.assertEqual(d.schedule_status(self.ws)['job']['status'], 'interrupted')
        self.assertFalse(d.schedule_tick(self.ws))
        self.assertFalse(self.start()['ok'])

    def test_cancel_stops_pending_tasks(self):
        self.start()
        self.assertTrue(d.schedule_cancel(self.ws)['ok'])
        with patch.object(d.ddj_schedule, 'submit_registered_run') as submit:
            self.assertFalse(d.schedule_tick(self.ws)); submit.assert_not_called()

    def test_unsupported_executor_rejected(self):
        task = d.research_list_objects(self.ws, 'task')['objects'][0]
        d.research_upsert_object(self.ws, 'task', {**task['payload'], 'executor': 'unassigned'}, task['id'], task['version'])
        self.assertEqual(self.start()['error'], 'executor_not_connected')

    def test_protected_step_blocks_legacy_scanners(self):
        pipeline = d.pipeline_load(self.ws); pipeline['steps'][0]['blocked_paths'] = ['原始数据/**']; d.pipeline_save(self.ws, pipeline)
        self.start()
        self.assertFalse(d.schedule_tick(self.ws))
        self.assertEqual(d.schedule_status(self.ws)['job']['error'], 'executor_cannot_enforce_step_paths')


if __name__ == '__main__': unittest.main()
