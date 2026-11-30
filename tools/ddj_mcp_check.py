#!/usr/bin/env python3.12
"""
ddj_mcp_check.py — 叮咚鸡 MCP 服务器健康检查（单一事实源：~/ddj/.mcp.json）

对 ~/ddj/.mcp.json（MCP 标准配置，由 dsh-ddj-biomed 的 src/mcp-servers.json 生成）
中的每个服务器做 MCP initialize + tools/list 握手，输出状态表。
兼容旧的 ~/.codex/config.toml（当 .mcp.json 不存在时回退）。

用法:
  python3.12 ~/ddj/tools/ddj_mcp_check.py            # 全量（含 CNKI，较慢）
  python3.12 ~/ddj/tools/ddj_mcp_check.py --fast     # 跳过 CNKI 慢项
  python3.12 ~/ddj/tools/ddj_mcp_check.py --json     # 机器可读输出（/api/mcp/check 用）
"""
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

MCP_JSON = os.path.expanduser("~/ddj/.mcp.json")
FALLBACK_TOML = os.path.expanduser("~/.codex/config.toml")
KEYS = os.path.expanduser("~/ddj/api_keys.json")
# CNKI 启动较慢（Playwright 冷启动），fast 模式跳过
SLOW = {"cnki"}


def parse_mcp_json(path):
    """读取 MCP 标准配置 ~/ddj/.mcp.json（command/args/env）。"""
    try:
        data = json.load(open(path, encoding="utf-8"))
    except Exception:
        return None
    servers = data.get("mcpServers") if isinstance(data, dict) else None
    if not isinstance(servers, dict):
        return None
    out = {}
    for name, cfg in servers.items():
        if not isinstance(cfg, dict):
            continue
        out[name] = {
            "command": str(cfg.get("command") or ""),
            "args": cfg.get("args") if isinstance(cfg.get("args"), list) else [],
            "env": cfg.get("env") if isinstance(cfg.get("env"), dict) else {},
            "url": str(cfg.get("url") or ""),
            "transport": str(cfg.get("type") or cfg.get("transport") or ""),
        }
    return out


def parse_mcp_servers(toml_path):
    """极简解析 config.toml 的 [mcp_servers.xxx] 块（command + args）。"""
    servers = {}
    if not os.path.exists(toml_path):
        return servers
    cur = None
    for line in open(toml_path, encoding="utf-8"):
        m = re.match(r"\s*\[mcp_servers\.([\w-]+)\]", line)
        if m:
            cur = m.group(1)
            servers[cur] = {}
            continue
        if cur is None:
            continue
        m = re.match(r'\s*(command|args)\s*=\s*(.+)', line)
        if m:
            key, val = m.group(1), m.group(2).strip()
            if key == "args":
                try:
                    val = json.loads(val)
                except Exception:
                    val = []
            elif isinstance(val, str):
                val = val.strip('"')
            servers[cur][key] = val
    return servers


def keys_loaded():
    try:
        d = json.load(open(KEYS, encoding="utf-8"))
        return sum(1 for v in d.values() if isinstance(v, dict) and v.get("key"))
    except Exception:
        return 0


def mcp_handshake(cmd, args, env=None, timeout=40):
    """启动 stdio MCP 服务器，做 initialize + tools/list 握手（线程读取 + 超时保护）。"""
    try:
        child_env = dict(os.environ)
        child_env.update(env or {})
        p = subprocess.Popen([cmd] + (args or []), stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                             text=True, bufsize=1, env=child_env)
    except FileNotFoundError:
        return False, "command not found"
    reqs = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize",
         "params": {"protocolVersion": "2024-11-05", "capabilities": {},
                    "clientInfo": {"name": "ddj-mcp-check", "version": "1.0"}}},
        {"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
    ]
    q = queue.Queue()
    t = threading.Thread(target=_pipe_reader, args=(p.stdout, q), daemon=True)
    t.start()
    try:
        p.stdin.write("\n".join(json.dumps(r) for r in reqs) + "\n")
        p.stdin.flush()
    except Exception as e:
        try:
            p.kill()
        except Exception:
            pass
        return False, f"stdin error: {e}"
    lines = []
    tools = []
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            line = q.get(timeout=0.5)
            lines.append(line)
        except queue.Empty:
            if p.poll() is not None:
                break
            continue
        try:
            m = json.loads(line)
            if m.get("id") == 2 and m.get("result", {}).get("tools"):
                tools = [t.get("name") for t in m["result"]["tools"]]
                break
        except Exception:
            continue
        if len(lines) > 50:
            break
    try:
        p.kill()
    except Exception:
        pass
    if tools:
        return True, f"tools={len(tools)}"
    if not lines:
        return False, f"no response within {timeout}s"
    return False, "no tools listed / handshake failed"


def _sse_json(body):
    """从 SSE（data: {...}）或纯 JSON 响应体里取出第一个含 result/error 的对象。"""
    out = None
    for raw in body.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("data:"):
            line = line[5:].strip()
        if not line.startswith("{"):
            continue
        try:
            msg = json.loads(line)
        except Exception:
            continue
        if isinstance(msg, dict) and ("result" in msg or "error" in msg):
            out = msg
            if "result" in msg:
                break
    return out


def http_handshake(url, timeout=25):
    """对 streamable-http / SSE 型 MCP 做真实 initialize + tools/list 握手。

    旧实现对 url 型服务器只打印 REMOTE 就跳过，等于永不校验（open-targets 长期假绿）。
    """
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": "2024-11-05",
    }

    def post(payload, extra=None, want_result=True):
        body = json.dumps(payload).encode("utf-8")
        hdrs = dict(headers)
        if extra:
            hdrs.update(extra)
        req = urllib.request.Request(url, data=body, headers=hdrs, method="POST")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            text = resp.read().decode("utf-8", "replace")
            sid = resp.headers.get("mcp-session-id") or resp.headers.get("Mcp-Session-Id")
            return text, sid

    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2024-11-05", "capabilities": {},
                       "clientInfo": {"name": "ddj-mcp-check", "version": "1.0"}}}
    try:
        text, sid = post(init)
    except urllib.error.HTTPError as e:
        return False, f"HTTP {e.code} on initialize"
    except Exception as e:
        return False, f"initialize failed: {type(e).__name__}: {e}"
    msg = _sse_json(text)
    if not msg or "result" not in msg:
        return False, "initialize returned no result"
    server = (msg["result"].get("serverInfo") or {}).get("name", "?")
    extra = {"mcp-session-id": sid} if sid else {}
    try:
        post({"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}}, extra)
        text2, _ = post({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}, extra)
    except urllib.error.HTTPError as e:
        return False, f"HTTP {e.code} on tools/list"
    except Exception as e:
        return False, f"tools/list failed: {type(e).__name__}: {e}"
    msg2 = _sse_json(text2)
    tools = ((msg2 or {}).get("result") or {}).get("tools") or []
    if tools:
        return True, f"REMOTE tools={len(tools)} server={server}"
    return False, f"REMOTE no tools listed (server={server})"


def _pipe_reader(stream, q):
    """后台线程：逐行读取子进程 stdout 放入队列。"""
    try:
        for line in stream:
            q.put(line)
    except Exception:
        pass


def main():
    fast = "--fast" in sys.argv
    json_out = "--json" in sys.argv
    servers = parse_mcp_json(MCP_JSON)
    config_path = MCP_JSON
    if servers is None:
        servers = parse_mcp_servers(FALLBACK_TOML)
        config_path = FALLBACK_TOML + " (fallback)"
    if not servers:
        print(f"叮咚鸡 MCP 健康检查 | 未找到配置：{MCP_JSON}")
        return 1
    if not json_out:
        print(f"叮咚鸡 MCP 健康检查 | config={config_path} | keys={keys_loaded()}")
        print("-" * 78)
        print(f"{'server':<22}{'status':<8}{'detail'}")
        print("-" * 78)
    all_ok = True
    results = []
    for name in servers:
        cfg = servers[name]
        cmd, args = cfg.get("command", ""), cfg.get("args", [])
        if not cmd and cfg.get("url"):
            ok, detail = http_handshake(cfg["url"])
            if not ok:  # 远程 MCP 偶发抖动，重试一次再判失败
                time.sleep(2)
                ok, detail = http_handshake(cfg["url"])
            kind = "http"
            target = cfg["url"]
        elif fast and name in SLOW:
            ok, detail, kind, target = None, "--fast mode", "skipped", ""
        else:
            ok, detail = mcp_handshake(cmd, args, cfg.get("env"))
            if not ok:  # cnki(Playwright)/npx 冷启动偶发超时，重试一次
                time.sleep(2)
                ok, detail = mcp_handshake(cmd, args, cfg.get("env"))
            kind, target = "stdio", cmd
        if ok is not None:
            all_ok = all_ok and ok
        results.append({"server": name, "ok": ok, "detail": detail,
                        "transport": kind, "target": target})
        if not json_out:
            status = "SKIPPED" if ok is None else ("OK" if ok else "FAIL")
            suffix = f" ({target})" if kind == "http" else ""
            print(f"{name:<22}{status:<8}{detail}{suffix}")
    payload = None
    if True:  # 缓存始终写（面板读它），JSON 输出按旗标
        payload = {
            "config": config_path,
            "keys_loaded": keys_loaded(),
            "all_ok": all_ok,
            "checked_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
            "results": results,
        }
        # 面板/自检读这份缓存，避免每次渲染都重新 spawn 8 台 MCP（慢且扰人）
        try:
            cache_dir = os.path.expanduser("~/.cache/ddj")
            os.makedirs(cache_dir, exist_ok=True)
            cache_path = os.path.join(cache_dir, "mcp-check.json")
            with open(cache_path + ".tmp", "w", encoding="utf-8") as fh:
                json.dump(payload, fh, ensure_ascii=False)
            os.replace(cache_path + ".tmp", cache_path)
        except Exception:
            pass
    if json_out:
        print(json.dumps(payload, ensure_ascii=False))
        return 0 if all_ok else 1
    print("-" * 78)
    print("RESULT:", "ALL OK" if all_ok else "ISSUES FOUND")
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
