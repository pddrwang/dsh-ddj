"""Regression coverage for DingDongJi control-plane reliability fixes.

Run with: python3 -m unittest discover -s tests -p 'test_*.py'
"""

import importlib.util
import json
import tempfile
import time
import unittest
from pathlib import Path


SERVER = Path(__file__).resolve().parents[1] / "dashboard_server.py"
SPEC = importlib.util.spec_from_file_location("ddj_dashboard_server", SERVER)
dashboard = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(dashboard)

# 单元测试不应重写用户的真实全局知识库。pipeline_advance 的成功路径会调用
# kb_regenerate_digest(ws)，它始终把摘要写进 ~/ddj/kb/_digest.md；kb_upsert_entry_body
# 在 scope=global 时也会写 ~/ddj/kb/。这里统一替换为 no-op，确保测试完全隔离。
dashboard.kb_regenerate_digest = lambda *_args, **_kwargs: None
dashboard.kb_upsert_entry_body = lambda *_args, **_kwargs: ""


class ReliabilityRegressionTests(unittest.TestCase):
    def test_pre_pipeline_status_preserves_workspace_for_agent_gateway(self):
        from unittest.mock import Mock, patch
        with tempfile.TemporaryDirectory() as ws:
            handler = object.__new__(dashboard.BusHandler)
            handler.path = '/api/pipeline/status'
            handler._begin_request_context = Mock()
            handler._json = Mock()
            with patch.object(dashboard.ddj_http, '_pipeline_workspace', return_value=ws):
                handler.do_GET()
            handler._json.assert_called_once_with({
                'ok': False, 'error': 'no_pipeline', 'workspace': ws, 'pipeline': None,
            })

    def test_continuation_snapshot_is_project_scoped_and_survives_source_change(self):
        with tempfile.TemporaryDirectory() as ws, tempfile.TemporaryDirectory() as other:
            source = {"id": "claim-fixture", "statement": "测试候选结论", "status": "candidate"}
            payload = {"workflow_kind": "continuation", "source_conclusion_id": source["id"], "source_snapshot": dict(source)}
            result = dashboard.research_upsert_object(ws, "manuscript", payload)
            self.assertTrue(result["ok"])
            source["statement"] = "修改后的结论"
            saved = dashboard.research_list_objects(ws, "manuscript")["objects"][0]
            self.assertEqual(saved["payload"]["source_snapshot"]["statement"], "测试候选结论")
            self.assertEqual(dashboard.research_list_objects(other)["objects"], [])

    def test_plan_binding_preserves_payload_and_rejects_stale_version(self):
        with tempfile.TemporaryDirectory() as ws:
            plan = dashboard.research_upsert_object(ws, "plan", {"title": "测试研究计划", "cluster_id": "fixture", "task_count": 2})["object"]
            payload = {**plan["payload"], "pipeline_binding": {"scenario": "test", "step_ids": ["analysis"]}}
            self.assertTrue(dashboard.research_upsert_object(ws, "plan", payload, plan["id"], 1)["ok"])
            saved = dashboard.research_list_objects(ws, "plan")["objects"][0]
            self.assertEqual(saved["payload"]["task_count"], 2)
            self.assertEqual(saved["status"], "draft")
            self.assertEqual(dashboard.research_upsert_object(ws, "plan", payload, plan["id"], 1)["error"], "stale_object_version")

    def test_object_updates_require_version_and_preserve_history(self):
        with tempfile.TemporaryDirectory() as ws:
            item = dashboard.research_upsert_object(ws, "question", {"text": "first"})["object"]
            self.assertEqual(dashboard.research_upsert_object(ws, "question", {}, item["id"])["error"], "expected_version_required")
            self.assertEqual(dashboard.research_upsert_object(ws, "plan", {}, item["id"], 1)["error"], "object_type_mismatch")
            self.assertEqual(dashboard.research_upsert_object(ws, "question", {}, item["id"], "bad")["error"], "invalid_expected_version")
            self.assertTrue(dashboard.research_upsert_object(ws, "question", {"text": "second"}, item["id"], 1)["ok"])
            conn = dashboard._research_connection(ws)
            try:
                row = conn.execute("SELECT snapshot_json FROM object_revisions WHERE object_id=? AND version=1", (item["id"],)).fetchone()
                self.assertEqual(json.loads(json.loads(row[0])["payload_json"])["text"], "first")
            finally:
                conn.close()

    def test_unverified_references_cannot_support_conclusion(self):
        with tempfile.TemporaryDirectory() as ws:
            for evidence in ([{"type": "analysis", "ref": ""}], [{"type": "literature", "ref": "unverified citation"}]):
                result = dashboard.conclusions_upsert(ws, "需要有真实可核查支点的科学结论", evidence, status="supported")
                self.assertEqual(result["error"], "supported_evidence_not_verifiable")
            result = dashboard.conclusions_upsert(ws, "未知结论编号不能静默新建", [], conclusion_id="absent")
            self.assertEqual(result["error"], "conclusion_not_found")

    def test_atomic_json_replaces_complete_document(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp) / "state.json"
            dashboard._atomic_write_json(target, {"状态": "完整", "n": 1})
            self.assertEqual(json.loads(target.read_text()), {"状态": "完整", "n": 1})
            self.assertFalse(list(Path(tmp).glob("*.tmp-*")))

    def test_kb_module_has_persistence_lock(self):
        # ddj_kb 的写入路径依赖共享锁；拆模块时漏导入会在运行时抛 NameError。
        from ddj_common import _PERSISTENCE_LOCK
        import ddj_kb
        self.assertIs(ddj_kb._PERSISTENCE_LOCK, _PERSISTENCE_LOCK)

    def test_pipeline_save_keeps_a_bounded_recovery_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            state = {"project": "test", "current_step": "first", "steps": []}
            dashboard.pipeline_save(str(ws), state)
            state["current_step"] = "second"
            dashboard.pipeline_save(str(ws), state)
            backup = ws / "工程文件" / ".ddj_backups" / "pipeline_state_v1.json"
            self.assertTrue(backup.is_file())
            self.assertEqual(json.loads(backup.read_text())["current_step"], "first")

    def test_hard_pipeline_cannot_advance_with_missing_artifact(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            state = {
                "project": "test", "enforcement_mode": "hard", "current_step": "first",
                "steps": [
                    {"id": "first", "label": "第一步", "status": "active", "required_artifacts": ["工程文件/required.md"]},
                    {"id": "second", "label": "第二步", "status": "pending"},
                ],
            }
            dashboard.pipeline_save(str(ws), state)
            result = dashboard.pipeline_advance(str(ws))
            self.assertEqual(result["error"], "gate_blocked")
            self.assertEqual(dashboard.pipeline_load(str(ws))["current_step"], "first")

    def test_artifact_gate_rejects_placeholder_and_accepts_structured_content(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            required = ws / "工程文件" / "table.csv"
            required.write_text("group,value\n", encoding="utf-8")
            step = {"required_artifacts": ["工程文件/table.csv"]}
            self.assertTrue(dashboard._missing_artifacts(str(ws), step))
            required.write_text("group,value\ncontrol,1\n", encoding="utf-8")
            self.assertEqual(dashboard._missing_artifacts(str(ws), step), [])

    def test_psychometrics_is_an_available_scenario_with_audit_artifacts(self):
        template = dashboard.SCENARIO_TEMPLATES["psychometrics"]
        self.assertIn("COSMIN", template["label"])
        self.assertIn("工程文件/B_scoring_rules.*", template["steps"][1]["required_artifacts"])
        self.assertIn("psychometrics", dashboard.SCENARIO_KEYWORDS)

    def test_capability_snapshot_does_not_equate_configuration_with_invocation(self):
        snapshot = dashboard.capability_snapshot()
        self.assertTrue(snapshot["ok"])
        self.assertIn("invocation_verified", snapshot["levels"])
        codex = next(item for item in snapshot["capabilities"] if item["id"] == "codex_vscode_adapter")
        self.assertNotEqual(codex["level"], "invocation_verified")

    def test_priority_scenario_templates_have_executable_hard_gates(self):
        cases = {
            # 2026-11-28 策略变更：文献检索/筛选步**不再**要求"手稿引用已核验"
            # （旧策略会让还没写稿的项目永久卡在第 2 步）。引用门只卡稿件/投稿类步骤，
            # 因此这里的首步门禁回到产物闸门。
            "systematic_review": ("literature_search", ["结果文件/literature/literature_library.ris"], "gate_blocked"),
            "observational": ("data_acquisition", ["原始数据/", "工程文件/B_data_manifest.*"], "gate_blocked"),
            "psychometrics": ("construct_protocol", ["工程文件/A_construct_protocol.*"], "gate_blocked"),
        }
        for scenario, (step_id, expected_artifacts, expected_error) in cases.items():
            with self.subTest(scenario=scenario), tempfile.TemporaryDirectory() as tmp:
                ws = Path(tmp)
                (ws / "工程文件").mkdir()
                created = dashboard.pipeline_create(str(ws), scenario, scenario=scenario)
                self.assertTrue(created["ok"])
                state = dashboard.pipeline_load(str(ws))
                state["enforcement_mode"] = "hard"
                # Reach the scenario's first gated step without bypassing its
                # template: directly mark prior planning step accepted here.
                idx = next(i for i, step in enumerate(state["steps"]) if step["id"] == step_id)
                for i, step in enumerate(state["steps"]):
                    step["status"] = "done" if i < idx else ("active" if i == idx else "pending")
                state["current_step"] = step_id
                dashboard.pipeline_save(str(ws), state)
                blocked = dashboard.pipeline_advance(str(ws))
                self.assertEqual(blocked["error"], expected_error)
                active = next(step for step in dashboard.pipeline_load(str(ws))["steps"] if step["id"] == step_id)
                self.assertEqual(active["required_artifacts"], expected_artifacts)

    def test_question_diverge_is_project_scoped_and_creates_discussion_drafts(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as other:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            created = dashboard.ddj_questions.questions_diverge(str(ws), "评估睡眠干预对抑郁复发的影响")
            self.assertTrue(created["ok"])
            self.assertEqual(len(created["questions"]), 6)
            items = dashboard.ddj_questions.questions_list(str(ws))["questions"]
            self.assertEqual(len(items), 7)  # 主问题 + 6 个草案
            self.assertTrue(all(item["status"] == "discussing" for item in items))
            self.assertEqual(dashboard.ddj_questions.questions_list(str(other))["questions"], [])

    def test_conclusion_trace_resolves_project_artifact_without_path_escape(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            artifact = ws / "结果文件" / "tables" / "result.csv"
            artifact.parent.mkdir(parents=True)
            artifact.write_text("group,estimate\nA,1.2\n", encoding="utf-8")
            (ws / "工程文件").mkdir()
            saved = dashboard.conclusions_upsert(str(ws), "干预组的效应估计高于对照组", [
                {"type": "analysis", "ref": "结果文件/tables/result.csv", "note": "主分析表"},
                {"type": "artifact", "ref": "../../outside.csv", "note": "must not escape"},
            ], status="candidate")
            self.assertTrue(saved["ok"])
            evidence = saved["conclusion"]["evidence"]
            self.assertTrue(evidence[0]["exists"])
            self.assertFalse(evidence[1]["exists"])
            trace = dashboard.conclusion_trace(str(ws), saved["conclusion"]["id"])
            self.assertEqual(trace["trace"]["conclusion"], saved["conclusion"]["statement"])

    def test_supported_conclusion_requires_verifiable_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            rejected = dashboard.conclusions_upsert(str(ws), "一项没有支点的研究结论不能标为已支持", [], status="supported")
            self.assertEqual(rejected["error"], "supported_evidence_not_verifiable")
            artifact = ws / "工程文件" / "analysis.csv"
            artifact.write_text("group,value\na,1\n", encoding="utf-8")
            accepted = dashboard.conclusions_upsert(str(ws), "有可核验分析支点的研究结论可以进入支持状态", [
                {"type": "analysis", "ref": "工程文件/analysis.csv"}
            ], status="supported")
            self.assertTrue(accepted["ok"])

    def test_stale_supported_conclusion_is_flagged_by_audit(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            artifact = ws / "工程文件" / "analysis.csv"
            artifact.write_text("group,value\na,1\n", encoding="utf-8")
            saved = dashboard.conclusions_upsert(str(ws), "分析结果支持一项待复核结论", [
                {"type": "analysis", "ref": "工程文件/analysis.csv"}
            ], status="supported")
            artifact.write_text("group,value\na,2\n", encoding="utf-8")
            audit = dashboard.conclusions_audit(str(ws))
            self.assertEqual(audit["summary"]["supported_unsafe"], 1)
            self.assertEqual(audit["summary"]["stale_evidence"], 1)

    def test_research_objects_are_versioned_idempotent_and_project_scoped(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws_a = Path(tmp) / "a"
            ws_b = Path(tmp) / "b"
            (ws_a / "工程文件").mkdir(parents=True)
            (ws_b / "工程文件").mkdir(parents=True)
            first = dashboard.research_upsert_object(str(ws_a), "question", {"statement": "睡眠干预是否降低抑郁复发风险？"}, status="confirmed", idempotency_key="one")
            self.assertTrue(first["ok"])
            replay = dashboard.research_upsert_object(str(ws_a), "question", {"statement": "changed"}, status="confirmed", idempotency_key="one")
            self.assertTrue(replay["idempotent_replay"])
            updated = dashboard.research_upsert_object(str(ws_a), "question", {"statement": "睡眠干预是否降低成年人的抑郁复发风险？"}, first["object"]["id"], expected_version=1, status="confirmed")
            self.assertEqual(updated["object"]["version"], 2)
            stale = dashboard.research_upsert_object(str(ws_a), "question", {"statement": "old"}, first["object"]["id"], expected_version=1, status="confirmed")
            self.assertEqual(stale["error"], "stale_object_version")
            self.assertEqual(dashboard.research_list_objects(str(ws_b))["objects"], [])

    def test_question_requires_actionable_statement_and_diverges_into_drafts(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            bad = dashboard.ddj_questions.questions_upsert(str(ws), {"statement": "短", "kind": "question"})
            self.assertEqual(bad["error"], "statement_too_short")
            good = dashboard.ddj_questions.questions_diverge(str(ws), "睡眠与抑郁复发研究")
            self.assertTrue(good["ok"])
            self.assertEqual(len(good["questions"]), 6)
            self.assertEqual(len(dashboard.research_list_objects(str(ws), "question")["objects"]), 7)

    def test_plan_binds_tasks_to_a_question_cluster_and_validates_dependency_order(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            root = dashboard.ddj_questions.questions_upsert(str(ws), {
                "statement": "睡眠干预是否降低成年抑郁患者的复发风险？", "kind": "question"})
            self.assertTrue(root["ok"])
            question_id = root["object"]["id"]
            bad = dashboard.research_create_plan(str(ws), "睡眠研究分析计划", question_id, [
                {"title": "主分析", "depends_on": [0]},
            ])
            self.assertEqual(bad["error"], "invalid_task_dependency")
            plan = dashboard.research_create_plan(str(ws), "睡眠研究分析计划", question_id, [
                {"title": "登记数据版本", "acceptance": "完成数据版本与许可登记"},
                {"title": "主分析", "depends_on": [0], "acceptance": "生成主分析结果表"},
            ], idempotency_key="plan-once")
            self.assertTrue(plan["ok"])
            self.assertEqual(len(plan["tasks"]), 2)
            replay = dashboard.research_create_plan(str(ws), "另一名称不会覆盖", question_id, [{"title": "ignored"}], idempotency_key="plan-once")
            self.assertTrue(replay["idempotent_replay"])

    def test_hard_pipeline_rejects_step_mutation_at_function_boundary(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            state = {"project": "test", "enforcement_mode": "hard", "current_step": "first",
                     "steps": [{"id": "first", "label": "第一步", "status": "active"}]}
            dashboard.pipeline_save(str(ws), state)
            result = dashboard.pipeline_add_step(str(ws), "first", "不应加入")
            self.assertEqual(result["error"], "hard_locked")
            self.assertEqual(len(dashboard.pipeline_load(str(ws))["steps"]), 1)

    def test_figure_acceptance_failure_does_not_advance_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            state = {"project": "test", "enforcement_mode": "soft", "current_step": "first",
                     "steps": [{"id": "first", "label": "第一步", "status": "active"},
                               {"id": "second", "label": "第二步", "status": "pending"}]}
            dashboard.pipeline_save(str(ws), state)
            # audit_figures 现在由 ddj_pipeline 解析，补丁需打到该模块的绑定。
            original = dashboard.ddj_pipeline.audit_figures
            try:
                dashboard.ddj_pipeline.audit_figures = lambda *_args, **_kwargs: {
                    "figures": [{"name": "bad.png", "visual": {"ok": True}, "data": {"status": "mismatch"}}],
                    "summary": {"total": 1},
                }
                result = dashboard.pipeline_advance(str(ws))
            finally:
                dashboard.ddj_pipeline.audit_figures = original
            self.assertEqual(result["error"], "validation_failed")
            self.assertEqual(dashboard.pipeline_load(str(ws))["current_step"], "first")

    def test_advance_uses_project_identity_version_and_idempotency(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            state = {"project": "test", "enforcement_mode": "soft", "current_step": "first",
                     "steps": [{"id": "first", "label": "第一步", "status": "active"},
                               {"id": "second", "label": "第二步", "status": "pending"}]}
            dashboard.pipeline_save(str(ws), state)
            before = dashboard.pipeline_load(str(ws))
            version = before["state_version"]
            self.assertTrue(before["project_id"])
            original_upsert = dashboard.kb_upsert_entry_body
            original_digest = dashboard.kb_regenerate_digest
            try:
                dashboard.kb_upsert_entry_body = lambda *_args, **_kwargs: ""
                dashboard.kb_regenerate_digest = lambda *_args, **_kwargs: None
                first = dashboard.pipeline_advance(str(ws), version, "advance-once")
            finally:
                dashboard.kb_upsert_entry_body = original_upsert
                dashboard.kb_regenerate_digest = original_digest
            self.assertTrue(first["ok"])
            self.assertGreater(first["state_version"], version)
            self.assertTrue(first["run_id"])
            events = dashboard.list_project_events(str(ws))
            self.assertTrue(events["ok"])
            self.assertEqual(events["events"][-1]["type"], "pipeline.advance.accepted")
            self.assertEqual(events["events"][-1]["payload"]["run_id"], first["run_id"])
            replay = dashboard.pipeline_advance(str(ws), version, "advance-once")
            self.assertTrue(replay["idempotent_replay"])
            stale = dashboard.pipeline_advance(str(ws), version, "different-operation")
            self.assertEqual(stale["error"], "stale_state")
            self.assertEqual(dashboard.pipeline_load(str(ws))["current_step"], "second")

    def test_project_kb_entry_does_not_cross_named_projects(self):
        root = "/tmp/project-a/工程文件/kb"
        self.assertTrue(dashboard._kb_entry_belongs_to_project({"scope": "project", "project": "A"}, "A", root))
        self.assertFalse(dashboard._kb_entry_belongs_to_project({"scope": "project", "project": "B", "path": root + "/x.md"}, "A", root))
        self.assertTrue(dashboard._kb_entry_belongs_to_project({"scope": "project", "path": root + "/x.md"}, "A", root))

    def test_prisma_marks_unreported_stages_as_unknown(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = dashboard.generate_prisma_data(tmp)
            self.assertTrue(result["incomplete"])
            self.assertIsNone(result["data"]["eligibility"])
            self.assertIsNone(result["data"]["included"])

    def test_request_contexts_are_isolated(self):
        original = dict(dashboard._REQUEST_CONTEXTS)
        try:
            dashboard._REQUEST_CONTEXTS.clear()
            dashboard._REQUEST_LOCAL.context_id = "browser-a"
            dashboard._set_request_workspace("/tmp")
            dashboard._REQUEST_LOCAL.context_id = "browser-b"
            dashboard._set_request_workspace("/var/tmp")
            dashboard._REQUEST_LOCAL.context_id = "browser-a"
            self.assertEqual(dashboard._pipeline_workspace(), "/tmp")
            dashboard._REQUEST_LOCAL.context_id = "browser-b"
            self.assertEqual(dashboard._pipeline_workspace(), "/var/tmp")
        finally:
            dashboard._REQUEST_CONTEXTS.clear()
            dashboard._REQUEST_CONTEXTS.update(original)

    def test_registered_run_is_persisted_and_emits_events(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            (ws / "结果文件" / "figures").mkdir(parents=True)
            submitted = dashboard.submit_registered_run(str(ws), "figure_audit")
            self.assertTrue(submitted["ok"])
            run_id = submitted["run"]["run_id"]
            deadline = time.time() + 2
            status = "queued"
            while time.time() < deadline:
                runs = dashboard.list_registered_runs(str(ws))["runs"]
                status = next(r["status"] for r in runs if r["run_id"] == run_id)
                if status in ("succeeded", "failed"):
                    break
                time.sleep(0.01)
            self.assertEqual(status, "succeeded")
            event_types = [e["type"] for e in dashboard.list_project_events(str(ws))["events"]]
            self.assertIn("run.queued", event_types)
            self.assertIn("run.finished", event_types)

    def test_queued_run_can_cancel_and_retry_as_a_new_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            (ws / "结果文件" / "figures").mkdir(parents=True)
            original_id = "queued-run"
            dashboard._write_runs(str(ws), [{"run_id": original_id, "task_type": "figure_audit",
                                             "input": {}, "status": "queued"}])
            cancelled = dashboard.cancel_registered_run(str(ws), original_id)
            self.assertTrue(cancelled["ok"])
            self.assertEqual(cancelled["run"]["status"], "cancelled")
            retried = dashboard.retry_registered_run(str(ws), original_id)
            self.assertTrue(retried["ok"])
            retry_id = retried["run"]["run_id"]
            self.assertNotEqual(retry_id, original_id)
            deadline = time.time() + 2
            retry_status = "queued"
            while time.time() < deadline:
                retry_status = next(r["status"] for r in dashboard.list_registered_runs(str(ws))["runs"] if r["run_id"] == retry_id)
                if retry_status in ("succeeded", "failed", "cancelled"):
                    break
                time.sleep(0.01)
            self.assertEqual(retry_status, "succeeded")

    def test_recovery_marks_unconfirmed_run_interrupted(self):
        with tempfile.TemporaryDirectory() as tmp:
            ws = Path(tmp)
            (ws / "工程文件").mkdir()
            dashboard._write_runs(str(ws), [{"run_id": "old-run", "task_type": "figure_audit", "status": "running"}])
            self.assertTrue(dashboard.recover_interrupted_runs(str(ws)))
            recovered = dashboard.list_registered_runs(str(ws))["runs"][0]
            self.assertEqual(recovered["status"], "interrupted")
            self.assertIn("未确认完成", recovered["error"])


if __name__ == "__main__":
    unittest.main()
