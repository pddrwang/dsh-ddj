#!/usr/bin/env python3.12
"""叮咚鸡后端 · 自检与展示域（自检引擎 + 环境体检 + 项目扫描 + HTML/API 视图）。

覆盖：系统/密钥/MCP/R/Python/绘图栈体检、项目深扫与进度、item 渲染、自检编排、
DeepSeek 余额读取、HTML 仪表盘渲染与 /api/status|/api/modules 视图。
依赖 ddj_common（路径/余额 URL）、ddj_security（脱敏）、ddj_state（快照与活动日志）。
"""

import glob
import json
import os
import platform
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from html import escape as escape_html
from pathlib import Path

import ddj_state
from ddj_common import BALANCE_URL, HOST, KEY_STORE, PORT, find_executable, venv_python
from ddj_security import SECURITY as _SECURITY
from ddj_state import ACTIVITY_LOG, STATE, _PRIVATE_STATE_KEYS, record_activity



def public_state_snapshot():
    """Return the dashboard state with in-memory credentials removed.

    `STATE` is intentionally shared by background health checks and request
    handlers.  It includes the DeepSeek credential only so the balance monitor
    can make its upstream call; browser and extension APIs must use this
    projection rather than returning STATE directly.
    """
    _SECURITY.remember_credentials(STATE)
    return _SECURITY.redact({k: v for k, v in STATE.items() if k not in _PRIVATE_STATE_KEYS})



def _read_file_head(path, max_lines=80, max_bytes=8192):
    """Read the top of a source file for summarization. Truncates at limit."""
    try:
        size = os.path.getsize(path)
        if size == 0 or size > 2_000_000:  # skip empty or huge files
            return ""
        with open(path, encoding="utf-8", errors="replace") as f:
            lines = []
            total = 0
            for i, line in enumerate(f):
                if i >= max_lines or total >= max_bytes:
                    break
                lines.append(line)
                total += len(line)
            return "".join(lines)
    except Exception:
        return ""



def _extract_key_info(source_text, ext):
    """Extract imports, function names, and key comments from source code.
    Returns a dict with structured info extracted from the file head."""
    info = {"imports": [], "functions": [], "key_comments": [], "data_sources": []}
    if not source_text:
        return info

    import re

    # Detect language by extension
    is_r = ext.lower() in (".r")

    for line in source_text.split("\n"):
        line_s = line.strip()

        # Imports / libraries
        if is_r:
            m = re.match(r"library\s*\((\w+)", line_s) or re.match(r"require\s*\((\w+)", line_s)
            if m:
                info["imports"].append(m.group(1))
        else:  # Python
            m = re.match(r"(?:from\s+(\S+)\s+)?import\s+([^,\s;]+)", line_s)
            if m:
                pkg = m.group(1) or m.group(2)
                pkg = pkg.split(".")[0]
                if pkg not in info["imports"]:
                    info["imports"].append(pkg)

        # Function / class definitions
        if is_r:
            m = re.match(r"(\w+)\s*<-\s*function\s*\(", line_s)
        else:
            m = re.match(r"def\s+(\w+)\s*\(", line_s)
        if m:
            info["functions"].append(m.group(1))

        # Key comments (lines starting with # that look like section headers)
        if line_s.startswith("#") and len(line_s) > 3:
            comment = line_s.lstrip("# ").strip()
            # Skip trivial comments
            skip_words = ("TODO", "FIXME", "NOTE", "----", "====", "import", "load", "set")
            if comment and not any(comment.startswith(w) for w in skip_words):
                if len(comment) > 5:
                    info["key_comments"].append(comment)

        # Data source detection in comments or paths
        data_patterns = [
            (r"NHANES|nhanes|\.XPT|\.xpt", "NHANES"),
            (r"CHARLS|charls", "CHARLS"),
            (r"CHNS|chns", "CHNS"),
            (r"IPUMS|ipums", "IPUMS"),
            (r"\.csv|\.dta|\.sav|\.RData|\.rds", "本地数据文件"),
            (r"PubMed|pubmed|PMID", "PubMed"),
            (r"Scopus|scopus", "Scopus"),
            (r"CNKI|cnki|知网", "CNKI"),
            (r"GEO|GSE\d+|TCGA|SRA", "公共组学数据"),
        ]
        for pattern, label in data_patterns:
            if re.search(pattern, line_s, re.IGNORECASE) and label not in info["data_sources"]:
                info["data_sources"].append(label)

    return info



def run_cmd(cmd, timeout=15, env=None):
    try:
        p = subprocess.run(cmd, shell=isinstance(cmd, str), capture_output=True, text=True,
                           timeout=timeout, env=env or os.environ)
        return p.stdout.strip(), p.stderr.strip(), p.returncode
    except subprocess.TimeoutExpired:
        return "", f"timeout after {timeout}s", -1
    except Exception as e:
        return "", str(e), -2



def check_system(state):
    state["timestamp"] = time.strftime("%Y-%m-%d %H:%M:%S")
    state["hostname"] = platform.node() or "?"
    state["os"] = platform.platform()
    state["cpu"] = f"{os.cpu_count() or '?'} cores"
    try:
        page_size = os.sysconf("SC_PAGE_SIZE")
        page_count = os.sysconf("SC_PHYS_PAGES")
        ram_bytes = page_size * page_count
    except (AttributeError, ValueError, OSError):
        ram_bytes = 0
    state["ram"] = f"{ram_bytes // (1024**3)} GB" if ram_bytes else "?"
    try:
        disk = shutil.disk_usage(os.path.expanduser("~"))
        state["disk"] = f"{disk.free // (1024**3)} GB free / {disk.total // (1024**3)} GB total"
    except OSError:
        state["disk"] = "?"
    r_exe = find_executable(["R", "R.exe"])
    r_ver = run_cmd([r_exe, "--version"], timeout=10)[0].splitlines()[0] if r_exe else ""
    state["r_version"] = r_ver.replace("R version ", "")[:16] if r_ver else "?"
    state["python_version"] = platform.python_version()



def check_keys(state):
    store, status = _SECURITY.read_key_store(KEY_STORE)
    state["key_store_status"] = status
    keys = [(k, v["env_var"]) for k, v in store.items()
            if isinstance(v, dict) and "key" in v and "env_var" in v]
    state["keys_loaded"] = len(keys)
    state["keys_list"] = [env for _, env in keys]

    # Extract DeepSeek key for balance monitoring
    ds_entry = store.get("deepseek", {})
    ds_entry = ds_entry if isinstance(ds_entry, dict) else {}
    state["deepseek_key"] = ds_entry.get("key", "")
    state["deepseek_balance"] = {"status": "pending", "amount": "--", "currency": "", "last_check": ""}

    pending = store.get("_pending", {})
    pending = {name: info for name, info in pending.items() if isinstance(info, dict) and isinstance(info.get("url"), str)} if isinstance(pending, dict) else {}
    state["db_pending"] = len(pending)
    state["db_pending_list"] = [(name, info["url"]) for name, info in pending.items()]

    # Public-access databases (no registration, direct download via Dataverse/ICPSR/etc.)
    public = store.get("_public_access", {})
    public = {name: info for name, info in public.items() if isinstance(info, dict) and isinstance(info.get("url"), str)} if isinstance(public, dict) else {}
    state["db_public_access"] = [
        {"name": name.upper(), "url": info["url"], "description": info.get("description", info["url"]),
         "restricted": info.get("restricted", "")}
        for name, info in public.items()
    ]
    # Pediatric-focused pending databases (shown prominently in Module B)
    state["db_pediatric_pending"] = [
        {"name": name.upper(), "url": info["url"], "description": info.get("description", info["url"])}
        for name, info in pending.items()
        if info.get("focus") == "pediatric"
    ]
    # Other pending databases (aging studies, etc.)
    state["db_other_pending"] = [
        {"name": name.upper(), "url": info["url"], "description": info.get("description", info["url"])}
        for name, info in pending.items()
        if info.get("focus") != "pediatric"
    ]



def fetch_deepseek_balance():
    """Fetch DeepSeek account balance via REST API. Uses stdlib, no requests needed."""
    api_key = STATE.get("deepseek_key", "")
    if not api_key:
        STATE["deepseek_balance"] = {"status": "no_key", "amount": "--", "currency": "", "last_check": time.strftime("%H:%M:%S")}
        return
    try:
        req = urllib.request.Request(BALANCE_URL, headers={
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
        })
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read())
        infos = data.get("balance_infos", [])
        if infos:
            info = infos[0]
            total = info.get("total_balance", "0")
            currency = info.get("currency", "CNY")
            available = data.get("is_available", True)
            STATE["deepseek_balance"] = {
                "status": "ok" if available else "depleted",
                "amount": format(float(total), ".2f"),
                "currency": currency,
                "granted": info.get("granted_balance", "0"),
                "topped_up": info.get("topped_up_balance", "0"),
                "last_check": time.strftime("%H:%M:%S"),
            }
        else:
            STATE["deepseek_balance"] = {"status": "empty", "amount": "0.00", "currency": "", "last_check": time.strftime("%H:%M:%S")}
    except urllib.error.HTTPError as e:
        STATE["deepseek_balance"] = {"status": "auth_error" if e.code in (401, 403) else "error",
                                      "amount": "--", "currency": "", "last_check": time.strftime("%H:%M:%S"),
                                      "error": f"HTTP {e.code}"}
    except Exception as e:
        STATE["deepseek_balance"] = {"status": "error", "amount": "--", "currency": "",
                                      "last_check": time.strftime("%H:%M:%S"), "error": str(e)[:80]}



def check_mcp_server(cmd_with_args, extra_env=None):
    env = dict(os.environ)
    if extra_env:
        env.update(extra_env)
    try:
        p = subprocess.Popen(
            cmd_with_args, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, text=True, env=env
        )
        init_msg = {
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2024-11-05", "capabilities": {},
                       "clientInfo": {"name": "bus", "version": "1.0"}}
        }
        p.stdin.write(json.dumps(init_msg) + "\n")
        p.stdin.flush()
        time.sleep(0.3)
        p.stdin.write(json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}) + "\n")
        p.stdin.flush()
        p.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}) + "\n")
        p.stdin.flush()

        line1 = p.stdout.readline()
        d1 = json.loads(line1) if line1.strip() else {}
        srv = d1.get("result", {}).get("serverInfo", {}).get("name", "?")
        ver = d1.get("result", {}).get("serverInfo", {}).get("version", "?")

        line2 = p.stdout.readline()
        d2 = json.loads(line2) if line2.strip() else {}
        nt = len(d2.get("result", {}).get("tools", []))

        p.terminate()
        try:
            p.wait(timeout=3)
        except subprocess.TimeoutExpired:
            p.kill()
        return srv, ver, nt, "ok"
    except Exception as e:
        return "?", "?", 0, str(e)[:60]



def check_r_packages():
    out, _, _ = run_cmd(
        """R --quiet -e '
pkgs <- c("nhanesA","ipumsr","metafor","survey","meta","netmeta","lme4","survival",
          "mice","MatchIt","pROC","EValue","forestplot","ggplot2","data.table","haven")
for(p in pkgs) {
  if(p %in% installed.packages()[,"Package"]) {
    cat(sprintf("%s:v%s\\n", p, as.character(packageVersion(p))))
  } else {
    cat(sprintf("%s:MISSING\\n", p))
  }
}
' 2>/dev/null""", timeout=20
    )
    results = {}
    for line in out.split("\n"):
        line = line.strip().lstrip("+ ").rstrip(">")
        if ":" in line and not line.startswith(">"):
            parts = line.split(":", 1)
            if len(parts) == 2:
                results[parts[0].strip()] = parts[1].strip()
    return results



def check_nhanes():
    out, _, _ = run_cmd(
        """R --quiet -e '
suppressPackageStartupMessages(library(nhanesA))
t <- tryCatch({ nhanesTables("DEMO", 2017); "OK" }, error = function(e) "DOWN")
cat(t)
' 2>/dev/null""", timeout=25
    )
    for line in out.split("\n"):
        line = line.strip().lstrip("+ ").rstrip(">")
        if line in ("OK", "DOWN") or line.startswith("DOWN"):
            return line
    return "DOWN"



def check_ipums():
    """Check IPUMS NHIS API using API v2 (ipumsr v0.10.0 hits v1 by default)."""
    out, _, _ = run_cmd(
        """R --quiet -e '
suppressPackageStartupMessages(library(httr))
key <- Sys.getenv("IPUMS_API_KEY")
if(nchar(key) < 10) {
  cat("NO_KEY")
} else {
  r <- tryCatch({
    GET("https://api.ipums.org/extracts/?collection=nhis&version=2&limit=1",
        add_headers(Authorization = key),
        timeout(8))
  }, error = function(e) NULL)
  if(is.null(r)) {
    cat("DOWN:timeout")
  } else if(status_code(r) == 200) {
    cat("OK")
  } else if(status_code(r) == 401) {
    ct <- content(r, "text")
    if(grepl("not registered", ct)) cat("REGISTER") else cat("DOWN:auth")
  } else {
    cat(sprintf("DOWN:%d", status_code(r)))
  }
}
' 2>/dev/null""", timeout=25
    )
    for line in out.split("\n"):
        line = line.strip().lstrip("+ ").rstrip(">")
        if line in ("OK", "DOWN", "REGISTER", "NO_KEY") or line.startswith("DOWN:"):
            return line
    return "DOWN"
    for line in out.split("\n"):
        line = line.strip().lstrip("+ ").rstrip(">")
        if line in ("OK", "DOWN") or line.startswith("DOWN"):
            return line
    return "DOWN"



def check_python_stats():
    """Check Python data science stack in the dedicated venv."""
    import tempfile, os as _os2
    py = venv_python("ds-stats")
    if not py:
        return {p: "MISSING" for p in
                ["pandas", "numpy", "scipy", "statsmodels", "matplotlib", "seaborn",
                 "sklearn", "lifelines", "pymc", "arviz", "plotly", "dash"]}
    pid = _os2.getpid()
    script = tempfile.NamedTemporaryFile(mode='w', suffix=f'.{pid}.py', delete=False)
    script.write("""import importlib
pkgs = ['pandas','numpy','scipy','statsmodels','matplotlib','seaborn','sklearn','lifelines','pymc','arviz','plotly','dash']
for p in pkgs:
    try:
        m = importlib.import_module(p.replace('-','_'))
        v = getattr(m, '__version__', '?')
        print(f'{p}:{v}')
    except:
        print(f'{p}:MISSING')
""")
    script.close()
    out, _, _ = run_cmd([py, script.name], timeout=15)
    import os; os.unlink(script.name)
    results = {}
    for line in out.split("\n"):
        line = line.strip()
        if ":" in line:
            parts = line.split(":", 1)
            if len(parts) == 2:
                results[parts[0].strip()] = parts[1].strip()
    return results



def check_plot_stack():
    """Check scientific-visualization plot packages (Python venv + R)."""
    import tempfile, os as _os2
    py_exe = venv_python("ds-stats")
    pid = _os2.getpid()
    script = tempfile.NamedTemporaryFile(mode='w', suffix=f'.{pid}.py', delete=False)
    script.write("""import importlib, importlib.metadata
pkgs = ['scienceplots','upsetplot','statannotations','pycirclize']
for p in pkgs:
    try:
        m = importlib.import_module(p)
        v = getattr(m, '__version__', None) or importlib.metadata.version(p)
        print(f'{p}:{v}')
    except:
        print(f'{p}:MISSING')
""")
    script.close()
    out, _, _ = run_cmd([py_exe, script.name] if py_exe else ["python", script.name], timeout=20)
    _os2.unlink(script.name)
    py = {}
    for line in out.split("\n"):
        line = line.strip()
        if ":" in line:
            k, _, v = line.partition(":")
            py[k.strip()] = v.strip()
    r_script = os.path.expanduser("~/ddj/tools/r_plot_check.R")
    rscript = find_executable(["Rscript", "Rscript.exe"])
    rout, _, _ = run_cmd([rscript, r_script], timeout=40) if rscript else ("", "", -1)
    r = {}
    plot_r = ("EnhancedVolcano", "PRISMA2020", "forestploter", "ComplexHeatmap",
              "survminer", "ggVennDiagram", "qqman", "circlize", "forestplot")
    for line in rout.split("\n"):
        line = line.strip().lstrip("+ ").rstrip(">")
        if ":" in line and not line.startswith(("Warning", "In ")):
            k, _, v = line.partition(":")
            if k.strip() in plot_r:
                r[k.strip()] = v.strip()
    return py, r



def _count_files(d, *exts):
    """Count files with given extensions in a directory."""
    c = 0
    for e in exts:
        try:
            for f in os.listdir(d):
                if f.endswith(e) and not f.startswith("."):
                    c += 1
        except (FileNotFoundError, PermissionError):
            pass
    return c



def _has_file(d, *patterns):
    """Check if any of the named files exist in directory."""
    try:
        names = set(os.listdir(d))
        return any(p in names for p in patterns)
    except (FileNotFoundError, PermissionError):
        return False



def _list_recent_files(d, exts, n=5):
    """List most recently modified files matching extensions."""
    import os as _os3
    files = []
    try:
        for f in _os3.listdir(d):
            if any(f.endswith(e) for e in exts) and not f.startswith("."):
                fp = _os3.path.join(d, f)
                files.append((_os3.path.getmtime(fp), f))
    except (FileNotFoundError, PermissionError):
        pass
    files.sort(reverse=True)
    return [name for _, name in files[:n]]



def _deep_scan_project(project_path):
    """Deep-scan a single project directory. Returns a rich dict for Module F display."""
    eng_dir = os.path.join(project_path, "工程文件")
    out_dir = os.path.join(project_path, "结果文件")
    ms_dir_root = os.path.join(project_path, "手稿文书")
    raw_dir = os.path.join(project_path, "原始数据")

    result = {
        "path": project_path,
        "name": os.path.basename(project_path),
        "directories": {
            "工程文件": os.path.isdir(eng_dir),
            "结果文件": os.path.isdir(out_dir),
            "手稿文书": os.path.isdir(ms_dir_root),
            "原始数据": os.path.isdir(raw_dir),
        }
    }

    # ── Manifest parsing ──
    manifest_path = os.path.join(eng_dir, "00_bus_manifest.json")
    manifest = {}
    if os.path.isfile(manifest_path):
        try:
            with open(manifest_path, encoding="utf-8") as f:
                loaded = json.load(f)
            manifest = loaded if isinstance(loaded, dict) else {}
        except Exception:
            pass
    result["manifest"] = manifest

    # ── File inventory ──
    py_scripts = _count_files(eng_dir, ".py")
    r_scripts = _count_files(eng_dir, ".R", ".r")
    other_scripts = _count_files(eng_dir, ".sh", ".md", ".json") - (1 if os.path.isfile(manifest_path) else 0)

    tables_dir = os.path.join(out_dir, "tables")
    figs_dir = os.path.join(out_dir, "figures")
    ms_dir = os.path.join(out_dir, "manuscript")
    lit_dir = os.path.join(out_dir, "literature")
    data_dir = os.path.join(out_dir, "data")

    n_tables = _count_files(tables_dir, ".csv", ".xlsx") if os.path.isdir(tables_dir) else 0
    n_figs = _count_files(figs_dir, ".png", ".pdf", ".jpg", ".svg") if os.path.isdir(figs_dir) else 0
    n_ms = _count_files(ms_dir, ".docx", ".pdf") if os.path.isdir(ms_dir) else 0
    n_data = _count_files(data_dir, ".csv", ".dta", ".sas7bdat", ".xpt", ".RData", ".rds") if os.path.isdir(data_dir) else 0
    has_ris = _has_file(lit_dir, "literature_library.ris") if os.path.isdir(lit_dir) else False
    has_search_log = _has_file(lit_dir, "search_log.md") if os.path.isdir(lit_dir) else False

    result["inventory"] = {
        "py_scripts": py_scripts,
        "r_scripts": r_scripts,
        "other_scripts": other_scripts,
        "n_tables": n_tables,
        "n_figs": n_figs,
        "n_ms": n_ms,
        "n_data": n_data,
        "has_ris": has_ris,
        "has_search_log": has_search_log,
    }

    # ── Recent activity (by file mtime) ──
    recent = []
    for label, d, exts in [
        ("script", eng_dir, (".py", ".R", ".r")),
        ("table", tables_dir, (".csv", ".xlsx")),
        ("figure", figs_dir, (".png", ".pdf", ".jpg")),
        ("manuscript", ms_dir, (".docx", ".pdf")),
        ("data", data_dir, (".csv", ".dta", ".sas7bdat", ".xpt", ".RData")),
    ]:
        if os.path.isdir(d):
            for fname in _list_recent_files(d, exts, 5):
                recent.append({"type": label, "file": fname})
    result["recent_files"] = recent[:12]

    # ── Deep scan: read script files to understand content ──
    all_imports = set()
    all_functions = []
    all_comments = []
    all_data_sources = set()
    file_analysis = []

    script_exts = (".py", ".R", ".r")
    if os.path.isdir(eng_dir):
        script_files = sorted(
            [f for f in os.listdir(eng_dir) if any(f.endswith(e) for e in script_exts) and not f.startswith(".")]
        )
        for sf in script_files[:8]:  # limit to 8 scripts for performance
            fp = os.path.join(eng_dir, sf)
            ext = os.path.splitext(sf)[1].lower()
            head = _read_file_head(fp)
            if head:
                info = _extract_key_info(head, ext)
                all_imports.update(info["imports"])
                all_functions.extend(info["functions"][:10])
                all_comments.extend(info["key_comments"][:5])
                all_data_sources.update(info["data_sources"])
                if info["imports"] or info["functions"]:
                    file_analysis.append({
                        "file": sf,
                        "imports": info["imports"][:6],
                        "functions": info["functions"][:5],
                        "comments": info["key_comments"][:3],
                    })

    result["file_analysis"] = file_analysis[:6]
    result["all_imports"] = sorted(all_imports)[:20]
    result["all_data_sources"] = sorted(all_data_sources)
    result["all_functions"] = all_functions[:20]

    # Read any .md files in the project root for context
    md_context = []
    try:
        for f in sorted(os.listdir(project_path)):
            if f.endswith(".md") and not f.startswith("."):
                fp = os.path.join(project_path, f)
                txt = _read_file_head(fp, max_lines=40, max_bytes=3000)
                if txt:
                    md_context.append({"file": f, "preview": txt[:500]})
    except (FileNotFoundError, PermissionError):
        pass
    result["md_context"] = md_context[:3]

    # Read search log if present
    search_log_text = ""
    if has_search_log and os.path.isdir(lit_dir):
        sl_path = os.path.join(lit_dir, "search_log.md")
        search_log_text = _read_file_head(sl_path, max_lines=40, max_bytes=3000)
    result["search_log_preview"] = search_log_text[:800] if search_log_text else ""

    # ── Phase detection ──
    if n_ms > 0:
        phase, phase_en, pct = "✍️ 写作中", "Writing", 95
    elif n_tables > 0 or n_figs > 0:
        phase, phase_en, pct = "📈 分析中", "Analysis", 70
    elif n_data > 0:
        phase, phase_en, pct = "📥 数据获取", "Data", 50
    elif has_ris or has_search_log:
        phase, phase_en, pct = "📚 文献检索", "Literature", 30
    elif py_scripts > 0 or r_scripts > 0:
        phase, phase_en, pct = "🔧 工程准备", "Setup", 15
    else:
        phase, phase_en, pct = "📁 项目初始化", "Init", 5

    result["phase"] = phase
    result["phase_en"] = phase_en
    result["pct"] = pct

    # ── Checkpoint / TODO extraction ──
    checkpoint = manifest.get("checkpoint", {}) if manifest else {}
    if not isinstance(checkpoint, dict):
        checkpoint = {}  # 兼容旧格式：checkpoint 曾为字符串摘要
    result["checkpoint"] = checkpoint

    # Build TODO list from manifest + detected state
    todos = []
    completed = checkpoint.get("completed_steps", []) if checkpoint else []
    pending = checkpoint.get("pending_steps", []) if checkpoint else []

    # If no manifest checkpoint, derive from file state
    if not completed and not pending:
        if os.path.isdir(eng_dir) and os.path.isdir(out_dir):
            completed.append("project_init")
        if has_ris or has_search_log:
            completed.append("literature_search")
        if n_data > 0:
            completed.append("data_acquisition")
        if n_tables > 0 or n_figs > 0:
            completed.append("analysis")
        if n_ms > 0:
            completed.append("manuscript_draft")

        # Suggest next steps
        if not (has_ris or has_search_log):
            pending.append("literature_search")
        if not n_data and (has_ris or has_search_log):
            pending.append("data_acquisition")
        if n_data > 0 and not (n_tables or n_figs):
            pending.append("run_analysis")
        if (n_tables or n_figs) and not n_ms:
            pending.append("draft_manuscript")

    # Translate step IDs to readable labels
    STEP_LABELS = {
        "project_init": "项目初始化",
        "pubmed_search": "PubMed 检索完成",
        "literature_search": "文献检索",
        "dedup": "去重",
        "screening": "标题摘要筛选",
        "data_extraction": "数据提取",
        "data_acquisition": "数据获取",
        "run_analysis": "执行分析",
        "meta_analysis": "Meta 分析",
        "analysis": "数据分析",
        "manuscript_draft": "初稿撰写",
        "manuscript": "稿件完成",
        "prisma_checklist": "PRISMA 清单",
        "strobe_checklist": "STROBE 清单",
    }

    todos = {
        "completed": [{"key": s, "label": STEP_LABELS.get(s, s)} for s in completed],
        "pending": [{"key": s, "label": STEP_LABELS.get(s, s)} for s in pending],
    }
    result["todos"] = todos

    # ── Research summary — build a narrative paragraph ──
    research_question = manifest.get("research_question", "") if manifest else ""
    scenario = manifest.get("scenario", "") if manifest else ""
    result["research_question"] = research_question
    result["scenario"] = scenario

    SCENARIO_LABELS = {
        "systematic_review": "系统综述与Meta分析", "observational": "观察性研究",
        "bioinformatics": "生物信息学分析", "scRNA": "单细胞转录组",
        "drug_screening": "药物筛选与分子对接", "prediction_model": "临床预测模型",
    }

    summary_lines = []

    # Project identity
    if research_question:
        summary_lines.append(f"研究问题：{research_question}")
    if scenario:
        summary_lines.append(f"研究类型：{SCENARIO_LABELS.get(scenario, scenario)}")

    # What stage is the project at?
    summary_lines.append(f"当前阶段：{phase}（完成度约{pct}%）")

    # What tools/libraries are being used?
    if all_imports:
        libs = ", ".join(sorted(all_imports)[:15])
        summary_lines.append(f"分析工具：{libs}")

    # What data sources?
    if all_data_sources:
        summary_lines.append(f"数据来源：{', '.join(sorted(all_data_sources))}")

    # What has been done? (from file analysis)
    if file_analysis:
        what_scripts = []
        for fa in file_analysis[:4]:
            desc = fa["file"]
            if fa["functions"]:
                desc += f"（含 {', '.join(fa['functions'][:4])}）"
            what_scripts.append(desc)
        summary_lines.append(f"已有脚本：{'；'.join(what_scripts)}")

    # What tables/figures exist?
    output_items = []
    if n_tables > 0:
        output_items.append(f"{n_tables} 个表格")
    if n_figs > 0:
        output_items.append(f"{n_figs} 个图表")
    if n_ms > 0:
        output_items.append(f"{n_ms} 份手稿")
    if output_items:
        summary_lines.append(f"产出物：{', '.join(output_items)}")

    # What's the checkpoint from manifest?
    if checkpoint:
        cp_phase = checkpoint.get("phase_label", "") or checkpoint.get("phase", "")
        cp_last = checkpoint.get("last_action", "")
        cp_next = checkpoint.get("next_action", "")
        if cp_last:
            summary_lines.append(f"最近操作：{cp_last}")
        if cp_next:
            summary_lines.append(f"下一步：{cp_next}")

    # Generate a cohesive narrative summary for display
    narrative = ""
    if summary_lines:
        narrative = "。".join(summary_lines) + "。"

    result["summary_lines"] = summary_lines
    result["narrative"] = narrative

    return result



def check_project_progress(workspace=None):
    """Scan the context workspace and return a detailed Module F item.
    Only runs deep scan when ddj_state.CONTEXT_PATH is explicitly set via set-context or scan-workspace.
    No auto-detection — user must click the scan button or the skill sets context on activation."""
    results = []

    workspace = workspace or ddj_state.CONTEXT_PATH
    if not workspace:
        results.append({
            "name": "未扫描工作区",
            "icon": "warn",
            "phase": "—",
            "phase_en": "—",
            "pct": 0,
            "narrative": "",
            "summary_lines": [],
            "inventory": {},
            "todos": {"completed": [], "pending": []},
            "recent_files": [],
            "file_analysis": [],
            "research_question": "",
            "scenario": "",
            "checkpoint": {},
            "directories": {},
            "tools": "—",
            "status": "OK",
        })
        return results

    if not os.path.isdir(workspace):
        results.append({
            "name": "路径不存在",
            "icon": "warn",
            "phase": "—",
            "phase_en": "—",
            "pct": 0,
            "narrative": "",
            "summary_lines": [],
            "inventory": {},
            "todos": {"completed": [], "pending": []},
            "recent_files": [],
            "file_analysis": [],
            "research_question": "",
            "scenario": "",
            "checkpoint": {},
            "directories": {},
            "tools": "—",
            "status": "OK",
        })
        return results

    # ── Deep scan the target project ──
    info = _deep_scan_project(workspace)
    record_activity(f"扫描工作区: {info['name']}", "F", f"phase={info['phase']} pct={info['pct']}%")

    results.append({
        "name": info["name"],
        "icon": "ok",
        "path": info["path"],
        "phase": info["phase"],
        "phase_en": info["phase_en"],
        "pct": info["pct"],
        "narrative": info["narrative"],
        "summary_lines": info["summary_lines"],
        "inventory": info["inventory"],
        "todos": info["todos"],
        "recent_files": info["recent_files"],
        "file_analysis": info.get("file_analysis", []),
        "all_imports": info.get("all_imports", []),
        "all_data_sources": info.get("all_data_sources", []),
        "all_functions": info.get("all_functions", []),
        "search_log_preview": info.get("search_log_preview", ""),
        "md_context": info.get("md_context", []),
        "research_question": info["research_question"],
        "scenario": info["scenario"],
        "checkpoint": info["checkpoint"],
        "directories": info["directories"],
        "tools": f"{info['pct']}%",
        "status": "OK",
    })

    return results



def _ds_display(b):
    """Format DeepSeek balance for header display."""
    status = b.get("status", "pending")
    if status == "ok":
        amt = b.get("amount", "--")
        cur = b.get("currency", "")
        symbol = "¥" if cur == "CNY" else ("$" if cur == "USD" else "")
        return f"{symbol}{amt}"
    elif status == "no_key":
        return "Set Key"
    elif status == "auth_error":
        return "Auth Err"
    elif status == "error":
        return "Error"
    return "--"



def item_row(item):
    icons = {"ok": "&#x2705;", "warn": "&#x26A0;&#xFE0F;", "down": "&#x274C;", "pending": "&#x23F3;"}
    icon = icons.get(item.get("icon", ""), "&#x2753;")
    status_cls = "status-" + escape_html(str(item.get("status", "ok")).lower())
    tools_val = escape_html(str(item.get("tools", "")))
    detail = escape_html(str(item.get("detail", ""))[:110])
    name = escape_html(str(item.get("name", "")))
    raw_url = str(item.get("url", ""))
    try:
        url = escape_html(raw_url) if urllib.parse.urlsplit(raw_url).scheme in ('http', 'https') else ''
    except ValueError:
        url = ''
    path = escape_html(str(item.get("path", "")))
    name_html = name
    if path:
        # Clickable project folder — uses /api/open-finder
        name_html = (f'<a href="#" class="proj-link" data-path="{path}" '
                     f'title="在 Finder 中打开 / Open in Finder">{name}</a>')
    elif url:
        detail = (f'<a href="{url}" target="_blank" rel="noopener noreferrer" class="reg-link" '
                  f'title="Click to register → {url}" '
                  f'onclick="event.stopPropagation()">{detail}</a>')
    return (f'<div class="item"><span class="icon">{icon}</span>'
            f'<span class="name">{name_html}</span>'
            f'<span class="tools">{tools_val}</span>'
            f'<span class="detail {status_cls}">{detail}</span></div>')



def pct_class(pct):
    if pct >= 100:
        return "pct-100"
    if pct >= 70:
        return "pct-high"
    if pct >= 40:
        return "pct-mid"
    return "pct-low"



def run_self_check():
    state = {}

    check_system(state)
    check_keys(state)

    # === Module A: Literature Search ===
    # 2026-11-25：改为**读单一事实源**（~/ddj/.mcp.json）+ 读检查缓存，
    # 不再硬编码 6 条命令（否则每加/删一台 MCP 面板就会漂移，且每次渲染
    # 都 spawn 一遍服务器，cnki 冷启动可达 30s）。真握手由 /api/mcp/check 或
    # `ddj mcp-check` 触发，结果缓存到 ~/.cache/ddj/mcp-check.json。
    mod_a = []
    mcp_json = os.path.expanduser("~/ddj/.mcp.json")
    cache_path = os.path.expanduser("~/.cache/ddj/mcp-check.json")
    declared = []
    try:
        with open(mcp_json, encoding="utf-8") as fh:
            declared = list((json.load(fh) or {}).get("mcpServers") or {})
    except Exception:
        declared = []
    cache = {}
    cache_age = None
    try:
        with open(cache_path, encoding="utf-8") as fh:
            cache = json.load(fh) or {}
        if cache.get("checked_at"):
            cache_age = int(time.time() - time.mktime(time.strptime(cache["checked_at"], "%Y-%m-%dT%H:%M:%S")))
    except Exception:
        cache = {}
    checked = {r.get("server"): r for r in (cache.get("results") or []) if isinstance(r, dict)}
    for name in declared:
        row = checked.get(name)
        if row is None:
            mod_a.append({"name": name, "icon": "pending", "tools": "—",
                          "detail": "已声明，未体检（跑 `ddj mcp-check` 或 GET /api/mcp/check）",
                          "status": "pending"})
            continue
        ok = row.get("ok")
        detail = str(row.get("detail") or "")
        if ok is None:
            mod_a.append({"name": name, "icon": "pending", "tools": "—",
                          "detail": f"上次体检跳过：{detail}", "status": "pending"})
        elif ok:
            tools_n = ""
            if "tools=" in detail:
                tools_n = detail.split("tools=", 1)[1].split()[0]
            mod_a.append({"name": name, "icon": "ok", "tools": tools_n or "OK",
                          "detail": f"{detail}" + (f"（{cache_age}s 前）" if cache_age is not None else ""),
                          "status": "OK"})
        else:
            mod_a.append({"name": name, "icon": "down", "tools": "—",
                          "detail": f"握手失败：{detail}", "status": "DOWN"})
    if not declared:
        mod_a.append({"name": "MCP 注册表", "icon": "warn", "tools": "—",
                      "detail": f"未找到 {mcp_json}", "status": "DOWN"})

    a_ok = sum(1 for i in mod_a if i["status"] == "OK")
    a_pct = int(a_ok / len(mod_a) * 100) if mod_a else 100
    state["mod_a"] = {"items": mod_a, "pct": a_pct, "cls": pct_class(a_pct),
                      "rows": "\n".join(item_row(i) for i in mod_a)}

    # === Module B: Public Health Data ===
    mod_b = []

    nh_status = check_nhanes()
    mod_b.append({"name": "NHANES (nhanesA)", "icon": "ok" if nh_status == "OK" else "warn",
                   "detail": "CDC API — 118 tables/cycle, 1999–2024 continuous", "tools": "API", "status": nh_status})

    ip_status = check_ipums()
    if ip_status == "OK":
        mod_b.append({"name": "IPUMS NHIS (ipumsr)", "icon": "ok",
                       "detail": "1963–2024 annual, 15,000+ harmonized variables — API v2 connected",
                       "tools": "API", "status": "OK"})
    elif ip_status == "REGISTER":
        mod_b.append({"name": "IPUMS NHIS (ipumsr)", "icon": "pending",
                       "detail": "Key valid — needs NHIS registration",
                       "url": "https://uma.pop.umn.edu/nhis/registration/new",
                       "tools": "REG", "status": "pending"})
    elif ip_status == "NO_KEY":
        mod_b.append({"name": "IPUMS NHIS (ipumsr)", "icon": "down",
                       "detail": "API key not set in environment",
                       "tools": "API", "status": "DOWN"})
    else:
        mod_b.append({"name": "IPUMS NHIS (ipumsr)", "icon": "warn",
                       "detail": f"API connectivity issue — {ip_status}",
                       "tools": "API", "status": "DOWN"})

    mod_b.append({"name": "GSHS / WHO GHO", "icon": "ok",
                   "detail": "WHO direct download — adolescent health surveys, global indicators",
                   "tools": "HTTP", "status": "OK"})

    # --- Public-access databases (no registration needed) ---
    for db_item in state.get("db_public_access", []):
        mod_b.append({"name": db_item["name"], "icon": "ok",
                       "detail": f"{db_item['description']} — for full sample/biomarkers: {db_item.get('restricted', '')}"[:120],
                       "url": db_item["url"],
                       "tools": "DL", "status": "OK"})

    # --- Pediatric priority pending databases ---
    for db_item in state.get("db_pediatric_pending", []):
        mod_b.append({"name": db_item["name"], "icon": "pending",
                       "detail": db_item["description"], "url": db_item["url"],
                       "tools": "REG", "status": "pending"})

    # --- Other pending (aging studies, etc.) — collapsed summary ---
    other_pending = state.get("db_other_pending", [])
    if other_pending:
        names = ", ".join(db_item["name"] for db_item in other_pending)
        mod_b.append({"name": f"+ {len(other_pending)} aging DBs", "icon": "pending",
                       "detail": f"Also pending: {names}"[:110],
                       "tools": "REG", "status": "pending"})

    b_ready = sum(1 for i in mod_b if i["status"] == "OK")
    b_all_pct = int(b_ready / max(len(mod_b), 1) * 100)
    state["mod_b"] = {"items": mod_b, "pct": b_all_pct, "cls": pct_class(b_all_pct),
                      "rows": "\n".join(item_row(i) for i in mod_b)}

    # === Module C: Bioinformatics ===
    mod_c = [
        {"name": "biopython", "icon": "ok", "detail": "Sequence I/O, BLAST, Entrez, Phylogenetics", "tools": "skill", "status": "OK"},
        {"name": "bioservices", "icon": "ok", "detail": "40+ databases: UniProt, KEGG, ChEMBL, Reactome", "tools": "skill", "status": "OK"},
        {"name": "scanpy + single-cell-rna-qc", "icon": "ok", "detail": "单细胞 QC / 聚类 / 差异表达（scverse）", "tools": "skill", "status": "OK"},
        {"name": "anndata", "icon": "ok", "detail": "h5ad 注释矩阵读写与互操作", "tools": "skill", "status": "OK"},
        {"name": "deeptools", "icon": "ok", "detail": "BAM→bigWig, TSS profile, ChIP/ATAC 可视化", "tools": "skill", "status": "OK"},
        {"name": "rdkit", "icon": "ok", "detail": "Cheminformatics: 描述符/指纹/子结构/构象", "tools": "skill", "status": "OK"},
        {"name": "pathway-enrichment", "icon": "ok", "detail": "GO / KEGG / Reactome ORA + GSEA", "tools": "skill", "status": "OK"},
        {"name": "gget", "icon": "ok", "detail": "Quick bio DB lookups: AlphaFold, BLAST, Enrichr", "tools": "skill", "status": "OK"},
        {"name": "sequence-analysis / protein-analysis", "icon": "ok", "detail": "序列类型检测/比对/kmer；蛋白统计与突变（UniProt 溯源）", "tools": "skill", "status": "OK"},
    ]
    state["mod_c"] = {"items": mod_c, "pct": 100, "cls": "pct-100",
                      "rows": "\n".join(item_row(i) for i in mod_c)}

    # === Module D: Statistics ===
    r_pkgs = check_r_packages()
    py_pkgs = check_python_stats()
    mod_d = []
    key_pkgs = ["metafor", "netmeta", "survey", "lme4", "survival", "mice", "MatchIt", "pROC", "EValue", "forestplot"]
    for pkg in key_pkgs:
        v = r_pkgs.get(pkg, "")
        ok = v and v != "MISSING"
        mod_d.append({"name": pkg, "icon": "ok" if ok else "down",
                       "detail": v.lstrip("v") if ok else "not installed",
                       "tools": "R", "status": "OK" if ok else "DOWN"})

    mod_d.append({"name": "ggplot2 + tidyverse", "icon": "ok",
                   "detail": "Full visualization stack (dplyr, tidyr, stringr, purrr)", "tools": "R", "status": "OK"})

    # Python stats stack from venv
    py_ok = sum(1 for v in py_pkgs.values() if v and v != "MISSING")
    py_total = max(len(py_pkgs), 1)
    if py_ok >= py_total:
        mod_d.append({"name": "Python stats stack", "icon": "ok",
                       "detail": f"~/ddj/venvs/ds-stats — {py_ok}/{py_total} packages ready (pandas, numpy, scipy, statsmodels, sklearn, pymc...)",
                       "tools": "PY", "status": "OK"})
    elif py_ok > 0:
        mod_d.append({"name": "Python stats stack", "icon": "warn",
                       "detail": f"~/ddj/venvs/ds-stats — {py_ok}/{py_total} packages (some missing)",
                       "tools": "PY", "status": "OK"})
    else:
        mod_d.append({"name": "Python stats stack", "icon": "down",
                       "detail": "pandas / numpy / scipy / statsmodels NOT installed (optional)",
                       "tools": "PY", "status": "DOWN"})

    # Scientific Visualization stack (scientific-visualization skill)
    plot_py, plot_r = check_plot_stack()
    plot_all = {**plot_py, **plot_r}
    plot_total = max(len(plot_all), 1)
    plot_ready = sum(1 for v in plot_all.values() if v and v != "MISSING")
    plot_missing = [k for k, v in plot_all.items() if not v or v == "MISSING"]
    if plot_ready >= plot_total:
        mod_d.append({"name": "Scientific Visualization", "icon": "ok",
                       "detail": "Publication plots ready: PY scienceplots/statannotations/upsetplot/pycirclize + R EnhancedVolcano/PRISMA2020/forestploter/ComplexHeatmap",
                       "tools": "PY+R", "status": "OK"})
    elif plot_ready > 0:
        mod_d.append({"name": "Scientific Visualization", "icon": "warn",
                       "detail": f"{plot_ready}/{plot_total} plot packages ready — missing: {', '.join(plot_missing)[:60]}",
                       "tools": "PY+R", "status": "OK"})
    else:
        mod_d.append({"name": "Scientific Visualization", "icon": "down",
                       "detail": "plot packages missing — pip install scienceplots upsetplot statannotations pycirclize; R: BiocManager::install(...)",
                       "tools": "PY+R", "status": "DOWN"})

    mod_d.append({"name": "R MCP pipeline", "icon": "ok",
                   "detail": "Rscript via mcp__r-runner__run_process", "tools": "MCP", "status": "OK"})

    d_ok = sum(1 for i in mod_d if i["status"] == "OK")
    d_pct = int(d_ok / len(mod_d) * 100) if mod_d else 100
    state["mod_d"] = {"items": mod_d, "pct": d_pct, "cls": pct_class(d_pct),
                      "rows": "\n".join(item_row(i) for i in mod_d)}

    # === Module E: Writing & Output ===
    mod_e = [
        {"name": "scientific-writing", "icon": "ok", "detail": "手稿/摘要/cover letter（IMRAD + 报告规范）", "tools": "skill", "status": "OK"},
        {"name": "humanizer", "icon": "ok", "detail": "润色 / 去 AI 味（不动数字、引用与不确定性强度）", "tools": "skill", "status": "OK"},
        {"name": "scientific-visualization", "icon": "ok", "detail": "出版图：forest/volcano/heatmap/PRISMA（统计见 Module D）", "tools": "skill", "status": "OK"},
        {"name": "venue-templates", "icon": "ok", "detail": "期刊/会议 LaTeX 模板与投稿格式要求", "tools": "skill", "status": "OK"},
        {"name": "office-docx / office-xlsx / office-pptx", "icon": "ok", "detail": "Word / Excel / PowerPoint 读写与校验（DSH 内置）", "tools": "skill", "status": "OK"},
        {"name": "office-export-pdf", "icon": "ok", "detail": "Office 文档导出 PDF（LibreOffice Kit）", "tools": "skill", "status": "OK"},
        {"name": "ego-browser (ego lite)", "icon": "ok", "detail": "期刊投稿页 / 下载页 / Cloudflare 站点（需完成 ego lite onboarding）", "tools": "MCP", "status": "OK"},
    ]
    state["mod_e"] = {"items": mod_e, "pct": 100, "cls": "pct-100",
                      "rows": "\n".join(item_row(i) for i in mod_e)}

    # === Module F: Project Progress (auto-detect workspace) ===
    mod_f = check_project_progress()
    f_ok = sum(1 for i in mod_f if i["status"] == "OK")
    f_total = len(mod_f)
    f_pct = int(f_ok / max(f_total, 1) * 100)
    state["mod_f"] = {"items": mod_f, "pct": f_pct, "cls": pct_class(f_pct),
                      "rows": "\n".join(item_row(i) for i in mod_f)}

    # === Aggregate stats ===
    state["mcp_total"] = sum(1 for i in mod_a if i["status"] == "OK")
    state["mcp_tools"] = sum(int(i.get("tools", 0)) for i in mod_a if i["status"] == "OK" and i.get("tools", "").isdigit())
    state["r_pkg_ok"] = sum(1 for v in r_pkgs.values() if v and v != "MISSING")
    state["r_pkg_total"] = len(r_pkgs)
    state["db_ready"] = sum(1 for i in mod_b if i["status"] == "OK")
    state["db_total"] = len(mod_b)
    state["host"] = HOST
    state["port"] = str(PORT)

    STATE.clear(); STATE.update(state)
    ddj_state.STARTUP_TIME = time.strftime("%Y-%m-%d %H:%M:%S")
    ddj_state.STARTUP_COMPLETE = True
    record_activity("叮咚鸡启动完成", "SYS", f"A:{a_pct}% B:{b_all_pct}% D:{d_pct}% F:{f_pct}%")
    # Immediately fetch DeepSeek balance after check (don't wait for 60s timer)
    fetch_deepseek_balance()
    print(f"[self-check] A:{a_pct}% B:{b_all_pct}% C:100% D:{d_pct}% E:100% F:{f_pct}% | "
          f"MCP:{state['mcp_total']}/{len(mod_a)} R:{state['r_pkg_ok']}/{state['r_pkg_total']} "
          f"DB:{state['db_ready']}/{state['db_total']} Keys:{state['keys_loaded']} "
          f"DS:{STATE.get('deepseek_balance',{}).get('amount','?')} Proj:{f_total}")
    return state



def _health_warnings(s):
    """Generate warning banner HTML for modules below 70% health."""
    mods = [
        ("A", "文献检索", "Literature Search", s.get("mod_a", {}).get("pct", 0)),
        ("B", "公共健康数据", "Public Health Data", s.get("mod_b", {}).get("pct", 0)),
        ("C", "生物信息学", "Bioinformatics", 100),
        ("D", "统计引擎", "Statistical Engine", s.get("mod_d", {}).get("pct", 0)),
        ("E", "写作与输出", "Writing & Output", 100),
        ("F", "项目进度", "Project Progress", s.get("mod_f", {}).get("pct", 100)),
    ]
    unhealthy = [(mid, zh, en, pct) for mid, zh, en, pct in mods if pct < 70]
    if not unhealthy:
        return ""
    lines = ['<div class="health-warn-banner">',
             '<span class="hw-icon">⚠️</span> ',
             '<span>以下模块健康度低于70%：</span>']
    for mid, zh, en, pct in unhealthy:
        cls = "hw-critical" if pct < 40 else "hw-warn"
        lines.append(f'<span class="{cls}">{mid}·{zh} {pct}%</span>')
    lines.append('</div>')
    return "".join(lines)



def _activity_log_rows():
    """Generate HTML rows for the activity log panel."""
    if not ACTIVITY_LOG:
        return '<div class="act-item"><span class="act-time">—</span><span class="act-msg">暂无活动记录。开始一项研究任务后，操作将自动记录在此。</span></div>'
    rows = []
    for entry in ACTIVITY_LOG[:20]:
        entry = {key: escape_html(str(value)) for key, value in entry.items()}
        mod_badge = f'<span class="act-mod">[{entry["module"]}]</span>' if entry.get("module") else ""
        rows.append(
            f'<div class="act-item">'
            f'<span class="act-time">{entry["time"]}</span>'
            f'{mod_badge}'
            f'<span class="act-action">{entry["action"]}</span>'
            f'<span class="act-detail">{entry["detail"]}</span>'
            f'</div>'
        )
    return "\n".join(rows)




def api_status():
    return public_state_snapshot()



def api_modules():
    return {mid: {"name": m["name"], "percentage": m["pct"], "n_items": len(m["items"])}
            for mid, m in STATE.get("modules_dict", {}).items()} if "modules_dict" in STATE else {
        "A": {"name": "Literature Search", "percentage": STATE.get("mod_a", {}).get("pct", 0)},
        "B": {"name": "Public Health Data", "percentage": STATE.get("mod_b", {}).get("pct", 0)},
        "C": {"name": "Bioinformatics & Genomics", "percentage": 100},
        "D": {"name": "Statistical Engine", "percentage": STATE.get("mod_d", {}).get("pct", 0)},
        "E": {"name": "Writing & Output", "percentage": 100},
    }
