import importlib.util
import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

BUS = Path(__file__).resolve().parents[1]
ROOT = BUS.parent
sys.path.insert(0, str(BUS))

from ddj_common import SESSION_TOKEN, venv_python  # noqa: E402


def load_docx_converter():
    path = ROOT / "tools" / "docx_to_html.py"
    spec = importlib.util.spec_from_file_location("ddj_docx_to_html", path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


class PlatformRuntimeTests(unittest.TestCase):
    def test_venv_python_supports_windows_and_posix_layouts(self):
        with tempfile.TemporaryDirectory() as tmp:
            windows = Path(tmp) / "venvs" / "win" / "Scripts" / "python.exe"
            windows.parent.mkdir(parents=True)
            windows.write_bytes(b"")
            self.assertEqual(venv_python("win", root=tmp), str(windows))

            posix = Path(tmp) / "venvs" / "posix" / "bin" / "python"
            posix.parent.mkdir(parents=True)
            posix.write_bytes(b"")
            self.assertEqual(venv_python("posix", root=tmp), str(posix))

    def test_session_token_uses_system_temp_directory(self):
        self.assertEqual(SESSION_TOKEN.parent, Path(tempfile.gettempdir()))

    def test_docx_preview_is_stdlib_and_cross_platform(self):
        converter = load_docx_converter()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "preview.docx"
            with zipfile.ZipFile(path, "w") as archive:
                archive.writestr(
                    "word/document.xml",
                    """<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>手稿标题</w:t></w:r></w:p>
    <w:p><w:r><w:t>正文 &amp; 预览</w:t></w:r></w:p>
    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
  </w:body>
</w:document>""",
                )
            output = converter.convert(path)
            self.assertIn("<h1>手稿标题</h1>", output)
            self.assertIn("正文 &amp; 预览", output)
            self.assertIn("<table>", output)


if __name__ == "__main__":
    unittest.main()
