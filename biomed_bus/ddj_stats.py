#!/usr/bin/env python3.12
"""叮咚鸡后端 · 统计报告域：CSV → ds-stats venv 描述统计 Markdown。"""

import json
import os
import subprocess
import time

from ddj_common import atomic_write_text as _atomic_write_text, venv_python


def stats_report(ws):
    """P5 #18：扫描 结果文件/data|tables 下 CSV，用 ds-stats venv 生成描述统计报告 md。"""
    import glob as _g
    csvs = sorted(_g.glob(os.path.join(ws, "结果文件", "data", "*.csv")) +
                  _g.glob(os.path.join(ws, "结果文件", "tables", "*.csv")))
    if not csvs:
        return {"ok": False, "msg": "结果文件/data 或 tables 下没有 CSV"}
    py = venv_python("ds-stats")
    if not py:
        return {"ok": False, "msg": "统计环境未安装：缺少 venvs/ds-stats（Windows 路径为 Scripts/python.exe）"}
    script = r'''
import sys, csv, json, os
paths = sys.argv[1:]
out = []
MAX_ROWS = 5000
for p in paths:
    rows, fieldnames, total_rows = [], [], 0
    try:
        with open(p, encoding="utf-8-sig", errors="replace") as f:
            rd = csv.DictReader(f)
            fieldnames = rd.fieldnames or []
            for r in rd:
                total_rows += 1
                if len(rows) < MAX_ROWS:
                    rows.append(r)
    except Exception as e:
        out.append({"file": os.path.basename(p), "error": str(e)})
        continue
    if not rows or not fieldnames:
        out.append({"file": os.path.basename(p), "error": "无数据行"})
        continue
    summary = {"file": os.path.basename(p), "n_rows_total": total_rows,
               "n_rows_sampled": len(rows), "truncated": total_rows > len(rows), "columns": {}}
    for col in fieldnames:
        vals = []
        for r in rows:
            v = r.get(col)
            if v is None or str(v).strip() == "":
                continue
            try:
                vals.append(float(v))
            except ValueError:
                pass
        if vals:
            vals.sort()
            n = len(vals)
            mean = sum(vals) / n
            med = vals[n // 2] if n % 2 else (vals[n // 2 - 1] + vals[n // 2]) / 2
            var = sum((x - mean) ** 2 for x in vals) / (n - 1) if n > 1 else 0.0
            summary["columns"][col] = {"n": n, "mean": round(mean, 4), "median": round(med, 4),
                                       "std": round(var ** 0.5, 4), "min": round(vals[0], 4), "max": round(vals[-1], 4)}
    out.append(summary)
print(json.dumps(out))
'''
    try:
        cp = subprocess.run([py, "-c", script] + csvs, capture_output=True, text=True, timeout=120)
        data = json.loads(cp.stdout or "[]")
        if cp.returncode != 0 or not isinstance(data, list) or not any(isinstance(item, dict) and item.get('columns') for item in data):
            return {'ok': False, 'msg': '统计执行失败或没有可用数值列，未生成成功报告'}
    except Exception as e:
        return {"ok": False, "msg": str(e)[:200]}
    lines = ["# 📊 统计报告", "", "> 由叮咚鸡自动生成：{}".format(time.strftime("%Y-%m-%d %H:%M")), ""]
    for d in data:
        if "error" in d:
            lines += ["## {}".format(d["file"]), "- ⚠️ {}".format(d["error"]), ""]
            continue
        scope = "（仅前 {} 行样本；请在正式分析前运行完整统计流程）".format(d["n_rows_sampled"]) if d.get("truncated") else "（完整数据）"
        lines += ["## {}".format(d["file"]), "- 行数：{}；统计基于 {} 行 {}".format(d["n_rows_total"], d["n_rows_sampled"], scope), "",
                  "| 列 | n | mean | median | std | min | max |", "|---|---|---|---|---|---|---|"]
        for col, s in d["columns"].items():
            lines.append("| {} | {} | {} | {} | {} | {} | {} |".format(col, s["n"], s["mean"], s["median"], s["std"], s["min"], s["max"]))
        lines.append("")
    md = "\n".join(lines)
    out_p = os.path.join(ws, "结果文件", "tables", "stats_report.md")
    os.makedirs(os.path.dirname(out_p), exist_ok=True)
    _atomic_write_text(out_p, md)
    return {"ok": True, "path": out_p, "files": [d.get("file") for d in data], "preview": md[:800]}
