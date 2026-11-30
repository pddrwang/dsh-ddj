#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 wps-cli 自测用的三份样例文件（docx/xlsx/pptx）。

用法：  python3 examples/make_samples.py [OUTPUT_DIR]
默认输出到临时目录并打印路径；只依赖 python-docx / openpyxl / python-pptx。
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

def make_docx(path: Path) -> None:
    from docx import Document
    from docx.shared import Pt

    doc = Document()
    doc.core_properties.title = "wps-cli 自测文档"
    doc.add_heading("材料与方法", level=1)
    p = doc.add_paragraph("本研究纳入 ")
    p.add_run("42").bold = True
    p.add_run(" 例受试者，")           # 跨 run 的检索目标：42 例受试者
    p.add_run("随访 12 个月。")
    doc.add_heading("结果", level=1)
    doc.add_heading("主要终点", level=2)
    doc.add_paragraph("主要终点为总生存期(OS)，次要终点为无进展生存期(PFS)。")
    doc.add_paragraph("备注：替换脚本应保持本段格式不变。")

    table1 = doc.add_table(rows=3, cols=3)
    table1.style = "Table Grid"
    for j, head in enumerate(["指标", "试验组", "对照组"]):
        table1.cell(0, j).text = head
    for i, row in enumerate([["n", "42", "40"], ["OS 中位数(月)", "18.4", "12.1"]], start=1):
        for j, val in enumerate(row):
            table1.cell(i, j).text = val

    table2 = doc.add_table(rows=2, cols=2)
    table2.style = "Table Grid"
    table2.cell(0, 0).text = "不良事件"
    table2.cell(0, 1).text = "发生率"
    table2.cell(1, 0).text = "乏力"
    table2.cell(1, 1).text = "12/42 (28.6%)"

    # 表格内也放一处待替换文本，验证替换覆盖表格
    table2.cell(1, 1).paragraphs[0].add_run(" [占位]")
    doc.save(str(path))


def make_xlsx(path: Path) -> None:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws1 = wb.active
    ws1.title = "入组"
    ws1["A1"] = "编号"
    ws1["B1"] = "组别"
    ws1["C1"] = "年龄"
    ws1["A1"].font = Font(bold=True)
    for i, (pid, arm, age) in enumerate(
            [("S-001", "试验组", 62), ("S-002", "对照组", 58), ("S-003", "试验组", 71)],
            start=2):
        ws1.cell(i, 1, pid)
        ws1.cell(i, 2, arm)
        ws1.cell(i, 3, age)

    ws2 = wb.create_sheet("终点")
    ws2.append(["编号", "OS(月)", "PFS(月)"])
    ws2.append(["S-001", 18.4, 9.2])
    ws2.append(["S-002", 12.1, 6.0])
    wb.save(str(path))


def make_pptx(path: Path) -> None:
    from pptx import Presentation
    from pptx.util import Inches

    prs = Presentation()
    slide1 = prs.slides.add_slide(prs.slide_layouts[1])
    slide1.shapes.title.text = "wps-cli 自测演示"
    slide1.placeholders[1].text = "docx / xlsx / pptx / pdf 一体化命令行"

    slide2 = prs.slides.add_slide(prs.slide_layouts[5])
    slide2.shapes.title.text = "关键数据"
    table = slide2.shapes.add_table(2, 2, Inches(1), Inches(2), Inches(6), Inches(1)).table
    table.cell(0, 0).text = "指标"
    table.cell(0, 1).text = "数值"
    table.cell(1, 0).text = "ORR"
    table.cell(1, 1).text = "38.1%"
    slide2.notes_slide.notes_text_frame.text = "备注：本页数据来自样例，非真实结果。"

    slide3 = prs.slides.add_slide(prs.slide_layouts[1])
    slide3.shapes.title.text = "结论"
    slide3.placeholders[1].text = "三份样例文件均已生成，可用于实测。"
    prs.save(str(path))


def main() -> int:
    out_dir = Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else Path(
        tempfile.mkdtemp(prefix="wps-cli-samples-"))
    out_dir.mkdir(parents=True, exist_ok=True)
    make_docx(out_dir / "sample.docx")
    make_xlsx(out_dir / "sample.xlsx")
    make_pptx(out_dir / "sample.pptx")
    for name in ("sample.docx", "sample.xlsx", "sample.pptx"):
        f = out_dir / name
        print(f"{f}  {f.stat().st_size} 字节")
    return 0


if __name__ == "__main__":
    sys.exit(main())
