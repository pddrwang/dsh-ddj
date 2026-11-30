#!/usr/bin/env python3.12
"""多模态 MRI 影像组学域：模式开关、数据清单、质控与本地特征提取。

患者影像只在本地扫描和处理；本模块不调用任何线上模型。
首版目录契约：
  原始数据/imaging/MRI/<T1|T1CE|T2|FLAIR|DWI|ADC|DCE>/<case>.nii[.gz]
  原始数据/imaging/masks/<modality>/<case>.nii[.gz]
  原始数据/imaging/clinical/labels.csv
也接受同目录下的 DICOM 序列，但特征提取前需转换为 NIfTI。
"""

import csv
import glob
import json
import os
import subprocess
import time

from ddj_common import atomic_write_json, atomic_write_text

MODALITIES = [
    {"id": "T1", "label": "T1加权", "note": "结构序列"},
    {"id": "T1CE", "label": "T1增强", "note": "对比增强结构序列"},
    {"id": "T2", "label": "T2加权", "note": "结构序列"},
    {"id": "FLAIR", "label": "FLAIR", "note": "液体衰减反转恢复"},
    {"id": "DWI", "label": "DWI", "note": "扩散加权；强度需按协议处理"},
    {"id": "ADC", "label": "ADC", "note": "表观扩散系数图"},
    {"id": "DCE", "label": "DCE", "note": "动态对比增强"},
]
MODALITY_IDS = [item["id"] for item in MODALITIES]
RADIOMICS_DIR = os.path.join("工程文件", "radiomics")
IMAGE_ROOT = os.path.join("原始数据", "imaging")
MODE_FILE = os.path.join(RADIOMICS_DIR, "mode.json")
MANIFEST_FILE = os.path.join(RADIOMICS_DIR, "dataset_manifest.json")
FEATURE_FILE = os.path.join("结果文件", "data", "radiomics_features.csv")
FEATURE_CONFIG = os.path.join(RADIOMICS_DIR, "feature_config.yaml")
WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "radiomics_worker.py")
RADIOMICS_PY = os.path.join(os.path.expanduser("~"), "ddj", "venvs", "radiomics", "bin", "python")


def _json(path, default):
    try:
        with open(path, encoding="utf-8") as handle:
            value = json.load(handle)
        return value if isinstance(value, dict) else default
    except Exception:
        return default


def _files(root, modalities):
    out = []
    for modality in modalities:
        pattern = os.path.join(root, modality, "**", "*")
        for path in glob.glob(pattern, recursive=True):
            if os.path.isfile(path) and path.lower().endswith((".nii", ".nii.gz", ".dcm")):
                out.append(path)
    return sorted(out)


def _case_id(path, root, modalities):
    rel = os.path.relpath(path, root)
    parts = rel.split(os.sep)
    name = os.path.basename(path)
    for suffix in (".nii.gz", ".nii", ".dcm"):
        if name.lower().endswith(suffix):
            name = name[:-len(suffix)]
            break
    if len(parts) > 2 and parts[0] in modalities:
        return parts[1] if os.path.isdir(path) or len(parts) > 2 else name
    return name


def _label_cases(ws):
    path = os.path.join(ws, IMAGE_ROOT, "clinical", "labels.csv")
    if not os.path.isfile(path):
        return [], ["缺少原始数据/imaging/clinical/labels.csv"]
    try:
        with open(path, encoding="utf-8-sig", newline="") as handle:
            rows = list(csv.DictReader(handle))
    except Exception as error:
        return [], ["临床标签表无法读取：%s" % str(error)[:120]]
    column = next((key for key in (rows[0].keys() if rows else []) if key.lower() in ("case_id", "patient_id", "subject_id")), "")
    if not column:
        return [], ["labels.csv 需要 case_id、patient_id 或 subject_id 列"]
    return [str(row.get(column) or "").strip() for row in rows if str(row.get(column) or "").strip()], []


def _mask_map(ws):
    root = os.path.join(ws, IMAGE_ROOT, "masks")
    out = {}
    for path in glob.glob(os.path.join(root, "**", "*"), recursive=True):
        if not os.path.isfile(path) or not path.lower().endswith((".nii", ".nii.gz")):
            continue
        rel = os.path.relpath(path, root).split(os.sep)
        name = os.path.basename(path)
        for suffix in (".nii.gz", ".nii"):
            if name.lower().endswith(suffix):
                name = name[:-len(suffix)]
                break
        if len(rel) >= 2 and rel[0] in MODALITY_IDS:
            modality, case = rel[0], name
        elif "__" in name:
            case, modality = name.split("__", 1)
        else:
            case, modality = name, "ANY"
        out[(case, modality)] = path
    return out


def radiomics_dependencies():
    if not os.path.isfile(RADIOMICS_PY):
        return {"ok": False, "python": RADIOMICS_PY, "missing": ["radiomics venv"]}
    try:
        proc = subprocess.run(
            [RADIOMICS_PY, "-c", "import radiomics, SimpleITK, pydicom, nibabel; print('ok')"],
            capture_output=True, text=True, timeout=20,
        )
        missing = [] if proc.returncode == 0 else ["radiomics/SimpleITK/pydicom/nibabel"]
        return {"ok": proc.returncode == 0, "python": RADIOMICS_PY, "missing": missing,
                "error": (proc.stderr or "").strip()[:300] if proc.returncode else ""}
    except Exception as error:
        return {"ok": False, "python": RADIOMICS_PY, "missing": ["dependency probe"], "error": str(error)[:300]}


def radiomics_scan(workspace):
    ws = os.path.abspath(workspace)
    root = os.path.join(ws, IMAGE_ROOT, "MRI")
    files = _files(root, MODALITY_IDS)
    masks = _mask_map(ws)
    label_ids, issues = _label_cases(ws)
    images = {}
    for path in files:
        rel = os.path.relpath(path, root).split(os.sep)
        modality = rel[0] if rel and rel[0] in MODALITY_IDS else ""
        if not modality:
            continue
        case = rel[1] if len(rel) > 2 and os.path.isdir(os.path.join(root, *rel[:-1])) else _case_id(path, root, MODALITY_IDS)
        if len(rel) > 2:
            case = rel[1]
        images.setdefault(case, {}).setdefault(modality, []).append(path)
    case_ids = sorted(set(label_ids) | set(images) | {case for case, _ in masks})
    cases = []
    for case in case_ids:
        modalities = {}
        for modality in MODALITY_IDS:
            paths = images.get(case, {}).get(modality, [])
            mask = masks.get((case, modality)) or masks.get((case, "ANY"))
            modalities[modality] = {
                "image_count": len(paths),
                "mask": mask or "",
                "ready": bool(paths and mask),
                "images": paths[:8],
            }
        missing = [m for m in MODALITY_IDS if not modalities[m]["ready"]]
        cases.append({"case_id": case, "modalities": modalities, "missing": missing,
                      "ready": not missing and case in label_ids})
    report = {
        "ok": bool(cases),
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "root": os.path.join(ws, IMAGE_ROOT),
        "labels_present": bool(label_ids),
        "case_count": len(cases),
        "complete_case_count": sum(1 for case in cases if case["ready"]),
        "modalities": MODALITIES,
        "cases": cases,
        "issues": issues,
        "dependencies": radiomics_dependencies(),
    }
    os.makedirs(os.path.join(ws, RADIOMICS_DIR), exist_ok=True)
    qc_path = os.path.join(ws, "结果文件", "tables", "radiomics_qc.csv")
    os.makedirs(os.path.dirname(qc_path), exist_ok=True)
    with open(qc_path, "w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=["case_id", "modality", "image_count", "mask_present", "ready"])
        writer.writeheader()
        for case in cases:
            for modality, item in case["modalities"].items():
                writer.writerow({"case_id": case["case_id"], "modality": modality,
                                 "image_count": item["image_count"],
                                 "mask_present": bool(item["mask"]), "ready": item["ready"]})
    report["qc_path"] = qc_path
    atomic_write_json(os.path.join(ws, MANIFEST_FILE), report)
    return report


def radiomics_status(workspace, scan=False):
    ws = os.path.abspath(workspace)
    mode = _json(os.path.join(ws, MODE_FILE), {"enabled": False})
    manifest = _json(os.path.join(ws, MANIFEST_FILE), {})
    if scan or not manifest:
        manifest = radiomics_scan(ws) if os.path.isdir(os.path.join(ws, IMAGE_ROOT)) else {
            "ok": False, "case_count": 0, "complete_case_count": 0, "cases": [],
            "issues": ["尚未建立原始数据/imaging 数据目录"], "modalities": MODALITIES,
            "dependencies": radiomics_dependencies(),
        }
    return {"ok": True, "enabled": bool(mode.get("enabled")), "mode": mode,
            "manifest": manifest, "feature_file": os.path.join(ws, FEATURE_FILE),
            "feature_file_exists": os.path.isfile(os.path.join(ws, FEATURE_FILE))}


def radiomics_set_mode(workspace, enabled):
    ws = os.path.abspath(workspace)
    os.makedirs(os.path.join(ws, RADIOMICS_DIR), exist_ok=True)
    mode = {"enabled": bool(enabled), "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S")}
    result = {"ok": True, "enabled": bool(enabled), "mode": mode, "pipeline": None}
    if enabled:
        from ddj_pipeline import pipeline_create, pipeline_load, pipeline_set_scenario
        state = pipeline_load(ws)
        if not state:
            created = pipeline_create(ws, "多模态 MRI 影像组学诊断与预后研究", None, "radiomics_mri", None, False)
            result.update(created)
            result["pipeline"] = pipeline_load(ws)
        elif state.get("scenario") == "radiomics_mri":
            result["pipeline"] = state
        elif any(step.get("status") == "done" for step in state.get("steps", [])):
            result.update({"ok": False, "error": "pipeline_has_progress",
                           "message": "当前管线已有完成步骤，不能静默切换。请新建影像组学项目或先重置管线。"})
        else:
            switched = pipeline_set_scenario(ws, "radiomics_mri", True, None)
            result["pipeline"] = pipeline_load(ws) if switched.get("ok") else None
            if not switched.get("ok"):
                result.update({"ok": False, "error": switched.get("error"), "message": switched.get("message")})
    atomic_write_json(os.path.join(ws, MODE_FILE), mode if result.get("ok") else {"enabled": False, "updated_at": time.strftime("%Y-%m-%dT%H:%M:%S")})
    return result


def radiomics_extract(workspace, force=False):
    ws = os.path.abspath(workspace)
    status = radiomics_status(ws, scan=True)
    dependencies = status.get("manifest", {}).get("dependencies", {})
    if not dependencies.get("ok"):
        return {"ok": False, "error": "radiomics_dependencies_missing",
                "message": "影像组学运行环境未就绪，请安装 radiomics venv 依赖。",
                "dependencies": dependencies}
    jobs = []
    for case in status["manifest"].get("cases", []):
        for modality, item in case.get("modalities", {}).items():
            image = next((path for path in item.get("images", []) if path.lower().endswith((".nii", ".nii.gz"))), "")
            image_kind = "nifti" if image else ""
            if not image:
                image = next((path for path in item.get("images", []) if path.lower().endswith(".dcm")), "")
                image_kind = "dicom" if image else ""
            mask = item.get("mask", "")
            if image and image_kind and mask and mask.lower().endswith((".nii", ".nii.gz")):
                jobs.append({"case_id": case["case_id"], "modality": modality,
                             "image": os.path.relpath(image, ws), "image_kind": image_kind,
                             "mask": os.path.relpath(mask, ws)})
    if not jobs:
        return {"ok": False, "error": "no_ready_nifti_cases",
                "message": "没有可提取的图像-掩膜配对。DICOM 请先转换为 NIfTI；掩膜需与图像配对。"}
    out = os.path.join(ws, FEATURE_FILE)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    config_path = os.path.join(ws, FEATURE_CONFIG)
    os.makedirs(os.path.dirname(config_path), exist_ok=True)
    atomic_write_text(config_path, """# DDJ multimodal MRI radiomics extraction profile v1
software: PyRadiomics 3.0.1
binWidth: 25
resampledPixelSpacing: [1, 1, 1]
interpolator: sitkBSpline
normalize: true
correctMask: true
imageTypes:
  - Original
  - Wavelet
sequences: [T1, T1CE, T2, FLAIR, DWI, ADC, DCE]
""")
    job_path = os.path.join(ws, RADIOMICS_DIR, "extraction_jobs.json")
    atomic_write_json(job_path, {"workspace": ws, "jobs": jobs, "output": out, "config": config_path, "force": bool(force)})
    try:
        proc = subprocess.run([RADIOMICS_PY, WORKER, job_path], capture_output=True, text=True, timeout=3600)
    except Exception as error:
        return {"ok": False, "error": "extraction_failed", "message": str(error)[:300]}
    payload = {}
    try:
        payload = json.loads((proc.stdout or "").strip().splitlines()[-1])
    except Exception:
        payload = {"ok": proc.returncode == 0, "stdout": (proc.stdout or "")[-1000:], "stderr": (proc.stderr or "")[-1000:]}
    payload["exit_code"] = proc.returncode
    payload["output"] = out
    payload["job_count"] = len(jobs)
    return payload


def radiomics_advance_gate(workspace, step_id):
    """Content-aware gate for radiomics steps; existence-only checks are insufficient."""
    ws = os.path.abspath(workspace)
    if step_id == "radiomics_inventory":
        manifest = _json(os.path.join(ws, MANIFEST_FILE), {})
        missing = []
        if not manifest.get("labels_present"):
            missing.append("临床标签表未完成登记")
        if int(manifest.get("case_count") or 0) <= 0:
            missing.append("影像清单中没有病例")
        return {"ok": not missing, "missing": missing}
    if step_id == "mri_qc":
        qc = os.path.join(ws, "结果文件", "tables", "radiomics_qc.csv")
        rows = 0
        try:
            with open(qc, encoding="utf-8") as handle:
                rows = max(0, sum(1 for _ in csv.DictReader(handle)))
        except Exception:
            rows = 0
        return {"ok": rows > 0, "missing": [] if rows else ["MRI质控表没有可用记录"]}
    if step_id == "feature_extraction":
        path = os.path.join(ws, FEATURE_FILE)
        rows = 0
        try:
            with open(path, encoding="utf-8") as handle:
                rows = max(0, sum(1 for _ in csv.DictReader(handle)))
        except Exception:
            rows = 0
        return {"ok": rows > 0, "missing": [] if rows else ["影像组学特征表没有数据行"]}
    return {"ok": True, "missing": []}
