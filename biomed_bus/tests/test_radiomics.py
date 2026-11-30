#!/usr/bin/env python3.12
"""Synthetic regression for multimodal MRI radiomics inventory and mode switch."""

import json
import os
import tempfile
import unittest

import ddj_radiomics
from ddj_pipeline import pipeline_load


class RadiomicsTests(unittest.TestCase):
    def test_inventory_and_mode_switch(self):
        with tempfile.TemporaryDirectory() as ws:
            os.makedirs(os.path.join(ws, "工程文件"))
            os.makedirs(os.path.join(ws, "结果文件"))
            labels = os.path.join(ws, "原始数据", "imaging", "clinical")
            os.makedirs(labels)
            with open(os.path.join(labels, "labels.csv"), "w", encoding="utf-8") as handle:
                handle.write("case_id,diagnosis,event,time\ncase01,1,1,12\n")
            for modality in ddj_radiomics.MODALITY_IDS:
                image_dir = os.path.join(ws, "原始数据", "imaging", "MRI", modality)
                mask_dir = os.path.join(ws, "原始数据", "imaging", "masks", modality)
                os.makedirs(image_dir)
                os.makedirs(mask_dir)
                open(os.path.join(image_dir, "case01.nii.gz"), "wb").close()
                open(os.path.join(mask_dir, "case01.nii.gz"), "wb").close()

            report = ddj_radiomics.radiomics_scan(ws)
            self.assertTrue(report["ok"])
            self.assertEqual(report["case_count"], 1)
            self.assertEqual(report["complete_case_count"], 1)
            self.assertEqual(len(report["modalities"]), 7)
            self.assertTrue(os.path.isfile(os.path.join(ws, "工程文件", "radiomics", "dataset_manifest.json")))
            self.assertTrue(ddj_radiomics.radiomics_advance_gate(ws, "radiomics_inventory")["ok"])
            self.assertTrue(ddj_radiomics.radiomics_advance_gate(ws, "mri_qc")["ok"])

            result = ddj_radiomics.radiomics_set_mode(ws, True)
            self.assertTrue(result["ok"])
            state = pipeline_load(ws)
            self.assertEqual(state["scenario"], "radiomics_mri")
            self.assertEqual(len(state["steps"]), 9)
            status = ddj_radiomics.radiomics_status(ws)
            self.assertTrue(status["enabled"])

            disabled = ddj_radiomics.radiomics_set_mode(ws, False)
            self.assertTrue(disabled["ok"])
            self.assertFalse(disabled["enabled"])


if __name__ == "__main__":
    unittest.main()
