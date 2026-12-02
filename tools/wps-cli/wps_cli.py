#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""wps-cli — WPS Office 文档（docx/xlsx/pptx/pdf）命令行操作组件。

设计约束（v1）：
* 纯标准库 + 已装三方库（python-docx / openpyxl / python-pptx / pdfinfo / pdftotext / soffice），不新增依赖。
* 不写死用户路径；不联网。
* 依赖缺失或不支持的格式一律显式报 `unsupported` 并以退出码 3 结束，绝不返回成功。

退出码：
    0  成功
    1  运行失败（文件不存在、转换失败、内容为空等）
    2  用法错误（argparse 默认）
    3  unsupported（格式不支持 / 依赖缺失）
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

__version__ = "1.0.0"

EXIT_OK = 0
EXIT_ERR = 1
EXIT_UNSUPPORTED = 3

# OOXML 格式的包内必需部件，用来确认扩展名没有撒谎
OOXML_MARKERS = {
    "docx": "word/document.xml",
    "xlsx": "xl/workbook.xml",
    "pptx": "ppt/presentation.xml",
}


class CliError(Exception):
    """普通运行失败（退出码 1）。"""


class Unsupported(Exception):
    """格式不支持或依赖缺失（退出码 3）。"""


# ---------------------------------------------------------------------------
# 输出与错误
# ---------------------------------------------------------------------------

def emit(payload: dict, as_json: bool, human_lines: list[str]) -> None:
    """统一的输出出口：--json 走 stdout 的 JSON，否则走人类可读文本。"""
    if as_json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        for line in human_lines:
            print(line)


def fail(err: Exception, command: str, as_json: bool) -> int:
    if isinstance(err, Unsupported):
        status, code = "unsupported", EXIT_UNSUPPORTED
    else:
        status, code = "error", EXIT_ERR
    if as_json:
        print(json.dumps({"ok": False, "command": command, "status": status,
                          "reason": str(err)}, ensure_ascii=False, indent=2))
    else:
        print(f"wps-cli: {status}: {err}", file=sys.stderr)
    return code


# ---------------------------------------------------------------------------
# 格式识别与依赖探测
# ---------------------------------------------------------------------------

def detect_format(path: Path) -> str:
    """按魔数+包内结构判定格式，扩展名只作辅助。"""
    if not path.exists():
        raise CliError(f"文件不存在：{path}")
    if not path.is_file():
        raise CliError(f"不是普通文件：{path}")

    with path.open("rb") as fh:
        head = fh.read(8)

    if head.startswith(b"%PDF"):
        return "pdf"

    ext = path.suffix.lower().lstrip(".")
    if ext in ("doc", "xls", "ppt"):
        raise Unsupported(
            f"旧版二进制格式 .{ext} 不支持；请先在 WPS/Office 中另存为 .{ext}x"
        )

    if head.startswith(b"PK"):
        try:
            with zipfile.ZipFile(path) as zf:
                names = set(zf.namelist())
        except zipfile.BadZipFile as exc:
            raise CliError(f"压缩包损坏，无法解析：{exc}") from exc
        for fmt, marker in OOXML_MARKERS.items():
            if marker in names:
                return fmt
        raise Unsupported(
            "是 zip/OOXML 包但不含 docx/xlsx/pptx 主体部件（可能是 .odt/.epub 等）："
            f"{path.name}"
        )

    raise Unsupported(f"无法识别的文件格式：{path.name}（支持 docx/xlsx/pptx/pdf）")


def require_module(module: str, hint: str):
    try:
        return __import__(module, fromlist=["_"])
    except ImportError as exc:
        raise Unsupported(f"缺少依赖 {module}（{hint}）：{exc}") from exc


def probe_soffice() -> str:
    """确认 soffice 真的能跑。

    macOS 上 /opt/homebrew/bin/soffice 只是个转发包装器，若 LibreOffice.app 被删，
    包装器仍存在但执行即失败——所以必须实跑 --version 才能判定可用性。
    """
    path = find_tool("soffice")
    if not path:
        raise Unsupported(
            "未找到 soffice（LibreOffice headless），无法转 PDF；"
            "可执行 `brew install --cask libreoffice`"
        )
    try:
        proc = subprocess.run([path, "--version"], capture_output=True,
                              text=True, timeout=120)
    except subprocess.TimeoutExpired:
        raise Unsupported(f"soffice 探测超时：{path}")
    except OSError as exc:
        raise Unsupported(f"soffice 无法执行（{path}）：{exc}")
    blob = f"{proc.stdout}\n{proc.stderr}"
    if proc.returncode != 0 or "libreoffice" not in blob.lower():
        detail = " ".join(blob.split())[:300]
        raise Unsupported(
            f"soffice 存在但不可用（退出码 {proc.returncode}）：{detail} "
            f"——通常是 LibreOffice.app 缺失/被移动，包装器 {path} 成了悬空转发；"
            "修复：`brew reinstall --cask libreoffice`"
        )
    return path


def find_tool(*names: str) -> str | None:
    """在 PATH 与常见安装位置里找外部命令。"""
    for name in names:
        found = shutil.which(name)
        if found:
            return found
    candidates = [
        "/opt/homebrew/bin/soffice",
        "/usr/local/bin/soffice",
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
    ]
    for name in names:
        for cand in candidates:
            if Path(cand).name == name and Path(cand).is_file():
                return cand
    return None


# ---------------------------------------------------------------------------
# docx 工具函数
# ---------------------------------------------------------------------------

def _iter_docx_paragraphs(doc, descend_tables: bool = True):
    """按文档顺序产出 (kind, obj)，覆盖正文段落与表格。

    descend_tables=True 时继续钻进单元格产出内部段落（统计/替换需要）；
    False 时表格整体作为一条产出，不再展开（抽文本时避免内容重复）。
    """
    body = doc.element.body
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    def walk(parent_elm, parent_obj):
        for child in parent_elm.iterchildren():
            tag = child.tag.rsplit("}", 1)[-1]
            if tag == "p":
                yield "p", Paragraph(child, parent_obj)
            elif tag == "tbl":
                table = Table(child, parent_obj)
                yield "tbl", table
                if descend_tables:
                    for row in table.rows:
                        for cell in row.cells:
                            yield from walk(cell._tc, cell)

    yield from walk(body, doc)


def _docx_all_paragraphs(doc):
    """正文 + 表格内的所有段落（含嵌套表格），用于统计与替换。"""
    for kind, obj in _iter_docx_paragraphs(doc):
        if kind == "p":
            yield obj


def _heading_level(paragraph) -> int | None:
    """从样式名解析标题层级：Heading 1 / 标题 1 / Title。"""
    style = getattr(paragraph.style, "name", "") or ""
    norm = style.strip()
    m = re.fullmatch(r"(?:Heading|标题|heading)\s*([1-9])", norm, flags=re.I)
    if m:
        return int(m.group(1))
    if re.fullmatch(r"(?:Title|标题)", norm, flags=re.I):
        return 0
    return None


def _count_words(text: str) -> tuple[int, int]:
    """返回 (words, cjk_chars)：words 按空白切分，cjk 单独统计汉字数。"""
    words = len(text.split())
    cjk = len(re.findall(r"[\u3400-\u4dbf\u4e00-\u9fff]", text))
    return words, cjk


# ---------------------------------------------------------------------------
# info
# ---------------------------------------------------------------------------

def cmd_info(args) -> int:
    path = Path(args.file).expanduser()
    fmt = detect_format(path)
    size = path.stat().st_size
    payload: dict = {"ok": True, "command": "info", "file": str(path),
                     "format": fmt, "size_bytes": size}
    human = [f"文件: {path}", f"格式: {fmt}", f"大小: {size} 字节"]

    if fmt == "docx":
        docx = require_module("docx", "python-docx")
        doc = docx.Document(str(path))
        paragraphs = list(_docx_all_paragraphs(doc))
        body_paragraphs = doc.paragraphs
        text_all = "\n".join(p.text for p in paragraphs)
        words, cjk = _count_words(text_all)
        chars = len(re.sub(r"\s", "", text_all))
        headings: dict[str, int] = {}
        for p in body_paragraphs:
            lvl = _heading_level(p)
            if lvl is not None:
                key = "Title" if lvl == 0 else str(lvl)
                headings[key] = headings.get(key, 0) + 1
        tables = doc.tables
        rows = sum(len(t.rows) for t in tables)
        payload.update({
            "paragraphs": len(body_paragraphs),
            "paragraphs_including_tables": len(paragraphs),
            "chars": chars,
            "words": words,
            "cjk_chars": cjk,
            "tables": len(tables),
            "table_rows": rows,
            "headings": headings,
        })
        title = (doc.core_properties.title or "").strip()
        if title:
            payload["core_title"] = title
        human += [f"段落数: {len(body_paragraphs)}（含表格内共 {len(paragraphs)}）",
                  f"字数(字符): {chars}；词数(空白切分): {words}；汉字: {cjk}",
                  f"表格数: {len(tables)}（共 {rows} 行）",
                  "标题层级: " + (", ".join(f"{k}:{v}" for k, v in sorted(headings.items())) or "无")]
        if title:
            human.append(f"文档标题(core): {title}")

    elif fmt == "xlsx":
        openpyxl = require_module("openpyxl", "openpyxl")
        wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
        sheets = []
        for ws in wb.worksheets:
            sheets.append({"name": ws.title,
                           "rows": ws.max_row or 0,
                           "cols": ws.max_column or 0})
        wb.close()
        payload["sheets"] = sheets
        payload["sheet_count"] = len(sheets)
        human.append(f"工作表数: {len(sheets)}")
        for s in sheets:
            human.append(f"  - {s['name']}: {s['rows']} 行 × {s['cols']} 列")

    elif fmt == "pptx":
        pptx = require_module("pptx", "python-pptx")
        prs = pptx.Presentation(str(path))
        notes = 0
        shapes = 0
        for slide in prs.slides:
            shapes += len(slide.shapes)
            if slide.has_notes_slide:
                if (slide.notes_slide.notes_text_frame.text or "").strip():
                    notes += 1
        payload.update({"slides": len(prs.slides), "slides_with_notes": notes,
                        "shapes": shapes})
        human += [f"幻灯片数: {len(prs.slides)}",
                  f"含备注的幻灯片: {notes}",
                  f"形状总数: {shapes}"]

    else:  # pdf
        pages = None
        pdfinfo = find_tool("pdfinfo")
        if pdfinfo:
            proc = subprocess.run([pdfinfo, str(path)], capture_output=True, text=True)
            if proc.returncode == 0:
                m = re.search(r"^Pages:\s+(\d+)", proc.stdout, flags=re.M)
                pages = int(m.group(1)) if m else None
        payload["pages"] = pages
        if pages is None:
            payload["note"] = "pdfinfo 不可用，页数未知（格式/大小判定不受影响）"
        human.append(f"页数: {pages if pages is not None else '未知（pdfinfo 不可用）'}")

    emit(payload, args.json, human)
    return EXIT_OK


# ---------------------------------------------------------------------------
# text
# ---------------------------------------------------------------------------

def cmd_text(args) -> int:
    path = Path(args.file).expanduser()
    fmt = detect_format(path)
    chunks: list[str] = []

    if fmt == "docx":
        docx = require_module("docx", "python-docx")
        doc = docx.Document(str(path))
        for kind, obj in _iter_docx_paragraphs(doc, descend_tables=False):
            if kind == "p":
                if obj.text.strip():
                    chunks.append(obj.text)
            else:
                for row in obj.rows:
                    cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                    if any(cells):
                        chunks.append("\t".join(cells))

    elif fmt == "xlsx":
        openpyxl = require_module("openpyxl", "openpyxl")
        wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
        for ws in wb.worksheets:
            chunks.append(f"# Sheet: {ws.title}")
            for row in ws.iter_rows(values_only=True):
                if row is None:
                    continue
                cells = ["" if v is None else str(v) for v in row]
                if any(c.strip() for c in cells):
                    chunks.append("\t".join(cells))
        wb.close()

    elif fmt == "pptx":
        pptx = require_module("pptx", "python-pptx")
        prs = pptx.Presentation(str(path))
        for idx, slide in enumerate(prs.slides, start=1):
            chunks.append(f"# Slide {idx}")
            for shape in slide.shapes:
                if shape.has_text_frame:
                    text = shape.text_frame.text.strip()
                    if text:
                        chunks.append(text)
                if getattr(shape, "has_table", False) and shape.has_table:
                    for row in shape.table.rows:
                        cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                        if any(cells):
                            chunks.append("\t".join(cells))
            if slide.has_notes_slide:
                notes = slide.notes_slide.notes_text_frame.text.strip()
                if notes:
                    chunks.append(f"# Notes {idx}")
                    chunks.append(notes)

    else:  # pdf
        pdftotext = find_tool("pdftotext")
        if not pdftotext:
            raise Unsupported("缺少 pdftotext（poppler）—— PDF 文本抽取不可用")
        proc = subprocess.run([pdftotext, "-layout", str(path), "-"],
                              capture_output=True, text=True)
        if proc.returncode != 0:
            raise CliError(f"pdftotext 失败（退出码 {proc.returncode}）："
                           f"{proc.stderr.strip()[:300]}")
        chunks.append(proc.stdout.rstrip("\n"))

    text = "\n".join(chunks)
    words, cjk = _count_words(text)
    payload = {"ok": True, "command": "text", "file": str(path), "format": fmt,
               "chars": len(text), "words": words, "cjk_chars": cjk,
               "lines": text.count("\n") + (1 if text else 0)}
    if args.json:
        payload["text"] = text
        emit(payload, True, [])
    else:
        sys.stdout.write(text)
        if text and not text.endswith("\n"):
            sys.stdout.write("\n")
    return EXIT_OK


# ---------------------------------------------------------------------------
# tables
# ---------------------------------------------------------------------------

_SAFE_NAME = re.compile(r"[^0-9A-Za-z\u4e00-\u9fff._-]+")


def _safe(name: str, fallback: str = "sheet") -> str:
    cleaned = _SAFE_NAME.sub("_", name).strip("._-")
    return cleaned or fallback


def _write_csv(rows, dest: Path) -> int:
    """写 CSV（utf-8-sig，WPS/Excel 直接双击不乱码），返回写入行数。"""
    import csv

    count = 0
    with dest.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.writer(fh)
        for row in rows:
            writer.writerow(row)
            count += 1
    return count


def cmd_tables(args) -> int:
    path = Path(args.file).expanduser()
    fmt = detect_format(path)
    out_dir = Path(args.out).expanduser()
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest: list[dict] = []
    stem = _safe(path.stem, "document")

    if fmt == "docx":
        docx = require_module("docx", "python-docx")
        doc = docx.Document(str(path))
        tables = doc.tables
        if not tables:
            raise CliError(f"文档中没有表格：{path.name}")
        for idx, table in enumerate(tables, start=1):
            rows = []
            for row in table.rows:
                rows.append([cell.text.strip() for cell in row.cells])
            dest = out_dir / f"{stem}.table{idx:02d}.csv"
            n = _write_csv(rows, dest)
            manifest.append({"index": idx, "rows": n,
                             "cols": len(rows[0]) if rows else 0,
                             "path": str(dest), "bytes": dest.stat().st_size})

    elif fmt == "xlsx":
        openpyxl = require_module("openpyxl", "openpyxl")
        wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
        try:
            for ws in wb.worksheets:
                dest = out_dir / f"{stem}.{_safe(ws.title)}.csv"
                n = _write_csv(ws.iter_rows(values_only=True), dest)
                manifest.append({"sheet": ws.title, "rows": n,
                                 "cols": ws.max_column or 0,
                                 "path": str(dest), "bytes": dest.stat().st_size})
        finally:
            wb.close()
        if not manifest:
            raise CliError(f"工作簿中没有可导出的工作表：{path.name}")

    else:
        raise Unsupported(f"tables 仅支持 docx/xlsx，收到 {fmt}")

    payload = {"ok": True, "command": "tables", "file": str(path), "format": fmt,
               "out_dir": str(out_dir), "count": len(manifest), "tables": manifest}
    human = [f"导出 {len(manifest)} 个表 → {out_dir}"]
    for item in manifest:
        label = item.get("sheet") or f"table{item.get('index')}"
        human.append(f"  - {label}: {item['rows']} 行 × {item['cols']} 列 "
                     f"→ {Path(item['path']).name} ({item['bytes']} 字节)")
    emit(payload, args.json, human)
    return EXIT_OK


# ---------------------------------------------------------------------------
# replace
# ---------------------------------------------------------------------------

def _replace_in_paragraph(paragraph, find: str, repl: str) -> int:
    """在单个段落内做 run 级替换；保留所有 run 及其格式，不拆段落。

    跨 run 命中时按「原位置比例」把替换文本分摊到被命中的各个 run：
    替换文本的第 k 个字符落到原命中区间内第 s+floor(k*(e-s)/len(repl)) 个字符
    所属的 run 上。这样「**42** 例受试者」→「**58** 例受试者」时加粗仍只包住数字，
    run 数量与各自 rPr 都不变。
    """
    runs = paragraph.runs
    if not runs:
        return 0
    texts = [r.text or "" for r in runs]
    full = "".join(texts)
    if find not in full:
        return 0

    matches = [(m.start(), m.end()) for m in re.finditer(re.escape(find), full)]
    if not matches:
        return 0

    # 为每个替换文本字符预先算出它归属的原文位置
    owners: list[list[int]] = []
    for (ms, me) in matches:
        span = me - ms
        chars = repl if isinstance(repl, str) else str(repl)
        if span <= 0:
            owners.append([ms] * len(chars))
            continue
        owners.append([ms + (k * span) // len(chars) if chars else ms
                       for k in range(len(chars))])

    spans = []
    pos = 0
    for t in texts:
        spans.append((pos, pos + len(t)))
        pos += len(t)

    new_texts: list[str] = []
    mi = 0
    for ridx, (rs, re_) in enumerate(spans):
        out: list[str] = []
        i = rs
        while i < re_:
            while mi < len(matches) and matches[mi][1] <= i:
                mi += 1
            if mi >= len(matches):
                out.append(full[i:re_])
                break
            ms, me = matches[mi]
            if ms > i:
                stop = min(ms, re_)
                out.append(full[i:stop])
                i = stop
                continue
            # ms <= i < me：命中区间内。命中起点可能落在前一个 run，
            # 因此「本 run 中第一个进入命中区间的字符」处输出本 run 分摊到的字符。
            if i == max(ms, rs):
                out.extend(repl[k] for k, owner in enumerate(owners[mi])
                           if rs <= owner < re_)
            i = min(me, re_)
        new_texts.append("".join(out))

    for run, new in zip(runs, new_texts):
        if (run.text or "") != new:
            run.text = new
    return len(matches)


def cmd_replace(args) -> int:
    path = Path(args.file).expanduser()
    fmt = detect_format(path)
    if fmt != "docx":
        raise Unsupported(f"replace 仅支持 docx（保留 run 级格式），收到 {fmt}")
    if not args.find:
        raise CliError("--find 不能为空")

    docx = require_module("docx", "python-docx")
    doc = docx.Document(str(path))

    total = 0
    paragraphs = list(_docx_all_paragraphs(doc))
    for paragraph in paragraphs:
        total += _replace_in_paragraph(paragraph, args.find, args.replace)

    if args.in_place and args.out:
        raise CliError("--in-place 与 --out 互斥")
    if args.in_place:
        dest = path
        mode = "in-place"
    elif args.out:
        dest = Path(args.out).expanduser()
        mode = "out"
    else:
        dest = path.with_name(f"{path.stem}.replaced{path.suffix}")
        mode = "default"

    if total:
        dest.parent.mkdir(parents=True, exist_ok=True)
        doc.save(str(dest))

    payload = {"ok": True, "command": "replace", "file": str(path),
               "find": args.find, "replace_with": args.replace,
               "find_len": len(args.find),
               "replacements": total, "write_mode": mode,
               "modified": bool(total), "output": str(dest) if total else None,
               "scanned_paragraphs": len(paragraphs)}
    if args.count and not args.json:
        print(total)                      # 只输出数字，便于 shell 取值
        return EXIT_OK
    human = [f"扫描段落: {len(paragraphs)}",
             f"替换次数: {total}"]
    if total:
        human.append(f"写入: {dest}（{mode}）")
    else:
        human.append("未命中，未写出文件（原文件未改动）")
    emit(payload, args.json, human)
    return EXIT_OK


# ---------------------------------------------------------------------------
# pdf
# ---------------------------------------------------------------------------

def cmd_pdf(args) -> int:
    """用 soffice 转 PDF。

    转换在**独立的临时输出目录**里进行：先校验产物（存在、非 0 字节、%PDF 魔数），
    校验通过才搬到目标路径。这样既不会把上一次的残留 PDF 当成本次成果，
    也不会在失败时覆盖用户已有的同名文件。
    """
    path = Path(args.file).expanduser()
    fmt = detect_format(path)
    if fmt == "pdf":
        raise Unsupported("输入已经是 PDF，无需转换")
    if fmt not in ("docx", "xlsx", "pptx"):
        raise Unsupported(f"不支持转换的格式：{fmt}")

    # 先校验参数，再探测依赖：用户的 --out 写错时应先看到自己的问题
    dest = Path(args.out).expanduser() if args.out else path.with_suffix(".pdf")
    if dest.suffix.lower() != ".pdf":
        raise CliError(f"--out 必须以 .pdf 结尾：{dest}")

    soffice = probe_soffice()

    with tempfile.TemporaryDirectory(prefix="wps-cli-lo-") as profile, \
            tempfile.TemporaryDirectory(prefix="wps-cli-out-") as stage:
        cmd = [soffice,
               f"-env:UserInstallation=file://{profile}",
               "--headless", "--norestore", "--convert-to", "pdf",
               "--outdir", stage, str(path)]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
        if proc.returncode != 0:
            raise CliError(f"soffice 退出码 {proc.returncode}："
                           f"{(proc.stderr or proc.stdout).strip()[:400]}")

        produced = Path(stage) / f"{path.stem}.pdf"
        if not produced.exists():
            raise CliError(
                "soffice 返回 0 但未产出 PDF（如实报错，不伪造）："
                f"stdout={(proc.stdout or '').strip()[:300]} "
                f"stderr={(proc.stderr or '').strip()[:300]}"
            )
        size = produced.stat().st_size
        if size == 0:
            raise CliError("soffice 产出了 0 字节 PDF")
        with produced.open("rb") as fh:
            if not fh.read(5).startswith(b"%PDF"):
                suspect = dest.with_suffix(".invalid.pdf")
                suspect.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(produced, suspect)
                raise CliError(f"产物不是 PDF（魔数校验失败），已保留待查：{suspect}")

        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(produced), str(dest))

    pages = None
    pdfinfo = find_tool("pdfinfo")
    if pdfinfo:
        info = subprocess.run([pdfinfo, str(dest)], capture_output=True, text=True)
        if info.returncode == 0:
            m = re.search(r"^Pages:\s+(\d+)", info.stdout, flags=re.M)
            pages = int(m.group(1)) if m else None

    payload = {"ok": True, "command": "pdf", "file": str(path), "source_format": fmt,
               "output": str(dest), "bytes": dest.stat().st_size,
               "pages": pages, "page_count_source": "pdfinfo" if pages else None}
    emit(payload, args.json,
         [f"已转换: {path.name} → {dest}",
          f"大小: {dest.stat().st_size} 字节",
          f"页数: {pages if pages is not None else '未知（pdfinfo 不可用）'}"])
    return EXIT_OK


# ---------------------------------------------------------------------------
# open
# ---------------------------------------------------------------------------

def cmd_open(args) -> int:
    path = Path(args.file).expanduser()
    detect_format(path)                    # 顺带做存在性/格式校验
    if os.name == "nt":
        os.startfile(str(path))            # type: ignore[attr-defined]
        emit({"ok": True, "command": "open", "file": str(path),
              "app": "default", "blocking": False},
             args.json, [f"已用系统默认应用打开: {path}"])
        return EXIT_OK
    if sys.platform != "darwin":
        opener = shutil.which("xdg-open")
        if not opener:
            raise Unsupported(f"未找到系统文件打开器，当前平台 {sys.platform}")
        proc = subprocess.Popen([opener, str(path)], stdout=subprocess.DEVNULL,
                                stderr=subprocess.PIPE, start_new_session=True)
        emit({"ok": True, "command": "open", "file": str(path),
              "app": "xdg-open", "pid": proc.pid, "blocking": False},
             args.json, [f"已用 xdg-open 打开: {path}", f"子进程 PID: {proc.pid}（非阻塞）"])
        return EXIT_OK

    app = Path("/Applications/wpsoffice.app")
    if not app.exists():
        raise Unsupported("未找到 /Applications/wpsoffice.app")

    if not os.access(path, os.R_OK):
        raise CliError(f"文件不可读：{path}")

    proc = subprocess.Popen(["/usr/bin/open", "-a", "wpsoffice", str(path)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                            start_new_session=True)
    payload = {"ok": True, "command": "open", "file": str(path),
               "app": "wpsoffice", "pid": proc.pid, "blocking": False}
    emit(payload, args.json,
         [f"已用 wpsoffice 打开: {path}", f"子进程 PID: {proc.pid}（非阻塞）"])
    return EXIT_OK


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser() -> argparse.ArgumentParser:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--json", action="store_true", default=argparse.SUPPRESS,
                        help="以 JSON 输出（放在子命令后同样有效）")

    parser = argparse.ArgumentParser(
        prog="wps-cli",
        description="WPS Office 文档命令行工具（docx/xlsx/pptx/pdf）",
        epilog="退出码：0 成功 / 1 运行失败 / 2 用法错误 / 3 unsupported",
    )
    parser.add_argument("--version", action="version", version=f"wps-cli {__version__}")
    parser.add_argument("--json", action="store_true", help="以 JSON 输出")
    sub = parser.add_subparsers(dest="command", metavar="<command>")

    p_info = sub.add_parser("info", parents=[common], help="文件格式/规模/结构统计")
    p_info.add_argument("file")
    p_info.set_defaults(func=cmd_info)

    p_text = sub.add_parser("text", parents=[common], help="抽取纯文本")
    p_text.add_argument("file")
    p_text.set_defaults(func=cmd_text)

    p_tables = sub.add_parser("tables", parents=[common], help="导出表格为 CSV")
    p_tables.add_argument("file")
    p_tables.add_argument("--out", required=True, metavar="DIR", help="CSV 输出目录")
    p_tables.set_defaults(func=cmd_tables)

    p_replace = sub.add_parser("replace", parents=[common], help="docx 查找替换")
    p_replace.add_argument("file")
    p_replace.add_argument("--find", required=True, help="要查找的文本")
    p_replace.add_argument("--replace", default="", help="替换成什么（默认为空=删除）")
    p_replace.add_argument("--out", metavar="FILE", help="输出文件（默认 <stem>.replaced.docx）")
    p_replace.add_argument("--in-place", action="store_true", help="直接改原文件")
    p_replace.add_argument("--count", action="store_true", help="只输出替换次数")
    p_replace.set_defaults(func=cmd_replace)

    p_pdf = sub.add_parser("pdf", parents=[common], help="转 PDF")
    p_pdf.add_argument("file")
    p_pdf.add_argument("--out", metavar="FILE", help="输出 PDF 路径（默认同名 .pdf）")
    p_pdf.set_defaults(func=cmd_pdf)

    p_open = sub.add_parser("open", parents=[common], help="用 WPS 打开（macOS）")
    p_open.add_argument("file")
    p_open.set_defaults(func=cmd_open)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "command", None):
        parser.print_help()
        return EXIT_ERR
    if not hasattr(args, "json"):
        args.json = False
    try:
        return args.func(args)
    except (CliError, Unsupported) as exc:
        return fail(exc, args.command, args.json)
    except subprocess.TimeoutExpired:
        return fail(CliError("外部命令超时"), args.command, args.json)
    except Exception as exc:                                # noqa: BLE001
        return fail(CliError(f"{type(exc).__name__}: {exc}"), args.command, args.json)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except BrokenPipeError:
        # 下游（head/less）提前关管道时静默退出，不留难看的 traceback
        try:
            os.dup2(os.open(os.devnull, os.O_WRONLY), sys.stdout.fileno())
        except OSError:
            pass
        sys.exit(EXIT_OK)
