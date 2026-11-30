# 研究问题域回归：讨论门槛、凭证据解决、以及「讨论不充分不得进入执行」的管线门。
# Run with: python3 -m unittest discover -s tests -p 'test_*.py'

import importlib.util
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("ddj_questions_test_server", ROOT / "dashboard_server.py")
dashboard = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(dashboard)

q = dashboard.ddj_questions


class QuestionDomainTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ws = self.tmp.name
        for sub in ("工程文件", "结果文件", "手稿文书", "原始数据"):
            (Path(self.ws) / sub).mkdir(parents=True, exist_ok=True)

    def tearDown(self):
        self.tmp.cleanup()

    def _add(self, statement, status="discussing", **extra):
        payload = {"statement": statement, "kind": "question", "status": status}
        payload.update(extra)
        return q.questions_upsert(self.ws, payload)

    def test_gate_requires_count_discussion_and_agreement(self):
        self.assertFalse(q.questions_gate(self.ws)["ok"])
        for i in range(3):
            self.assertTrue(self._add(f"问题 {i}：这条研究问题需要足够的字符").get("ok"))
        gate = q.questions_gate(self.ws)
        self.assertFalse(gate["ok"])
        self.assertTrue(any("尚无讨论记录" in m for m in gate["missing"]))
        self.assertTrue(any("定稿" in m for m in gate["missing"]))
        ids = [item["id"] for item in q.questions_list(self.ws)["questions"]]
        for qid in ids:
            self.assertTrue(q.questions_discuss(self.ws, qid, "补充讨论：这条问题的边界与可证伪条件。").get("ok"))
        self.assertFalse(q.questions_gate(self.ws)["ok"])
        self.assertTrue(self._add("问题定稿：这条研究问题已充分讨论并可执行", status="agreed",
                                  discussion=[{"text": "已定"}]).get("ok"))
        self.assertTrue(q.questions_gate(self.ws)["ok"])

    def test_resolve_requires_verifiable_evidence(self):
        created = self._add("需要凭证据解决的问题：样本量与效应量")
        qid = created["object"]["id"]
        self.assertEqual(q.questions_resolve(self.ws, qid, [])["error"], "evidence_required")
        bad = q.questions_resolve(self.ws, qid, [{"type": "artifact", "ref": "../../outside.csv"}])
        self.assertEqual(bad["error"], "evidence_required")
        target = Path(self.ws) / "结果文件" / "tables"
        target.mkdir(parents=True, exist_ok=True)
        (target / "result.csv").write_text("a,b\n1,2\n", encoding="utf-8")
        ok = q.questions_resolve(self.ws, qid, [{"type": "artifact", "ref": "结果文件/tables/result.csv"}], note="已有结果")
        self.assertTrue(ok.get("ok"), ok)
        listed = q.questions_list(self.ws)["questions"]
        self.assertEqual(listed[0]["status"], "resolved")
        self.assertTrue(listed[0]["evidence"][0]["sha256"])

    def test_upsert_cannot_bypass_evidence_check(self):
        r = q.questions_upsert(self.ws, {"statement": "试图用 upsert 绕过证据校验的问题描述", "kind": "question",
                                         "status": "resolved",
                                         "evidence": [{"type": "artifact", "ref": "不存在的文件.csv"}]})
        self.assertFalse(r.get("ok"))
        self.assertEqual(r.get("error"), "evidence_required")

    def test_resolved_question_becomes_stale_when_evidence_disappears(self):
        created = self._add("证据失效后不应继续算已解决的问题描述")
        qid = created["object"]["id"]
        target = Path(self.ws) / "结果文件" / "tables"
        target.mkdir(parents=True, exist_ok=True)
        artifact = target / "result.csv"
        artifact.write_text("a,b\n1,2\n", encoding="utf-8")
        self.assertTrue(q.questions_resolve(self.ws, qid, [{"type": "artifact", "ref": "结果文件/tables/result.csv"}]).get("ok"))
        self.assertFalse(q.questions_list(self.ws)["questions"][0]["stale_evidence"])
        artifact.unlink()
        listed = q.questions_list(self.ws)["questions"][0]
        self.assertTrue(listed["stale_evidence"])
        gate = q.questions_gate(self.ws)
        self.assertFalse(gate["ok"])
        self.assertTrue(any("证据已失效" in m for m in gate["missing"]))

    def test_pipeline_blocks_execution_until_discussion_is_sufficient(self):
        dashboard.pipeline_create(self.ws, "肠道菌群与 ASD 的观察性研究", project_name="讨论门测试")
        state = dashboard.pipeline_load(self.ws)
        first_step = state["steps"][0]["id"]
        blocked = dashboard.pipeline_advance(self.ws)
        self.assertEqual(blocked["error"], "discussion_required")
        self.assertEqual(dashboard.pipeline_load(self.ws)["current_step"], first_step)
        for i in range(3):
            self.assertTrue(self._add(f"问题 {i}：讨论门测试用研究问题描述", status="agreed",
                                      discussion=[{"text": "充分讨论"}]).get("ok"))
        passed = dashboard.pipeline_advance(self.ws)
        self.assertTrue(passed.get("ok"), passed)

    def test_software_maintenance_scenario_is_exempt_from_discussion_gate(self):
        dashboard.pipeline_create(self.ws, "开发 XX 软件模块并迭代维护", project_name="维护门测试",
                                  scenario="software_development")
        state = dashboard.pipeline_load(self.ws)
        self.assertEqual(state.get("scenario"), "software_development")
        result = dashboard.pipeline_advance(self.ws)
        self.assertNotEqual(result.get("error"), "discussion_required")


if __name__ == "__main__":
    unittest.main()
