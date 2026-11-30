#!/usr/bin/env python3.12
"""ddj_redact_logs.py — 扫描并脱敏 agent 会话日志里的真实 API 凭据。

背景（2026-11-30 审计）：历史上对 `api_keys.json` 做过整文件 `cat`，导致真实密钥被写进
`~/.claude/**/*.jsonl` 与 `~/.codex/sessions/**/*.jsonl`（共 11 个文件命中）。这些日志**不在**发布包里，
但它们会随 home 目录备份/分享外泄，属于必须处理的风险面。

安全设计：
- **默认 dry-run**：只扫描与统计，不改文件；
- `--apply`：把每处命中替换成 `[REDACTED:<credential>]`（保持 JSONL 行结构可解析），
  原文件先复制到 `~/.ddj_redact_backup/<时间戳>/`（权限 0600）再写；
- 不打印任何完整密钥，只打印掩码（前 4 + 后 2）；
- 只处理 `.claude` / `.codex` 下的 `*.jsonl`，不碰其它文件。

用法：
    python3.12 tools/ddj_redact_logs.py                # dry-run
    python3.12 tools/ddj_redact_logs.py --apply        # 真脱敏（带备份）
    python3.12 tools/ddj_redact_logs.py --apply --no-backup   # 不备份（不推荐）

⚠️ 脱敏只能止损；密钥已进过日志就视为**已暴露**，请到各服务商后台轮换（见报告 A-1）。
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time
from pathlib import Path

HOME = Path.home()
KEY_STORE = HOME / "ddj" / "api_keys.json"
ROOTS = [HOME / ".claude", HOME / ".codex"]
SUFFIX = ".jsonl"
MIN_KEY_LEN = 16


def mask(value: str) -> str:
    if len(value) <= 8:
        return "****"
    return f"{value[:4]}…{value[-2:]}"


def load_credentials():
    try:
        store = json.loads(KEY_STORE.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        print(f"[redact] 无法读取 {KEY_STORE}: {exc}", file=sys.stderr)
        return []
    creds = []
    for name, entry in store.items():
        if not isinstance(entry, dict):
            continue
        value = str(entry.get("key") or "")
        if len(value) >= MIN_KEY_LEN:
            creds.append((name, value))
    # 长的优先替换，避免短值是长值子串时互相干扰
    creds.sort(key=lambda item: len(item[1]), reverse=True)
    return creds


def iter_logs():
    for root in ROOTS:
        if not root.is_dir():
            continue
        for dirpath, _dirnames, filenames in os.walk(root):
            for name in filenames:
                if name.endswith(SUFFIX):
                    yield Path(dirpath) / name


def scan(path: Path, creds):
    try:
        text = path.read_text(encoding="utf-8", errors="ignore")
    except OSError:
        return None
    found = [(name, value) for name, value in creds if value in text]
    if not found:
        return None
    return {"path": path, "text": text, "found": found}


def main() -> int:
    ap = argparse.ArgumentParser(description="扫描/脱敏 agent 会话日志中的真实凭据")
    ap.add_argument("--apply", action="store_true", help="执行脱敏（默认只扫描）")
    ap.add_argument("--no-backup", action="store_true", help="不保留原文件备份（不推荐）")
    ap.add_argument("--limit", type=int, default=0, help="最多处理 N 个文件（调试用）")
    args = ap.parse_args()

    creds = load_credentials()
    if not creds:
        print("[redact] 没有可用的凭据条目（api_keys.json 缺失或为空）", file=sys.stderr)
        return 1
    print(f"[redact] 载入 {len(creds)} 个凭据条目：{', '.join(mask(v) for _, v in creds[:8])}"
          f"{' …' if len(creds) > 8 else ''}")

    hits = []
    scanned = 0
    for path in iter_logs():
        scanned += 1
        record = scan(path, creds)
        if record:
            hits.append(record)
            if args.limit and len(hits) >= args.limit:
                break
    print(f"[redact] 扫描 {scanned} 个 .jsonl，命中 {len(hits)} 个文件")
    for record in hits:
        names = ", ".join(f"{name}({mask(value)})" for name, value in record["found"])
        print(f"  - {record['path']}  ← {names}")

    if not args.apply:
        print("\n[redact] dry-run：未修改任何文件。确认后加 --apply 执行（会先备份）。")
        return 0

    backup_dir = HOME / ".ddj_redact_backup" / time.strftime("%Y%m%d-%H%M%S")
    if not args.no_backup:
        backup_dir.mkdir(parents=True, exist_ok=True)
        os.chmod(backup_dir, 0o700)

    changed = 0
    for record in hits:
        path = record["path"]
        text = record["text"]
        for name, value in record["found"]:
            text = text.replace(value, f"[REDACTED:{name}]")
        if not args.no_backup:
            rel = str(path).replace(str(HOME), "HOME")
            dest = backup_dir / rel.replace(os.sep, "__")
            dest.write_text(record["text"], encoding="utf-8")
            os.chmod(dest, 0o600)
        path.write_text(text, encoding="utf-8")
        changed += 1
    print(f"[redact] 已脱敏 {changed} 个文件" + ("" if args.no_backup else f"；备份在 {backup_dir}"))
    print("[redact] 提醒：脱敏只是止损，凭据应视为已暴露 → 去各服务商后台轮换。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
