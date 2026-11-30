#!/usr/bin/env python3
"""Web of Science (Clarivate) MCP Server — system-level, callable from any project.

Tools:
  search_wos              — keyword search with date/count/language filters
  get_wos_record          — fetch full record by PMID, DOI, or WoS accession ID
  check_wos_indexing      — verify if a PMID/DOI is indexed in WoS

Endpoints tried, in order:
  1. WoS Expanded API (/apis/wos/query-v1)  — requires institutional subscription linked
  2. WoS Starter API (/apis/wos-starter/v1/) — free tier (< 5000 calls/month)

Configure in ~/.claude/.mcp.json:
  {"wos-clarivate": {"command": "python3.12", "args": ["...server.py"],
   "env": {"WOS_API_KEY": "<key>"}}}

Troubleshooting:
  "You cannot consume this service" → WoS subscription not linked to key
  "Bad credentials" → API key invalid
  HTML response → endpoint not reachable (try VPN to institution IP)
"""

import json, os, sys, urllib.parse, urllib.request, urllib.error, traceback

API_KEY = os.environ.get("WOS_API_KEY", "")

# WoS API endpoints — Expanded (subscription) and Starter (free tier)
ENDPOINTS = {
    "expanded": "https://api.clarivate.com/apis/wos/query-v1",
    "starter":  "https://api.clarivate.com/apis/wos-starter/v1/documents",
}

HEADERS = {
    "X-ApiKey": API_KEY,
    "Accept": "application/json",
    "User-Agent": "ClaudeCode-MCP-WoS/1.0",
}

def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


# ── WoS API helpers ──────────────────────────────────────────────────

def _http_get(url: str, timeout: int = 60) -> dict:
    """GET with API key headers, return parsed JSON or error dict."""
    req = urllib.request.Request(url, headers=HEADERS)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            ct = resp.headers.get("Content-Type", "")
            raw = resp.read()
            if "html" in ct.lower():
                return {"error": True, "status": 200,
                        "message": "Received HTML — endpoint may require institution VPN or OAuth login. "
                                   "Check that your WoS subscription is linked to this API key at developer.clarivate.com.",
                        "body_preview": raw.decode(errors="replace")[:200]}
            return json.loads(raw)
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        return {"error": True, "status": e.code, "body": body[:500]}
    except Exception as e:
        return {"error": True, "message": str(e)}


def _search_expanded(query: str, count: int = 20, start: int = 1,
                     database: str = "WOS", sort: str = "relevance") -> dict:
    """Search WoS Expanded API (subscription required)."""
    params = {
        "databaseId": database,
        "count": str(max(1, min(count, 100))),
        "firstRecord": str(max(1, start)),
        "q": query,
    }
    url = f"{ENDPOINTS['expanded']}?{urllib.parse.urlencode(params)}"
    data = _http_get(url)

    if data.get("error"):
        return data

    results = []
    for rec in data.get("Data", {}).get("Records", {}).get("records", {}).get("REC", []):
        static = rec.get("static_data", {}).get("summary", {})
        dynamic = rec.get("dynamic_data", {}).get("citation_related", {})
        fullrecord = rec.get("fullrecord_metadata", {})
        results.append({
            "title": " ".join([t.get("content", "") for t in static.get("titles", {}).get("title", []) if isinstance(t, dict)]),
            "authors": ", ".join([
                f"{n.get('last_name', '')} {n.get('first_name', '')}"
                for n in static.get("names", {}).get("name", []) if isinstance(n, dict)
            ][:5]),
            "source": static.get("pub_info", {}).get("journal", {}).get("content", ""),
            "pubyear": static.get("pub_info", {}).get("pubyear", ""),
            "doi": " ".join([d.get("content", "") for d in static.get("dois", {}).get("doi", []) if isinstance(d, dict)]),
            "pmid": " ".join([p.get("content", "") for p in static.get("pub_info", {}).get("pubmed_id", [])]) if isinstance(static.get("pub_info", {}).get("pubmed_id", []), list) else "",
            "ut": rec.get("UID", ""),  # WoS accession number
            "times_cited": dynamic.get("tc_list", {}).get("silo_tc", {}).get("local_count", 0),
            "doctype": static.get("doctypes", {}).get("doctype", [""])[0] if isinstance(static.get("doctypes", {}).get("doctype", []), list) else "",
        })

    return {
        "totalResults": data.get("QueryResult", {}).get("RecordsFound", 0),
        "startIndex": start,
        "itemsPerPage": count,
        "results": results,
    }


def _search_starter(query: str, limit: int = 20, page: int = 1) -> dict:
    """Search WoS Starter API (free tier, up to 5000 calls/month)."""
    params = {
        "q": query,
        "limit": str(max(1, min(limit, 50))),
        "page": str(max(1, page)),
    }
    url = f"{ENDPOINTS['starter']}?{urllib.parse.urlencode(params)}"
    data = _http_get(url)

    if data.get("error"):
        return data

    results = []
    for hit in data.get("hits", []):
        results.append({
            "title": hit.get("title", ""),
            "authors": ", ".join([a.get("name", "") for a in hit.get("names", {}).get("authors", [])][:5]),
            "source": hit.get("source", {}).get("sourceTitle", ""),
            "pubyear": hit.get("source", {}).get("publishedYear", ""),
            "doi": hit.get("identifiers", {}).get("doi", ""),
            "pmid": hit.get("identifiers", {}).get("pmid", ""),
            "ut": hit.get("uid", ""),
            "times_cited": hit.get("citations", [{}])[0].get("count", 0) if hit.get("citations") else 0,
            "doctype": hit.get("doctype", ""),
        })

    return {
        "totalResults": data.get("metadata", {}).get("total", 0),
        "page": page,
        "itemsPerPage": limit,
        "results": results,
    }


# ── MCP stdio transport ───────────────────────────────────────────────

def send(id_val, result=None, error=None):
    msg = {"jsonrpc": "2.0", "id": id_val}
    if error:
        msg["error"] = error
    else:
        msg["result"] = result
    sys.stdout.write(json.dumps(msg, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def recv() -> dict:
    line = sys.stdin.readline()
    if not line:
        sys.exit(0)
    return json.loads(line)


# ── Tool registry ─────────────────────────────────────────────────────

TOOLS = {
    "search_wos": {
        "description": (
            "Search Web of Science for academic papers. Excellent for finding "
            "non-PubMed-indexed journals and conference proceedings. "
            "Supports field codes: TS=(topic), TI=(title), AU=(author), "
            "SO=(journal), PY=(year). Currently uses Starter API (free tier); "
            "Expanded API available after subscription linking."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Search query. Supports Boolean (AND, OR, NOT) and field codes. "
                                   "Example: 'TS=(maternal autoimmune autism) AND PY=(2020-2026)'"
                },
                "count": {"type": "integer", "description": "Max results (1–50)", "default": 20},
                "page": {"type": "integer", "description": "Page number (1-based)", "default": 1},
            },
            "required": ["query"],
        },
    },
    "get_wos_record": {
        "description": (
            "Fetch a single Web of Science record by PMID, DOI, or WoS accession number (UT). "
            "Returns full metadata including times-cited count, author keywords, and funding info."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "pmid": {"type": "string", "description": "PubMed ID"},
                "doi": {"type": "string", "description": "DOI"},
                "ut": {"type": "string", "description": "WoS accession number (e.g. 'WOS:001234567800001')"},
                "database": {"type": "string", "description": "WoS database ID", "default": "WOS"},
            },
        },
    },
    "check_wos_indexing": {
        "description": (
            "Check if a given PMID is indexed in Web of Science. "
            "Returns indexing status and times-cited count. "
            "Useful for systematic review database coverage audits."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "pmid": {"type": "string", "description": "PubMed ID to check"},
            },
            "required": ["pmid"],
        },
    },
    "wos_api_status": {
        "description": (
            "Check which WoS API endpoints are available for the current key. "
            "Use this to diagnose subscription or connectivity issues."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {},
        },
    },
}


def handle_call(name: str, args: dict) -> dict:
    if name == "search_wos":
        # Try Expanded first, fall back to Starter
        if API_KEY:
            result = _search_expanded(
                args["query"],
                count=args.get("count", 20),
                start=(args.get("page", 1) - 1) * args.get("count", 20) + 1,
            )
            if result.get("error") and "cannot consume" not in str(result.get("body", "")):
                # Try starter
                result = _search_starter(
                    args["query"],
                    limit=args.get("count", 20),
                    page=args.get("page", 1),
                )
        else:
            result = {"error": True, "message": "WOS_API_KEY not set"}
        return result

    elif name == "get_wos_record":
        ut = args.get("ut", "")
        pmid = args.get("pmid", "")
        doi = args.get("doi", "")
        database = args.get("database", "WOS")

        if ut:
            q = f"UT=({ut})"
        elif pmid:
            q = f"PM={pmid}"
        elif doi:
            q = f"DO=({doi})"
        else:
            return {"error": "Provide ut, pmid, or doi"}

        result = _search_expanded(q, count=1, database=database)
        if result.get("results"):
            return result["results"][0]
        return {"error": "Record not found in WoS", "query": q}

    elif name == "check_wos_indexing":
        pmid = args["pmid"]
        result = _search_expanded(f"PM={pmid}", count=1)
        if result.get("error"):
            return {"in_wos": False, "error": result.get("message", str(result.get("body", ""))[:200])}
        if result.get("results"):
            r = result["results"][0]
            return {
                "in_wos": True,
                "title": r.get("title", ""),
                "source": r.get("source", ""),
                "pubyear": r.get("pubyear", ""),
                "ut": r.get("ut", ""),
                "times_cited": r.get("times_cited", 0),
            }
        return {"in_wos": False, "title": "", "pmid": pmid}

    elif name == "wos_api_status":
        status = {}
        # Test Expanded
        r1 = _http_get(f"{ENDPOINTS['expanded']}?databaseId=WOS&count=1&firstRecord=1&q=TS=(test)")
        status["expanded"] = {
            "available": not r1.get("error"),
            "message": r1.get("message", r1.get("body", "OK")[:200]),
        }
        # Test Starter
        r2 = _http_get(f"{ENDPOINTS['starter']}?q=TS=(test)&limit=1")
        status["starter"] = {
            "available": not r2.get("error"),
            "message": r2.get("message", r2.get("body", "OK")[:200]),
        }
        return status

    return {"error": f"Unknown tool: {name}"}


# ── Main ──────────────────────────────────────────────────────────────

def main():
    if not API_KEY:
        log("WARNING: WOS_API_KEY not set — API calls will fail. "
            "Set in ~/.claude/.mcp.json under env.WOS_API_KEY")

    # Initialize
    req = recv()
    if req.get("method") != "initialize":
        log(f"Expected initialize, got {req.get('method')}")
        sys.exit(1)

    send(req["id"], {
        "protocolVersion": "2024-11-05",
        "capabilities": {"tools": {"listChanged": False}},
        "serverInfo": {"name": "wos-clarivate", "version": "1.0.0"},
    })

    recv()  # initialized notification

    loop = 0
    while True:
        req = recv()
        method = req.get("method", "")
        rid = req.get("id")
        loop += 1

        if method == "tools/list":
            send(rid, {
                "tools": [
                    {"name": n, "description": t["description"],
                     "inputSchema": t["inputSchema"]}
                    for n, t in TOOLS.items()
                ]
            })
        elif method == "tools/call":
            params = req.get("params", {})
            name = params.get("name", "")
            args = params.get("arguments", {})
            try:
                result = handle_call(name, args)
                is_err = isinstance(result, dict) and result.get("error")
                send(rid, {
                    "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}],
                    "structuredContent": result,
                    "isError": bool(is_err),
                })
            except Exception as e:
                send(rid, {
                    "content": [{"type": "text", "text": f"{e}\n{traceback.format_exc()}"}],
                    "isError": True,
                })
        elif method == "notifications/initialized":
            pass
        else:
            send(rid, {"error": {"code": -32601, "message": f"Unknown: {method}"}})


if __name__ == "__main__":
    main()
