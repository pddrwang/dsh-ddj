#!/usr/bin/env python3
"""Elsevier Scopus/Embase MCP Server (v2) — stdio-based, no framework dependency.

Tools:
  search_scopus          — keyword search with date/type/count filters
  get_scopus_abstract    — fetch full abstract + metadata by EID, PMID, or DOI
  compare_pubmed_scopus  — check if a PMID is indexed in Scopus

Configure in .mcp.json:
  {"elsevier-scopus": {"command": "python3.12", "args": [".../server.py"],
   "env": {"ELSEVIER_API_KEY": "<key>"}}}
"""

import json, os, sys, urllib.parse, urllib.request, urllib.error, traceback

API_KEY = os.environ.get("ELSEVIER_API_KEY", "")
BASE = "https://api.elsevier.com/content"
HEADERS = {"X-ELS-APIKey": API_KEY, "Accept": "application/json",
           "User-Agent": "ClaudeCode-MCP-Elsevier/2.0"}

def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


# ── Scopus API helpers ──────────────────────────────────────────────

def _api(path: str, params: dict | None = None, timeout: int = 45) -> dict:
    """GET from Elsevier API, return parsed JSON."""
    if params is None:
        params = {}
    qs = urllib.parse.urlencode(params)
    url = f"{BASE}/{path}?{qs}"
    req = urllib.request.Request(url, headers=HEADERS)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        body = e.read().decode(errors="replace")
        return {"error": True, "status": e.code, "body": body[:500]}
    except Exception as e:
        return {"error": True, "message": str(e)}


def _format_entry(entry: dict) -> dict:
    return {
        "title": entry.get("dc:title", ""),
        "creator": entry.get("dc:creator", ""),
        "publicationName": entry.get("prism:publicationName", ""),
        "issn": entry.get("prism:issn", ""),
        "eissn": entry.get("prism:eIssn", ""),
        "volume": entry.get("prism:volume", ""),
        "issue": entry.get("prism:issueIdentifier", ""),
        "pageRange": entry.get("prism:pageRange", ""),
        "coverDate": entry.get("prism:coverDate", ""),
        "doi": entry.get("prism:doi", ""),
        "citedby_count": entry.get("citedby-count", "0"),
        "eid": entry.get("eid", ""),
        "scopus_id": entry.get("dc:identifier", "").replace("SCOPUS_ID:", ""),
        "pubmed_id": entry.get("pubmed-id", ""),
        "subtype": entry.get("subtypeDescription", ""),
        "openaccess": entry.get("openaccess", "0"),
        "link": next((l["@href"] for l in entry.get("link", []) if l.get("@ref") == "scopus"), ""),
    }


# ── MCP stdio transport ─────────────────────────────────────────────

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


# ── Tool registry ───────────────────────────────────────────────────

TOOLS = {
    "search_scopus": {
        "description": (
            "Search Scopus (covers Embase-indexed content) for academic papers. "
            "Use this to supplement PubMed searches in systematic reviews — "
            "Scopus indexes many non-PubMed journals, especially European titles. "
            "Query supports Boolean operators (AND, OR, AND NOT) and field codes "
            "like TITLE-ABS-KEY(), AFFIL(), SRCITLE(), ISSN(), DOI()."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Search query. Examples: 'TITLE-ABS-KEY(maternal autoimmune autism)', 'AFFIL(country)China AND TITLE-ABS-KEY(autism)'"
                },
                "count": {"type": "integer", "description": "Max results (1–200, default 20)", "default": 20},
                "start": {"type": "integer", "description": "Start index for pagination", "default": 0},
                "date_range": {"type": "string", "description": "Date filter: '2020-2026' or single year '2024'", "default": ""},
                "sort": {"type": "string", "description": "relevance, date, or citedby-count", "enum": ["relevance", "date", "citedby-count"], "default": "relevance"},
            },
            "required": ["query"],
        },
    },
    "get_scopus_abstract": {
        "description": (
            "Fetch full abstract and detailed metadata for a single paper via Scopus. "
            "Provide one identifier: eid (Scopus EID like '2-s2.0-85123456789'), "
            "pmid (PubMed ID), or doi."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "eid": {"type": "string", "description": "Scopus EID (e.g. '2-s2.0-85123456789')"},
                "pmid": {"type": "string", "description": "PubMed ID (e.g. '38025447')"},
                "doi": {"type": "string", "description": "DOI (e.g. '10.1016/j.jaac.2017.09.428')"},
            },
        },
    },
    "compare_pubmed_scopus": {
        "description": (
            "Check whether a given PMID is indexed in Scopus/Embase. "
            "Returns indexing status and Scopus metadata. Useful for systematic "
            "review database coverage audits."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "pmid": {"type": "string", "description": "PubMed ID to check (e.g. '38025447')"},
            },
            "required": ["pmid"],
        },
    },
    "search_embase": {
        "description": (
            "Search Embase (Elsevier) for biomedical papers, including conference "
            "abstracts and drug/disease-focused literature not always in PubMed. "
            "Embase uses field codes like 'embase' (via '.em.' suffix) and "
            "'title_abs' (title/abstract). This endpoint calls the Embase API "
            "directly; if the API key lacks Embase subscription, it gracefully "
            "falls back to a Scopus query scoped to Embase-indexed content and "
            "marks 'degraded': true in the response."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": "Embase query. Examples: 'autism AND autoimmune', 'autism* AND maternal', 'title_abs(autism)'"
                },
                "count": {"type": "integer", "description": "Max results (1–100, default 20)", "default": 20},
                "date_range": {"type": "string", "description": "Date filter: '2020-2026' or single year '2024'", "default": ""},
            },
            "required": ["query"],
        },
    },
}


def handle_call(name: str, args: dict) -> dict:
    if name == "search_scopus":
        params = {"query": args["query"], "count": str(max(1, min(args.get("count", 20), 200))),
                  "start": str(max(0, args.get("start", 0))), "sort": args.get("sort", "relevance"),
                  "view": "STANDARD"}
        if args.get("date_range"):
            params["date"] = args["date_range"]
        data = _api("search/scopus", params)
        sr = data.get("search-results", {})
        return {
            "totalResults": int(sr.get("opensearch:totalResults", 0)),
            "startIndex": int(sr.get("opensearch:startIndex", 0)),
            "itemsPerPage": int(sr.get("opensearch:itemsPerPage", str(args.get("count", 20)))),
            "results": [_format_entry(e) for e in sr.get("entry", [])],
        }

    elif name == "get_scopus_abstract":
        eid = args.get("eid", "")
        pmid = args.get("pmid", "")
        doi = args.get("doi", "")
        if eid:
            path = f"abstract/eid/{urllib.parse.quote(eid)}"
        elif pmid:
            path = f"abstract/pubmed_id/{urllib.parse.quote(pmid)}"
        elif doi:
            path = f"abstract/doi/{urllib.parse.quote(doi)}"
        else:
            return {"error": "Provide at least one of: eid, pmid, doi"}
        data = _api(path, {"view": "META_ABS"})
        ar = data.get("abstracts-retrieval-response", {})
        cd = ar.get("coredata", {})
        return {
            "title": cd.get("dc:title", ""),
            "creator": str(cd.get("dc:creator", "")),
            "publicationName": cd.get("prism:publicationName", ""),
            "doi": cd.get("prism:doi", ""),
            "issn": cd.get("prism:issn", ""),
            "coverDate": cd.get("prism:coverDate", ""),
            "citedby_count": cd.get("citedby-count", "0"),
            "eid": cd.get("eid", ""),
            "pubmed_id": cd.get("pubmed-id", ""),
            "abstract": cd.get("dc:description", ""),
            "authkeywords": cd.get("authkeywords", ""),
            "openaccess": cd.get("openaccess", "0"),
        }

    elif name == "compare_pubmed_scopus":
        pmid = args["pmid"]
        try:
            data = _api(f"abstract/pubmed_id/{urllib.parse.quote(pmid)}", {"view": "META_ABS"})
            cd = data.get("abstracts-retrieval-response", {}).get("coredata", {})
            return {
                "in_scopus": True,
                "scopus_eid": cd.get("eid", ""),
                "title": cd.get("dc:title", ""),
                "doi": cd.get("prism:doi", ""),
                "publicationName": cd.get("prism:publicationName", ""),
                "citedby_count": cd.get("citedby-count", "0"),
            }
        except Exception:
            return {"in_scopus": False, "scopus_eid": "", "title": "", "doi": ""}

    elif name == "search_embase":
        # Embase 真实端点；无订阅权限时优雅降级到 Scopus（标记 degraded）
        count = max(1, min(args.get("count", 20), 100))
        query = args.get("query", "")
        if not query:
            return {"error": "query is required"}
        # Embase API 用 .em. 词缀 + title_abs 字段；把自然查询转成 Embase 语法（简单包装）
        embase_q = query
        # 若无显式字段，补 title_abs 包装（Embase 习惯）
        if not any(tok in query for tok in (".em.", "title_abs", "ab.", "ti.")):
            embase_q = f"title_abs({query})"
        params = {"query": embase_q, "count": str(count), "view": "STANDARD"}
        if args.get("date_range"):
            params["date"] = args["date_range"]
        data = _api("search/embase", params)
        if data.get("error"):
            # 降级：Scopus 检索（Scopus 覆盖大量 Embase 索引内容）
            log(f"Embase API unavailable ({data.get('status')}) — falling back to Scopus")
            sc_params = {"query": query, "count": str(count), "view": "STANDARD"}
            if args.get("date_range"):
                sc_params["date"] = args["date_range"]
            sc = _api("search/scopus", sc_params)
            sr = sc.get("search-results", {})
            return {
                "database": "embase",
                "degraded": True,
                "note": "ELSEVIER_API_KEY 无 Embase 订阅权限，已降级用 Scopus（覆盖 Embase 索引内容）检索",
                "totalResults": int(sr.get("opensearch:totalResults", 0)),
                "results": [_format_entry(e) for e in sr.get("entry", [])],
            }
        sr = data.get("search-results", {})
        entries = sr.get("entry", [])
        results = []
        for e in entries:
            results.append({
                "title": e.get("dc:title", ""),
                "creator": e.get("dc:creator", ""),
                "publicationName": e.get("prism:publicationName", ""),
                "doi": e.get("prism:doi", ""),
                "coverDate": e.get("prism:coverDate", ""),
                "pubmed_id": e.get("pubmed-id", ""),
                "eid": e.get("eid", ""),
                "subtype": e.get("subtypeDescription", ""),
                "openaccess": e.get("openaccess", "0"),
            })
        return {
            "database": "embase",
            "degraded": False,
            "totalResults": int(sr.get("opensearch:totalResults", 0)),
            "results": results,
        }

    return {"error": f"Unknown tool: {name}"}


# ── Main ────────────────────────────────────────────────────────────

def main():
    if not API_KEY:
        log("WARNING: ELSEVIER_API_KEY not set — API calls will fail")

    # 1) Initialize
    req = recv()
    if req.get("method") != "initialize":
        log(f"Expected initialize, got {req.get('method')}")
        sys.exit(1)

    send(req["id"], {
        "protocolVersion": "2024-11-05",
        "capabilities": {"tools": {"listChanged": False}},
        "serverInfo": {"name": "elsevier-scopus", "version": "2.0.0"},
    })

    # 2) initialized notification
    notif = recv()

    # 3) Main loop
    while True:
        req = recv()
        method = req.get("method", "")
        rid = req.get("id")

        if method == "tools/list":
            send(rid, {
                "tools": [{"name": n, "description": t["description"],
                           "inputSchema": t["inputSchema"]} for n, t in TOOLS.items()]
            })
        elif method == "tools/call":
            params = req.get("params", {})
            name = params.get("name", "")
            args = params.get("arguments", {})
            try:
                result = handle_call(name, args)
                send(rid, {
                    "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}],
                    "structuredContent": result,
                    "isError": "error" in result if isinstance(result, dict) else False,
                })
            except Exception as e:
                send(rid, {
                    "content": [{"type": "text", "text": f"{e}\n{traceback.format_exc()}"}],
                    "isError": True,
                })
        elif method == "notifications/initialized":
            pass  # no response
        else:
            send(rid, {"error": {"code": -32601, "message": f"Unknown method: {method}"}})


if __name__ == "__main__":
    main()
