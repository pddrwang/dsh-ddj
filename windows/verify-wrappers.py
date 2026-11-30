#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""verify-wrappers.py — 校验 ~/ddj/windows/*.cmd|*.ps1 与技能里的 bsf/search 包装。

本机（macOS/Linux）没有 cmd.exe / PowerShell，无法真正执行 .cmd/.ps1，
所以这里做**静态契约检查**：换行符、POSIX-only 语法残留、退出码透传、参数透传、
被引用的目标文件是否存在。在 Windows 上可加 --run 直接跑一遍。

用法：
    python verify-wrappers.py                # 只做静态检查
    python verify-wrappers.py --run          # 额外真实执行（仅 Windows 有效）
    python verify-wrappers.py --json         # 机器可读输出
退出码：0 全部通过 / 1 有失败项
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

HOME = Path.home()
ROOT = Path(os.environ.get("DDJ_ROOT") or (HOME / "ddj"))

# (文件, 期望透传参数标记, 期望退出码标记, 必须存在的目标文件)
WRAPPERS = [
    {
        "file": ROOT / "windows" / "ddj.cmd",
        "kind": "cmd",
        "passthrough": ["%*"],
        "targets": [ROOT / "tools" / "ddj.py"],
        "probe": ["--help"],
    },
    {
        "file": ROOT / "windows" / "ddj.ps1",
        "kind": "ps1",
        "passthrough": ["@args"],
        "targets": [ROOT / "tools" / "ddj.py"],
        "probe": ["--help"],
    },
    {
        "file": ROOT / "windows" / "wps-cli.cmd",
        "kind": "cmd",
        "passthrough": ["%*"],
        "targets": [ROOT / "tools" / "wps-cli" / "wps_cli.py"],
        "probe": ["--version"],
    },
    {
        "file": ROOT / "skills" / "browser-search-fallback" / "scripts" / "bsf.cmd",
        "kind": "cmd",
        "passthrough": ["%*"],
        "targets": [ROOT / "skills" / "browser-search-fallback" / "scripts" / "bsf-node.mjs"],
        "probe": ["--version"],
    },
    {
        "file": ROOT / "skills" / "browser-search-fallback" / "scripts" / "bsf.ps1",
        "kind": "ps1",
        "passthrough": ["@args"],
        "targets": [ROOT / "skills" / "browser-search-fallback" / "scripts" / "bsf-node.mjs"],
        "probe": ["--version"],
    },
    {
        "file": ROOT / "skills" / "cochrane-skill" / "scripts" / "search.cmd",
        "kind": "cmd",
        "passthrough": ["%*"],
        "targets": [ROOT / "skills" / "cochrane-skill" / "scripts" / "search-node.mjs"],
        "probe": ["--version"],
    },
    {
        "file": ROOT / "skills" / "cochrane-skill" / "scripts" / "search.ps1",
        "kind": "ps1",
        "passthrough": ["@args"],
        "targets": [ROOT / "skills" / "cochrane-skill" / "scripts" / "search-node.mjs"],
        "probe": ["--version"],
    },
]

POSIX_ONLY = [
    (re.compile(r"^\s*source\s", re.M), "shell 的 source 不能用"),
    (re.compile(r"#!/bin/sh|#!/usr/bin/env bash|#!/bin/bash"), "sh/bash shebang"),
    (re.compile(r"/opt/homebrew"), "写死了 macOS Homebrew 路径"),
    (re.compile(r"/Users/"), "写死了 macOS 用户目录"),
    (re.compile(r"\bbash\s+-c\b"), "bash -c"),
    (re.compile(r"\$\{HOME\}|\$HOME\b"), "POSIX $HOME（Windows 应使用 %USERPROFILE% 或 $env:USERPROFILE）"),
    (re.compile(r"&&\s*exec\b"), "shell 的 exec"),
]


def read_text(p: Path) -> str:
    return p.read_text(encoding="utf-8", errors="replace")


def check_one(spec: dict) -> dict:
    p: Path = spec["file"]
    kind = spec["kind"]
    result = {"file": str(p.relative_to(ROOT)) if p.is_relative_to(ROOT) else str(p),
              "kind": kind, "ok": True, "problems": [], "notes": []}

    if not p.exists():
        result["ok"] = False
        result["problems"].append("文件不存在")
        return result

    raw = p.read_bytes()
    text = raw.decode("utf-8", errors="replace")

    # 1) Windows 换行：.cmd/.ps1 用 CRLF 最稳（避免某些 cmd 版本对 LF-only 的 goto/label 异常）
    lf_only = raw.count(b"\n")
    crlf = raw.count(b"\r\n")
    if lf_only and crlf != lf_only:
        result["ok"] = False
        result["problems"].append(f"换行符不是纯 CRLF（CRLF={crlf}, LF={lf_only}）")
    else:
        result["notes"].append(f"CRLF 换行 OK（{crlf} 行）")

    # 2) POSIX-only 残留
    for pattern, desc in POSIX_ONLY:
        if pattern.search(text):
            result["ok"] = False
            result["problems"].append(f"发现 POSIX-only 用法：{desc}")

    # 3) 参数透传
    for token in spec["passthrough"]:
        if token not in text:
            result["ok"] = False
            result["problems"].append(f"缺少参数透传标记 {token}")

    # 4) 退出码透传
    if kind == "cmd":
        if not re.search(r"exit\s+/b\s+%\w+%|exit\s+/b\s+\d+", text, re.I):
            result["ok"] = False
            result["problems"].append("缺少 exit /b 退出码透传")
        else:
            result["notes"].append("exit /b 退出码透传 OK")
    else:
        if not re.search(r"exit\s+\$LASTEXITCODE|exit\s+\d+", text, re.I):
            result["ok"] = False
            result["problems"].append("缺少 exit $LASTEXITCODE / exit <n>")
        else:
            result["notes"].append("exit $LASTEXITCODE 退出码透传 OK")

    # 5) 引用的目标文件必须真实存在
    for t in spec["targets"]:
        if not t.exists():
            result["ok"] = False
            result["problems"].append(f"引用的目标不存在：{t.relative_to(ROOT)}")

    # 6) 是否残留未展开占位符
    if re.search(r"\$\{[A-Za-z_][A-Za-z0-9_]*\}", text):
        result["ok"] = False
        result["problems"].append("残留未展开的 ${...} 占位符")

    return result


def run_one(spec: dict) -> dict:
    """在 Windows 上真实执行一次（其他平台跳过）。"""
    p: Path = spec["file"]
    out = {"file": p.name, "ran": False, "rc": None, "stdout": ""}
    if sys.platform != "win32":
        out["skipped"] = "非 Windows 平台，跳过真实执行"
        return out
    if spec["kind"] == "cmd":
        cmd = ["cmd", "/c", str(p), *spec["probe"]]
    else:
        ps = shutil.which("powershell") or shutil.which("pwsh")
        if not ps:
            out["skipped"] = "找不到 powershell/pwsh"
            return out
        cmd = [ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(p), *spec["probe"]]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        out.update(ran=True, rc=proc.returncode,
                   stdout=(proc.stdout or proc.stderr or "").strip()[:300])
    except Exception as exc:                      # noqa: BLE001
        out.update(ran=True, rc=-1, stdout=f"执行异常：{exc}")
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", action="store_true", help="额外真实执行（仅 Windows）")
    ap.add_argument("--json", action="store_true", help="机器可读输出")
    args = ap.parse_args()

    results = [check_one(s) for s in WRAPPERS]
    runs = [run_one(s) for s in WRAPPERS] if args.run else []

    failed = [r for r in results if not r["ok"]]
    if args.json:
        print(json.dumps({"root": str(ROOT), "results": results, "runs": runs}, ensure_ascii=False, indent=2))
    else:
        print(f"根目录：{ROOT}\n")
        for r in results:
            mark = "PASS" if r["ok"] else "FAIL"
            print(f"[{mark}] {r['file']}  ({r['kind']})")
            for n in r["notes"]:
                print(f"       · {n}")
            for pb in r["problems"]:
                print(f"       ✗ {pb}")
        if runs:
            print()
            for run in runs:
                if run.get("skipped"):
                    print(f"[SKIP] {run['file']}: {run['skipped']}")
                else:
                    print(f"[RUN ] {run['file']}: rc={run['rc']} {run['stdout'][:120]}")
        print(f"\n合计 {len(results)} 个包装，失败 {len(failed)} 个")
    return 0 if not failed else 1


if __name__ == "__main__":
    sys.exit(main())
