#!/usr/bin/env python3
"""
ddj_plot_check.py — 叮咚鸡科研绘图模块健康检查（scientific-visualization）

检查 Python（~/ddj/venvs/ds-stats）与 R 两套绘图栈的包版本；
--render 时额外渲染全套验证样例图，确认整栈可出图。

用法:
  python3 ~/ddj/tools/ddj_plot_check.py              # 版本检查
  python3 ~/ddj/tools/ddj_plot_check.py --render     # 版本检查 + 渲染样例到系统临时目录
  python3 ~/ddj/tools/ddj_plot_check.py --render --out <DIR> --json
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.environ.get("DDJ_ROOT") or os.path.expanduser("~/ddj")
PY_CANDIDATES = [
    os.path.join(ROOT, "venvs", "ds-stats", "Scripts", "python.exe"),
    os.path.join(ROOT, "venvs", "ds-stats", "bin", "python"),
    os.path.join(ROOT, "venvs", "ds-stats", "bin", "python3"),
]
PY = next((path for path in PY_CANDIDATES if os.path.isfile(path)), PY_CANDIDATES[0])
RS = shutil.which("Rscript") or ("Rscript.exe" if os.name == "nt" else "/usr/local/bin/Rscript")
PY_PKGS = ["matplotlib", "seaborn", "plotly", "scienceplots", "statannotations",
           "upsetplot", "pycirclize", "lifelines"]
R_PKGS = ["ggplot2", "ggpubr", "patchwork", "cowplot", "ggsci", "forestplot",
          "forestploter", "metafor", "pheatmap", "ComplexHeatmap", "survminer",
          "EnhancedVolcano", "PRISMA2020", "ggVennDiagram", "qqman", "circlize"]


def run(cmd, timeout=120):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return p.stdout
    except Exception as e:
        return f"ERROR: {e}"


def check_py():
    script = tempfile.NamedTemporaryFile(mode="w", suffix=".py", delete=False)
    script.write("import importlib, importlib.metadata\n"
                 + "".join(f"try:\n m=importlib.import_module('{p}')\n"
                           f" v=getattr(m,'__version__',None)\n"
                           f" if v is None: v=importlib.metadata.version('{p}')\n"
                           f" print('{p}:'+v)\n"
                           "except Exception: print(f'{p}:MISSING')\n"
                           for p in PY_PKGS))
    script.close()
    out = run([PY, script.name])
    os.unlink(script.name)
    res = {}
    for line in out.splitlines():
        if ":" in line:
            k, _, v = line.partition(":")
            res[k.strip()] = v.strip()
    return res


def check_r():
    r_script = os.path.expanduser("~/ddj/tools/r_plot_check.R")
    out = run([RS, r_script])
    res = {}
    for line in out.splitlines():
        if ":" in line and not line.startswith("Warning") and not line.startswith("In "):
            k, _, v = line.partition(":")
            if k.strip() in R_PKGS:
                res[k.strip()] = v.strip()
    return res


def render(out_dir):
    ok = {"py": [], "r": []}
    py_script = os.path.expanduser("~/ddj/skills/scientific-visualization/scripts/render_samples.py")
    out = run([PY, py_script, "--out", out_dir], timeout=300)
    for line in out.splitlines():
        if "[OK]" in line:
            ok["py"].append(line.split()[1].rstrip(":"))
    r_script = os.path.expanduser("~/ddj/tools/r_plot_check.R")
    out = run([RS, r_script, out_dir], timeout=300)
    for line in out.splitlines():
        if line.startswith("RENDER_OK:"):
            ok["r"] = [x.strip() for x in line.split(":", 1)[1].split(",") if x.strip()]
    return ok


def main():
    ap = argparse.ArgumentParser(description="叮咚鸡科研绘图模块体检")
    ap.add_argument("--render", action="store_true", help="同时渲染全套验证样例图")
    ap.add_argument("--out", default=os.path.join(tempfile.gettempdir(), "ddj_plot_samples"), help="样例图输出目录")
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    args = ap.parse_args()

    py = check_py()
    r = check_r()
    if args.render:
        rendered = render(args.out)
    else:
        rendered = {"py": [], "r": []}

    py_missing = [k for k, v in py.items() if v == "MISSING"]
    r_missing = [k for k, v in r.items() if v == "MISSING"]
    status = "OK" if not py_missing and not r_missing else "DOWN"
    summary = {
        "status": status,
        "python": py,
        "r": r,
        "rendered_samples": rendered,
        "sample_dir": args.out if args.render else None,
    }
    if args.json:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0 if status == "OK" else 1

    print(f"=== 叮咚鸡科研绘图模块体检 [{status}] ===")
    print("\n[Python] ~/ddj/venvs/ds-stats")
    for k in PY_PKGS:
        v = py.get(k, "MISSING")
        print(f"  [{'OK' if v != 'MISSING' else 'DOWN':4}] {k}: {v}")
    print("\n[R] /usr/local/bin/Rscript")
    for k in R_PKGS:
        v = r.get(k, "MISSING")
        print(f"  [{'OK' if v != 'MISSING' else 'DOWN':4}] {k}: {v}")
    if args.render:
        print(f"\n[渲染样例] {args.out}")
        for k in ("py", "r"):
            for name in rendered[k]:
                print(f"  [OK] {k}: {name}")
    if py_missing:
        print(f"\n[建议] 补装 Python: {PY} -m pip install {' '.join(py_missing)}")
    if r_missing:
        quoted = ", ".join('"%s"' % x for x in r_missing)
        print(f"\n[建议] 补装 R: Rscript -e 'install.packages(c({quoted}), repos=\"https://cloud.r-project.org\")'")
    return 0 if status == "OK" else 1


if __name__ == "__main__":
    sys.exit(main())
