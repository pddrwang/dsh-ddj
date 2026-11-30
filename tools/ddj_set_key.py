#!/usr/bin/env python3.12
"""ddj_set_key.py — 安全地把 API key 写入 ~/ddj/api_keys.json 并做活体验证。

设计要点
- 单一事实源：key 只写 api_keys.json；~/.zshrc、脚本、配置里都不落明文。
- 不回显：任何输出都只给 masked 形式（前 4 + 后 2 位），日志/终端里看不到完整 key。
- 原子写 + 0600：先写临时文件再 rename，权限恒定 600。
- 可验证：--test 会真发一次最小请求，明确区分「key 有效」「key 无效」「网络不可达」。

用法
  # 写入（key 从 stdin 读，避免进 shell history）
  printf '%s' 'YOUR_KEY' | python3.12 ~/ddj/tools/ddj_set_key.py \
      --name semantic_scholar --env-var S2_API_KEY --test

  # 也可以直接给（会进 shell history，不推荐）
  python3.12 ~/ddj/tools/ddj_set_key.py --name x --env-var X_API_KEY --key 'v'

  # 只验证已有 key
  python3.12 ~/ddj/tools/ddj_set_key.py --env-var S2_API_KEY --test-only

  # 列出已登记的 key（只显示 masked）
  python3.12 ~/ddj/tools/ddj_set_key.py --list
"""
from __future__ import annotations

import argparse
import getpass
import json
import os
import sys
import tempfile
import urllib.error
import urllib.request

STORE = os.path.expanduser("~/ddj/api_keys.json")

# env_var -> (service, url, 验证函数名)
KNOWN = {
    "S2_API_KEY": (
        "Semantic Scholar Academic Graph API",
        "https://www.semanticscholar.org/product/api",
        "semantic_scholar",
    ),
    "ELSEVIER_API_KEY": ("Elsevier Scopus API", "https://dev.elsevier.com", ""),
    "WOS_API_KEY": ("Clarivate Web of Science Starter", "https://developer.clarivate.com", ""),
}


def mask(value: str) -> str:
    if not value:
        return "<empty>"
    if len(value) <= 8:
        return "*" * len(value)
    return f"{value[:4]}…{value[-2:]}（len={len(value)}）"


def load_store() -> dict:
    with open(STORE, encoding="utf-8") as fh:
        return json.load(fh)


def save_store(store: dict) -> None:
    """原子写 + 保持 0600。"""
    mode = 0o600
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(STORE), prefix=".api_keys.", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(store, fh, ensure_ascii=False, indent=1)
            fh.write("\n")
        os.chmod(tmp, mode)
        os.replace(tmp, STORE)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def validate(value: str) -> str:
    if not value:
        raise SystemExit("key 为空")
    if any(ch.isspace() for ch in value):
        raise SystemExit("key 含空白字符（检查是否复制了换行/空格）")
    if not (8 <= len(value) <= 300):
        raise SystemExit(f"key 长度异常：{len(value)}")
    return value


def read_key(args) -> str:
    if args.key is not None:
        return args.key.strip()
    if not sys.stdin.isatty():
        data = sys.stdin.read().strip()
        if data:
            return data
    return getpass.getpass("API key（输入不回显）: ").strip()


def test_semantic_scholar(key: str) -> tuple[bool | None, str]:
    """返回 (ok|None, 说明)。None 表示未能判定（网络问题）。"""
    url = "https://api.semanticscholar.org/graph/v1/paper/DOI:10.1038/nature12373?fields=title,year"
    req = urllib.request.Request(url, headers={"x-api-key": key, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read(400).decode("utf-8", "replace")
            return True, f"HTTP {resp.status}，应答片段：{body[:160]}"
    except urllib.error.HTTPError as exc:
        detail = exc.read(200).decode("utf-8", "replace") if hasattr(exc, "read") else ""
        if exc.code in (401, 403):
            return False, f"HTTP {exc.code} —— key 无效或未被接受：{detail[:160]}"
        if exc.code == 429:
            return None, "HTTP 429 限速：key 可能有效但配额/共享出口受限，稍后重试"
        return None, f"HTTP {exc.code} —— 无法判定：{detail[:160]}"
    except Exception as exc:  # noqa: BLE001
        return None, f"网络层失败：{type(exc).__name__}: {exc}"


def do_test(env_var: str, key: str) -> int:
    service, url, tester = KNOWN.get(env_var, ("", "", ""))
    if not tester:
        print(f"[test] {env_var}: 没有内置验证器（service={service or '未登记'}），只写入不验证")
        return 0
    ok, detail = test_semantic_scholar(key)
    tag = {True: "VALID", False: "INVALID", None: "UNKNOWN"}[ok]
    print(f"[test] {env_var}: {tag} — {detail}")
    return 0 if ok else 2


def main() -> int:
    ap = argparse.ArgumentParser(description="写入/验证 ~/ddj/api_keys.json 中的 API key")
    ap.add_argument("--name", help="store 里的条目名，例如 semantic_scholar")
    ap.add_argument("--env-var", help="要导出的环境变量名，例如 S2_API_KEY")
    ap.add_argument("--key", help="key 值（不推荐，会进 shell history；建议用 stdin 或交互输入）")
    ap.add_argument("--service", help="服务名（写入元数据）")
    ap.add_argument("--url", help="申请/文档 URL（写入元数据）")
    ap.add_argument("--rate-limit", help="配额说明（写入元数据）")
    ap.add_argument("--test", action="store_true", help="写入后做一次活体验证")
    ap.add_argument("--test-only", action="store_true", help="只验证已存在的 key")
    ap.add_argument("--list", action="store_true", help="列出已登记条目（masked）")
    args = ap.parse_args()

    if args.list:
        store = load_store()
        print(f"{'条目':<20}{'env_var':<22}{'key'}")
        for name, entry in store.items():
            if isinstance(entry, dict) and entry.get("key"):
                print(f"{name:<20}{entry.get('env_var', '-'):<22}{mask(str(entry['key']))}")
        return 0

    if not args.env_var:
        ap.error("需要 --env-var（或用 --list）")

    if args.test_only:
        store = load_store()
        key = ""
        for entry in store.values():
            if isinstance(entry, dict) and entry.get("env_var") == args.env_var:
                key = str(entry.get("key") or "")
                break
        if not key:
            print(f"[test] {args.env_var}: 未在 {STORE} 中找到", file=sys.stderr)
            return 2
        return do_test(args.env_var, key)

    if not args.name:
        ap.error("写入时需要 --name（store 条目名）")

    key = validate(read_key(args))
    store = load_store()
    prev = store.get(args.name) if isinstance(store.get(args.name), dict) else {}
    service, url, rate_limit = (
        args.service or prev.get("service") or KNOWN.get(args.env_var, ("", "", ""))[0],
        args.url or prev.get("url") or KNOWN.get(args.env_var, ("", "", ""))[1],
        args.rate_limit or prev.get("rate_limit") or "",
    )
    entry = {"key": key, "env_var": args.env_var}
    if service:
        entry["service"] = service
    if url:
        entry["url"] = url
    if rate_limit:
        entry["rate_limit"] = rate_limit
    store[args.name] = entry
    save_store(store)
    print(f"[write] {args.name}: {mask(key)} → {STORE}（0600，env_var={args.env_var}）")

    if args.test:
        rc = do_test(args.env_var, key)
        if rc != 0:
            print("[hint] key 已写入但验证未通过；如需回滚见 --help 顶部说明（删除条目即可）", file=sys.stderr)
        return rc
    return 0


if __name__ == "__main__":
    sys.exit(main())
