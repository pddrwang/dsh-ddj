#!/usr/bin/env python3
"""Small cross-platform DOCX-to-HTML previewer (stdlib only).

This is a preview fallback for systems without macOS `textutil` or Microsoft
Word automation. It preserves paragraphs, headings, basic run emphasis, line
breaks, and tables. Complex floating layouts, headers, footnotes, and embedded
objects remain visible only in the original Office application.
"""

from __future__ import annotations

import argparse
import html
import json
import sys
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _run_html(run):
    text = []
    for node in run.iter():
        if node.tag == W + "t" and node.text:
            text.append(html.escape(node.text))
        elif node.tag == W + "tab":
            text.append("&emsp;")
        elif node.tag in (W + "br", W + "cr"):
            text.append("<br>")
    value = "".join(text)
    if not value:
        return ""
    rpr = run.find(W + "rPr")
    if rpr is not None:
        if rpr.find(W + "b") is not None:
            value = f"<strong>{value}</strong>"
        if rpr.find(W + "i") is not None:
            value = f"<em>{value}</em>"
        if rpr.find(W + "u") is not None:
            value = f"<u>{value}</u>"
    return value


def _paragraph_html(node):
    body = "".join(_run_html(run) for run in node.findall(W + "r"))
    style = node.find(f"{W}pPr/{W}pStyle")
    style_name = style.get(W + "val", "") if style is not None else ""
    match = next((level for level in range(1, 7) if style_name.lower() == f"heading{level}"), 0)
    if not body:
        return "<p><br></p>"
    return f"<h{match}>{body}</h{match}>" if match else f"<p>{body}</p>"


def _table_html(node):
    rows = []
    for row in node.findall(W + "tr"):
        cells = []
        for cell in row.findall(W + "tc"):
            paragraphs = "".join(_paragraph_html(p) for p in cell.findall(W + "p"))
            cells.append(f"<td>{paragraphs}</td>")
        rows.append("<tr>" + "".join(cells) + "</tr>")
    return "<table>" + "".join(rows) + "</table>"


def convert(path: Path) -> str:
    if path.suffix.lower() != ".docx":
        raise ValueError("only .docx files are supported")
    with zipfile.ZipFile(path) as archive:
        document = archive.read("word/document.xml")
    root = ET.fromstring(document)
    body = root.find(W + "body")
    if body is None:
        raise ValueError("DOCX has no document body")
    fragments = []
    for child in body:
        if child.tag == W + "p":
            fragments.append(_paragraph_html(child))
        elif child.tag == W + "tbl":
            fragments.append(_table_html(child))
    return (
        "<!doctype html><html><head><meta charset=\"utf-8\">"
        "<style>body{font:15px/1.65 system-ui,sans-serif;color:inherit;margin:0}"
        "h1,h2,h3,h4,h5,h6{line-height:1.35;margin:1em 0 .45em}"
        "p{margin:.5em 0}table{border-collapse:collapse;width:100%;margin:1em 0}"
        "td{border:1px solid currentColor;padding:6px 8px;vertical-align:top}"
        "</style></head><body>"
        + "".join(fragments)
        + "</body></html>"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Cross-platform DOCX preview")
    parser.add_argument("file")
    parser.add_argument("--out")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    path = Path(args.file).expanduser()
    try:
        output = convert(path)
    except Exception as exc:
        if args.json:
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        else:
            print(f"docx_to_html: {exc}", file=sys.stderr)
        return 1
    if args.out:
        Path(args.out).write_text(output, encoding="utf-8")
        if args.json:
            print(json.dumps({"ok": True, "path": str(path), "out": args.out}, ensure_ascii=False))
    else:
        print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
