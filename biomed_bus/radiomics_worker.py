#!/usr/bin/env python3.12
"""Local PyRadiomics worker. Reads image/mask pairs from a JSON job file."""

import csv
import hashlib
import json
import os
import sys

import radiomics
import SimpleITK as sitk
from radiomics import featureextractor


def main():
    with open(sys.argv[1], encoding="utf-8") as handle:
        payload = json.load(handle)
    output = payload["output"]
    workspace = payload["workspace"]
    with open(payload["config"], "rb") as handle:
        config_sha256 = hashlib.sha256(handle.read()).hexdigest()
    os.makedirs(os.path.dirname(output), exist_ok=True)
    rows = []
    errors = []
    extractor = featureextractor.RadiomicsFeatureExtractor(
        binWidth=25,
        resampledPixelSpacing=[1, 1, 1],
        interpolator="sitkBSpline",
        normalize=True,
        correctMask=True,
    )
    extractor.enableImageTypes(Original={}, Wavelet={})
    for job in payload.get("jobs", []):
        try:
            image_path = os.path.join(workspace, job["image"])
            if job.get("image_kind") == "dicom":
                series_dir = os.path.dirname(image_path)
                reader = sitk.ImageSeriesReader()
                series_ids = reader.GetGDCMSeriesIDs(series_dir) or [""]
                files = reader.GetGDCMSeriesFileNames(series_dir, series_ids[0])
                if not files:
                    raise RuntimeError("DICOM 目录没有可读取的序列")
                reader.SetFileNames(files)
                converted_dir = os.path.join(workspace, "工程文件", "radiomics", "converted")
                os.makedirs(converted_dir, exist_ok=True)
                converted = os.path.join(converted_dir, f"{job['case_id']}__{job['modality']}.nii.gz")
                sitk.WriteImage(reader.Execute(), converted)
                image_path = converted
            result = extractor.execute(image_path, os.path.join(workspace, job["mask"]))
            row = {"case_id": job["case_id"], "modality": job["modality"],
                   "image": os.path.relpath(image_path, workspace), "mask": job["mask"],
                   "software_version": radiomics.__version__, "config_sha256": config_sha256}
            for key, value in result.items():
                if key.startswith("diagnostics_"):
                    continue
                try:
                    row[key] = float(value)
                except Exception:
                    continue
            rows.append(row)
        except Exception as error:
            errors.append({"case_id": job["case_id"], "modality": job["modality"], "error": str(error)[:240]})
    columns = sorted({key for row in rows for key in row})
    with open(output, "w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns)
        writer.writeheader()
        writer.writerows(rows)
    print(json.dumps({"ok": bool(rows) and not errors, "rows": len(rows), "errors": errors}))


if __name__ == "__main__":
    main()
