"""引用核验范围回归：只核验最新稿；文献库不算待核验引用；流程图不阻塞推进。"""
import os
import tempfile
import unittest
from pathlib import Path

import citation_verification as cv
import ddj_vision


def _write(path: Path, text: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


MANU = """# 稿件
正文引用 [1]。
## 参考文献
1. Author A. Title. Journal. 2020. doi:10.1000/x
"""


class CitationScopeTests(unittest.TestCase):
    def test_only_latest_manuscript_version_is_verified(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "手稿文书").mkdir()
            # 旧稿有格式问题（无参考文献段）
            _write(root / "手稿文书/manuscript_v1.md", "# 稿件\n引用 [1]。\n")
            _write(root / "手稿文书/manuscript_v7.md", MANU)
            snap = cv.collect(str(root))
            rels = [f["path"] for f in snap["files"]]
            self.assertIn("手稿文书/manuscript_v7.md", rels)
            self.assertNotIn("手稿文书/manuscript_v1.md", rels)
            self.assertEqual(len(snap["entries"]), 1)
            self.assertEqual(snap["issues"], [])

    def test_library_is_index_not_verification_entries(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            _write(root / "结果文件/literature/a.ris", "TY  - JOUR\nTI  - T\nER  - \n")
            _write(root / "手稿文书/manuscript_v1.md", MANU)
            snap = cv.collect(str(root))
            self.assertEqual(snap["library_count"], 1)
            self.assertEqual(len(snap["entries"]), 1, "RIS 不应计入稿件引用条目")

    def test_prisma_diagram_waives_csv_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "结果文件/figures").mkdir(parents=True)
            img = root / "结果文件/figures/prisma_2020.png"
            # 1x1 PNG
            img.write_bytes(bytes.fromhex(
                "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
                "0000000a49444154789c6300010000050001 0d0a2db4 0000000049454e44ae426082".replace(" ", "")))
            res = ddj_vision.audit_figures(str(root), ai=False)
            self.assertEqual(res["summary"]["data_issues"], 0)
            self.assertEqual(res["figures"][0]["data"]["status"], "diagram")


if __name__ == "__main__":
    unittest.main()
