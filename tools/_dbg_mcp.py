import subprocess, json, time, sys
def handshake(cmd, args, timeout=40):
    try:
        p = subprocess.Popen([cmd] + (args or []), stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    except FileNotFoundError:
        return False, "command not found"
    reqs = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize",
         "params": {"protocolVersion": "2024-11-05", "capabilities": {},
                    "clientInfo": {"name": "ddj-mcp-check", "version": "1.0"}}},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
    ]
    payload = "\n".join(json.dumps(r) for r in reqs) + "\n"
    try:
        out, err = p.communicate(input=payload, timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            p.kill(); out, err = p.communicate()
        except Exception:
            out, err = "", ""
        return False, f"timeout after {timeout}s"
    except Exception as e:
        try: p.kill()
        except Exception: pass
        return False, f"io error: {e}"
    print("DBG outlen", len(out or ""), "errlen", len(err or ""))
    return True, "ok"
print(handshake("bash", ["-c", "source ~/ddj/load_keys.sh && exec /opt/homebrew/bin/python3.12 -m ai4scholar_mcp.server"]))
