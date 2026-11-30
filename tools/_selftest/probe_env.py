#!/usr/bin/env python3
"""mcp-bridge.mjs 自检探针：打印解释器信息与若干环境变量的存在性（只打印布尔/长度，绝不打印值）。"""
import json, os, sys

WATCH = ["ELSEVIER_API_KEY", "WOS_API_KEY", "AI4SCHOLAR_API_KEY", "DEEPSEEK_API_KEY",
         "OPENGWAS_JWT", "IPUMS_API_KEY", "VSCE_PAT", "DDJ_SELFTEST_EXTRA"]

report = {
    "ok": True,
    "executable": sys.executable,
    "python_version": "%d.%d.%d" % sys.version_info[:3],
    "argv": sys.argv[1:],
    "env_present": {name: (name in os.environ) for name in WATCH},
    "env_len": {name: len(os.environ[name]) for name in WATCH if name in os.environ},
}
print(json.dumps(report, ensure_ascii=False))
