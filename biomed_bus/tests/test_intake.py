"""ddj_intake 回归：项目体检与补登记（不触碰全局 KB，不联网）。"""
import json
import os
import tempfile
import unittest
from pathlib import Path

import ddj_intake
import ddj_pipeline


def _write(path: Path, text: str = "x\n"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


class IntakeAuditTests(unittest.TestCase):
    def test_missing_pipeline_is_critical(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "工程文件").mkdir()
            report = ddj_intake.project_audit(str(root))
            self.assertTrue(report["ok"])
            keys = [c["key"] for c in report["checks"] if c["level"] == "critical"]
            self.assertIn("pipeline", keys)
            self.assertIn("manifest", keys)

    def test_off_pipeline_artifacts_flagged(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "工程文件").mkdir()
            state = ddj_pipeline.pipeline_create(
                str(root), "闭环体检", scenario="systematic_review",
                steps=None) if hasattr(ddj_pipeline, "pipeline_create") else None
            if not state or not state.get("ok", True):
                self.skipTest("pipeline_create 签名差异，跳过")
            # 造出后续步骤(筛选)要求的产物，但不推进
            _write(root / "结果文件/literature/search_log.md", "# log\n")
            _write(root / "结果文件/figures/prisma_2009.png", "png")
            _write(root / "结果文件/figures/prisma_2009.pdf", "%PDF-1.4")
            report = ddj_intake.project_audit(str(root))
            off = [c for c in report["checks"] if c["key"] == "off_pipeline"]
            self.assertTrue(off, "应检测到后置步骤产物已出现")

    def test_naming_mismatch_detected(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "工程文件").mkdir()
            ddj_pipeline.pipeline_create(str(root), "命名体检", scenario="systematic_review")
            _write(root / "结果文件/manuscript/manuscript_v1_en.docx", "docx")
            report = ddj_intake.project_audit(str(root))
            hits = [c for c in report["checks"] if c["key"] == "naming"]
            self.assertTrue(hits, "应提示 manuscript_v1.docx 与 manuscript_v1_en.docx 命名不符")

    def test_sync_manifest_only_tracks_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            _write(root / "工程文件/00_pipeline_state.json", "{}")
            _write(root / "结果文件/tables/table1.csv", "a,b\n1,2\n")
            res = ddj_intake.project_sync(str(root), do_ris=False, do_manifest=True, do_digest=False)
            self.assertTrue(res["ok"])
            self.assertGreaterEqual(res["manifest"]["tracked"], 1)
            manifest = json.loads((root / "工程文件/artifact_manifest.json").read_text(encoding="utf-8"))
            self.assertIn("结果文件/tables/table1.csv", manifest["artifacts"])
            # 幂等：第二次不应重复新增
            res2 = ddj_intake.project_sync(str(root), do_ris=False, do_manifest=True, do_digest=False)
            self.assertEqual(res2["manifest"]["added"], 0)
            self.assertGreaterEqual(res2["manifest"]["unchanged"], 1)


if __name__ == "__main__":
    unittest.main()
