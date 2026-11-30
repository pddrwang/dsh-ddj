#!/usr/bin/env python3.12
"""叮咚鸡后端 · 管线控制面域。

场景模板与描述匹配、管线创建、推进（含验收门）、回退/重开/重置/清除、步骤增删改排、计划修正。
依赖 ddj_common/state/store/audit/vision/kb/handoff/conclusions/citations。
"""

import csv
import glob
import json
import os
import time
import uuid
from pathlib import Path

from ddj_common import _PERSISTENCE_LOCK, atomic_write_json as _atomic_write_json
from ddj_state import _pipeline_workspace, record_activity
from ddj_store import append_project_event, pipeline_load, pipeline_save, pipeline_sync_manifest
from ddj_audit import fingerprint_artifact, generate_prisma_data, step_completion_check, validate_reproducibility
from ddj_vision import audit_figures
from ddj_kb import kb_enrich_workspace, kb_regenerate_digest, kb_upsert_entry_body, project_name_for
from ddj_handoff import handoff_refresh_snapshot
from ddj_conclusions import conclusions_audit
from ddj_citations import citation_status


# ── Pipeline API (Claude 自主推进) ─────────────────────────────────

def _artifact_validation_issue(path):
    """Return a concise reason when an artifact exists but is not usable evidence."""
    try:
        if os.path.isdir(path):
            return None if any(True for _ in os.scandir(path)) else "目录为空"
        if not os.path.isfile(path):
            return "不是常规文件"
        if os.path.getsize(path) == 0:
            return "文件为空"
        suffix = Path(path).suffix.lower()
        if suffix == ".csv":
            with open(path, encoding="utf-8-sig", newline="") as fh:
                rows = list(csv.reader(fh))
            if len(rows) < 2 or not any(cell.strip() for cell in rows[0]):
                return "CSV 需要非空表头和至少一行数据"
        elif suffix == ".json":
            with open(path, encoding="utf-8") as fh:
                value = json.load(fh)
            if value in (None, {}, []):
                return "JSON 为空"
        elif suffix == ".ris":
            with open(path, encoding="utf-8", errors="replace") as fh:
                if not any(line.startswith("TY  -") for line in fh):
                    return "RIS 缺少 TY 记录"
        elif suffix in {".md", ".txt"}:
            with open(path, encoding="utf-8", errors="replace") as fh:
                if len("".join(line.strip() for line in fh)) < 10:
                    return "文本内容不足"
    except (OSError, UnicodeError, ValueError, csv.Error, json.JSONDecodeError) as exc:
        return f"不可读取或格式无效：{exc}"
    return None


def _missing_artifacts(ws, step):
    """Validate required artifacts, not just their names or paths.

    A required result is accepted only when it is non-empty and, for formats
    we can inspect safely in the stdlib, structurally plausible.  This keeps
    completion gates useful without pretending to prove scientific validity.
    """
    missing = []
    root = os.path.realpath(ws)
    def scoped_issue(candidate):
        target = os.path.realpath(candidate)
        if target != root and not target.startswith(root + os.sep):
            return "产物超出项目范围"
        return _artifact_validation_issue(candidate)
    for pat in (step or {}).get("required_artifacts") or []:
        if not isinstance(pat, str):
            missing.append("产物路径格式无效")
            continue
        full = os.path.join(ws, pat)
        if pat.endswith("/"):
            issue = scoped_issue(full)
            if issue:
                missing.append(f"{pat}（{issue}）")
        elif any(ch in pat for ch in "*?["):
            candidates = glob.glob(full, recursive=True)
            if not candidates:
                missing.append(pat)
            elif all(scoped_issue(candidate) for candidate in candidates):
                missing.append(f"{pat}（匹配产物均未通过内容验收）")
        else:
            issue = scoped_issue(full)
            if issue:
                missing.append(f"{pat}（{issue}）")
    return missing


# ── 智能体自主创建管线：场景模板 + 描述匹配（curl 可调，与 TS 扩展互补） ──

# 精简版场景模板（关键步骤；完整模板见 TS pipeline.ts SCENARIOS）
SCENARIO_TEMPLATES = {
    "systematic_review": {
        "label": "系统综述与Meta分析 (PRISMA 2020)",
        "steps": [
            {"id": "protocol_registration", "label": "方案注册", "module": "A/E", "allowed": ["PROSPERO/INPLASY 注册", "起草研究方案", "定义 PICO"], "allowed_glob": ["工程文件/A_*", "工程文件/E_*"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "literature_search", "label": "文献检索", "module": "A", "required_artifacts": ["结果文件/literature/literature_library.ris"], "allowed": ["PubMed+Embase+Scopus+WoS+CNKI 检索", "补充库: OpenAlex/EuropePMC/ClinicalTrials/Cochrane", "灰色文献检索", "去重", "导出 RIS"], "allowed_glob": ["工程文件/A_*", "结果文件/literature/**"], "next": "标题摘要筛选", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "screening", "label": "文献筛选", "module": "A", "required_artifacts": ["结果文件/literature/search_log.md", "结果文件/figures/prisma_*.png", "结果文件/figures/prisma_*.pdf"], "allowed": ["标题摘要筛选", "全文筛选", "记录排除原因", "生成 PRISMA 流程图"], "allowed_glob": ["工程文件/A_*", "结果文件/literature/**", "结果文件/figures/**"], "next": "数据提取", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "quality_assessment", "label": "质量评价", "module": "D/E", "required_artifacts": ["结果文件/tables/risk_of_bias.*"], "allowed": ["ROB-2 (RCT) / ROBINS-I (NRS) / QUADAS-2 (诊断)", "生成偏倚风险表"], "allowed_glob": ["工程文件/A_*", "工程文件/D_*", "结果文件/tables/**"], "next": "数据提取", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "data_extraction", "label": "数据提取", "module": "B/D", "required_artifacts": ["结果文件/data/extraction.*", "结果文件/tables/extraction.*"], "allowed": ["标准化提取表", "效应量转换", "双人独立提取核对"], "allowed_glob": ["工程文件/B_*", "工程文件/D_*", "结果文件/tables/**", "结果文件/data/**"], "next": "Meta 分析", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "meta_analysis", "label": "Meta 分析", "module": "D", "required_artifacts": ["结果文件/tables/meta_results.*", "结果文件/figures/forest.*"], "allowed": ["metafor/netmeta 建模", "异质性检验 (I²)", "森林图/漏斗图", "亚组分析", "敏感性分析"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**", "结果文件/figures/**"], "next": "报告撰写", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["PRISMA 2020 清单自查", "撰写手稿", "RIS 文库生成", "Cover letter"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿", "处理审稿意见", "返修", "终稿定稿"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "observational": {
        "label": "观察性研究 (STROBE)",
        "steps": [
            {"id": "data_acquisition", "label": "数据获取与版本登记", "module": "B", "required_artifacts": ["原始数据/", "工程文件/B_data_manifest.*"], "allowed": ["NHANES/CHNS/KNHANES/CHARLS 等下载", "登记来源、版本、下载日期、许可与校验值"], "allowed_glob": ["工程文件/B_*", "原始数据/**"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "data_cleaning", "label": "数据清洗", "module": "D", "required_artifacts": ["结果文件/data/cleaned.*"], "allowed": ["缺失值处理 (mice)", "异常值检查", "调查权重 (survey)"], "allowed_glob": ["工程文件/B_*", "工程文件/D_*", "结果文件/data/**"], "next": "描述统计", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "descriptive", "label": "描述统计", "module": "D", "required_artifacts": ["结果文件/tables/table1.*"], "allowed": ["Table 1 按暴露/结局分组", "SMD 平衡性检验"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**"], "next": "推断分析", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "inferential", "label": "推断分析", "module": "D", "required_artifacts": ["结果文件/tables/regression.*"], "allowed": ["回归模型 (lme4/survival)", "混杂调整 (MatchIt)", "E-value 敏感性"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**"], "next": "可视化", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "visualization", "label": "可视化", "module": "E", "required_artifacts": ["结果文件/figures/*.png"], "allowed": ["森林图/剂量反应/亚组分析图", "出版级图表"], "allowed_glob": ["工程文件/E_*", "结果文件/figures/**"], "next": "报告撰写", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["STROBE 清单自查", "撰写手稿", "RIS 文库生成"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿", "处理审稿意见", "返修", "终稿定稿"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "psychometrics": {
        "label": "量表开发与心理测量验证 (COSMIN)",
        "steps": [
            {"id": "construct_protocol", "label": "构念与方案", "module": "A/B", "required_artifacts": ["工程文件/A_construct_protocol.*"], "allowed": ["定义目标人群、构念与使用场景", "预注册或版本化方案", "确定样本量与分层计划"], "allowed_glob": ["工程文件/A_*", "工程文件/B_*"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "instrument_mapping", "label": "条目映射与数据字典", "module": "B", "required_artifacts": ["工程文件/B_instrument_mapping.*", "工程文件/B_scoring_rules.*"], "allowed": ["条目编码与反向计分映射", "定义缺失值和跳题规则", "登记量表版本与授权"], "allowed_glob": ["工程文件/B_*", "原始数据/**"], "next": "数据清洗与计分", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "scoring", "label": "数据清洗与计分", "module": "B/D", "required_artifacts": ["结果文件/data/scored.*"], "allowed": ["执行反向计分与缺失处理", "输出可复现计分数据", "保留原始数据只读"], "allowed_glob": ["工程文件/B_*", "工程文件/D_*", "结果文件/data/**"], "next": "结构效度", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "structure", "label": "结构效度", "module": "D", "required_artifacts": ["结果文件/tables/psychometrics_structure.*"], "allowed": ["EFA/CFA 与拟合指标", "明确训练/验证或交叉验证划分", "记录模型修正依据"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**", "结果文件/figures/**"], "next": "信度与效度", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "reliability_validity", "label": "信度与效度", "module": "D", "required_artifacts": ["结果文件/tables/psychometrics_reliability.*"], "allowed": ["内部一致性、重测信度与测量误差", "收敛/区分/已知组效度", "报告置信区间与缺失处理"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**"], "next": "测量等值", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "measurement_invariance", "label": "测量等值与报告", "module": "D/E", "required_artifacts": ["结果文件/tables/measurement_invariance.*", "结果文件/manuscript/manuscript_v1.docx"], "allowed": ["跨性别/年龄/中心测量等值", "COSMIN 报告与局限性", "形成可审计手稿"], "allowed_glob": ["工程文件/D_*", "工程文件/E_*", "结果文件/tables/**", "结果文件/manuscript/**", "手稿文书/**"], "blocked_paths": []},
        ],
    },
    "bioinformatics": {
        "label": "生物信息学分析",
        "steps": [
            {"id": "data_acquisition", "label": "组学数据获取", "module": "C", "allowed": ["GEO/SRA/TCGA 下载", "gget 查询", "记录 Accession"], "allowed_glob": ["工程文件/C_*", "原始数据/**"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "preprocessing", "label": "预处理与质控", "module": "C", "required_artifacts": ["结果文件/data/counts.*"], "allowed": ["FASTQ→QC→STAR/Salmon→counts", "FastQC ≥ 28"], "allowed_glob": ["工程文件/C_*", "结果文件/data/**"], "next": "差异分析", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "diff_expression", "label": "差异分析", "module": "C/D", "required_artifacts": ["结果文件/tables/diff_expression.*", "结果文件/figures/volcano.*"], "allowed": ["pydeseq2/limma", "火山图", "padj < 0.05"], "allowed_glob": ["工程文件/C_*", "工程文件/D_*", "结果文件/figures/**", "结果文件/tables/**"], "next": "功能富集", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "enrichment", "label": "功能富集", "module": "C", "required_artifacts": ["结果文件/tables/enrichment.*"], "allowed": ["GO/KEGG/GSEA", "FDR < 0.05"], "allowed_glob": ["工程文件/C_*", "结果文件/tables/**", "结果文件/figures/**"], "next": "可视化", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["MINSEQE 规范", "撰写手稿", "数据可用性声明"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿", "处理审稿意见", "返修", "终稿定稿"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "scrna": {
        "label": "单细胞转录组",
        "steps": [
            {"id": "load", "label": "数据加载", "module": "C", "allowed": ["scanpy read_10x_mtx/read_h5ad", "n_genes > 200 过滤"], "allowed_glob": ["工程文件/C_*", "原始数据/**"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "qc", "label": "质控", "module": "C", "required_artifacts": ["结果文件/figures/qc_*.png"], "allowed": ["calculate_qc_metrics", "doublet 去除", "MT% < 20%"], "allowed_glob": ["工程文件/C_*", "结果文件/figures/**"], "next": "降维聚类", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "clustering", "label": "降维聚类", "module": "C", "required_artifacts": ["结果文件/figures/umap.*"], "allowed": ["normalize→log1p→pca→neighbors→umap→leiden", "分辨率扫描"], "allowed_glob": ["工程文件/C_*", "结果文件/figures/**"], "next": "细胞注释", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "annotation", "label": "细胞注释", "module": "C", "required_artifacts": ["结果文件/tables/markers.*"], "allowed": ["gget cellxgene", "marker 验证"], "allowed_glob": ["工程文件/C_*", "结果文件/tables/**"], "next": "差异分析", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "diff", "label": "差异分析", "module": "C/D", "required_artifacts": ["结果文件/tables/diff_genes.*"], "allowed": ["rank_genes_groups", "伪bulk pydeseq2"], "allowed_glob": ["工程文件/C_*", "工程文件/D_*", "结果文件/tables/**"], "next": "可视化", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["UMAP/dotplot/heatmap 出版级", "撰写手稿"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**", "结果文件/figures/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿", "处理审稿意见", "返修", "终稿定稿"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "drug_screening": {
        "label": "药物筛选与分子对接",
        "steps": [
            {"id": "target", "label": "靶点识别", "module": "C", "allowed": ["bioservices UniProt", "gget AlphaFold", "分辨率 < 2.5Å"], "allowed_glob": ["工程文件/C_*"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "ligand_library", "label": "配体库准备", "module": "C", "required_artifacts": ["结果文件/data/ligands.*"], "allowed": ["rdkit/datamol 标准化", "Lipinski 类药性过滤"], "allowed_glob": ["工程文件/C_*", "结果文件/data/**"], "next": "分子对接", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "docking", "label": "分子对接", "module": "C", "required_artifacts": ["结果文件/tables/docking_results.*"], "allowed": ["diffdock 批量对接", "评分排序"], "allowed_glob": ["工程文件/C_*", "结果文件/tables/**"], "next": "ADMET 预测", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "admet", "label": "ADMET 预测", "module": "C", "required_artifacts": ["结果文件/tables/admet.*"], "allowed": ["deepchem 吸收/代谢/毒性", "每分子 6 项指标"], "allowed_glob": ["工程文件/C_*", "结果文件/tables/**"], "next": "可视化", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["对接位点 3D", "相互作用指纹图谱", "撰写手稿"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿", "处理审稿意见", "返修", "终稿定稿"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "prediction_model": {
        "label": "临床预测模型 (TRIPOD)",
        "steps": [
            {"id": "data_prep", "label": "数据准备", "module": "B/D", "required_artifacts": ["结果文件/data/train.*"], "allowed": ["训练/验证/测试集划分", "时间拆分优先"], "allowed_glob": ["工程文件/B_*", "工程文件/D_*", "结果文件/data/**"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "feature_eng", "label": "特征工程", "module": "D", "required_artifacts": ["结果文件/data/features.*"], "allowed": ["mice 插补", "标准化（仅训练集 fit）"], "allowed_glob": ["工程文件/D_*", "结果文件/data/**"], "next": "建模", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "modeling", "label": "建模与验证", "module": "D", "required_artifacts": ["结果文件/tables/model_results.*"], "allowed": ["Logistic/Cox/RF/XGBoost", "5-fold × 10 repeat CV"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**"], "next": "模型评估", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "evaluation", "label": "模型评估", "module": "D", "required_artifacts": ["结果文件/figures/calibration.*", "结果文件/figures/dca.*"], "allowed": ["AUC (pROC)", "校准曲线", "Brier score", "DCA", "bootstrap 95%CI"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**", "结果文件/figures/**"], "next": "报告撰写", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["TRIPOD 清单", "nomogram", "撰写手稿"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿", "处理审稿意见", "返修", "终稿定稿"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "network_meta_analysis": {
        "label": "网状 Meta 分析 (PRISMA-NMA)",
        "steps": [
            {"id": "protocol_registration", "label": "方案注册", "module": "A/E", "allowed": ["PICO 扩展", "干预网络定义", "PROSPERO 注册"], "allowed_glob": ["工程文件/A_*", "工程文件/E_*"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "literature_search", "label": "文献检索", "module": "A", "required_artifacts": ["结果文件/literature/literature_library.ris"], "allowed": ["多库检索", "去重", "导出 RIS"], "allowed_glob": ["工程文件/A_*", "结果文件/literature/**"], "next": "文献筛选", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "screening", "label": "文献筛选", "module": "A", "required_artifacts": ["结果文件/literature/search_log.md"], "allowed": ["标题摘要筛选", "全文筛选"], "allowed_glob": ["工程文件/A_*", "结果文件/literature/**"], "next": "数据提取", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "data_extraction", "label": "数据提取", "module": "D", "required_artifacts": ["结果文件/tables/extraction.*", "结果文件/data/extraction.*"], "allowed": ["两两比较提取", "一致性检验数据"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**", "结果文件/data/**"], "next": "网状分析", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "nma_analysis", "label": "网状 Meta 分析", "module": "D", "required_artifacts": ["结果文件/tables/nma_results.*", "结果文件/figures/network.*"], "allowed": ["netmeta", "一致性/非一致性模型", "SUCRA 排序", "森林图/证据网络图"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**", "结果文件/figures/**"], "next": "报告撰写", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["PRISMA-NMA 自查", "撰写手稿"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿", "处理审稿意见"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "mendelian_randomization": {
        "label": "孟德尔随机化 (STROBE-MR)",
        "steps": [
            {"id": "exposure_snp", "label": "暴露工具变量", "module": "C", "allowed": ["GWAS 汇总统计", "clump", "F 统计量"], "allowed_glob": ["工程文件/C_*"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "outcome_data", "label": "结局数据", "module": "B/C", "allowed": ["结局 GWAS", "等位基因对齐"], "allowed_glob": ["工程文件/B_*", "工程文件/C_*"], "next": "MR 分析", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "mr_analysis", "label": "MR 分析", "module": "D", "required_artifacts": ["结果文件/tables/mr_results.*"], "allowed": ["IVW/加权中位数/MR-Egger", "异质性检验", "多效性检验"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**"], "next": "敏感性分析", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "sensitivity", "label": "敏感性分析", "module": "D", "required_artifacts": ["结果文件/tables/mr_sensitivity.*"], "allowed": ["MR-PRESSO", "留一法", "Steiger 方向检验"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**"], "next": "可视化", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "visualization", "label": "可视化", "module": "E", "required_artifacts": ["结果文件/figures/mr_*.png"], "allowed": ["散点图", "森林图", "漏斗图"], "allowed_glob": ["工程文件/E_*", "结果文件/figures/**"], "next": "报告撰写", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["STROBE-MR 自查", "撰写手稿"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿", "返修"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "gwas_post_gwas": {
        "label": "GWAS 后分析 (fine-mapping/coloc/SMR/PheWAS)",
        "steps": [
            {"id": "summary_stats", "label": "GWAS 汇总统计", "module": "C", "allowed": ["GWAS Catalog/gget", "QC 与谐一化"], "allowed_glob": ["工程文件/C_*"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "finemapping", "label": "精细定位", "module": "C", "required_artifacts": ["结果文件/tables/credible_sets.*"], "allowed": ["SuSiE/FINEMAP", "credible sets"], "allowed_glob": ["工程文件/C_*", "结果文件/tables/**"], "next": "共定位", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "coloc_smr", "label": "共定位与 SMR", "module": "C", "required_artifacts": ["结果文件/tables/coloc_smr.*"], "allowed": ["coloc", "SMR-HEIDI", "eQTL/pQTL"], "allowed_glob": ["工程文件/C_*", "结果文件/tables/**"], "next": "PheWAS", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "phewas", "label": "PheWAS 表型扫描", "module": "C", "required_artifacts": ["结果文件/tables/phewas.*"], "allowed": ["跨表型关联", "多重检验校正"], "allowed_glob": ["工程文件/C_*", "结果文件/tables/**"], "next": "功能注释", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "annotation", "label": "功能注释", "module": "C", "allowed": ["VEP/ENCODE", "染色质状态"], "allowed_glob": ["工程文件/C_*"], "next": "报告撰写", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["撰写手稿"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "clinical_trial_evaluation": {
        "label": "临床试验评价 (CONSORT)",
        "steps": [
            {"id": "protocol", "label": "试验方案解读", "module": "A/E", "allowed": ["PICO", "注册号核验"], "allowed_glob": ["工程文件/A_*", "工程文件/E_*"], "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "risk_bias", "label": "偏倚风险评估", "module": "A", "required_artifacts": ["结果文件/tables/risk_of_bias.*"], "allowed": ["Cochrane ROB 2.0", "随机化核查"], "allowed_glob": ["工程文件/A_*", "结果文件/tables/**"], "next": "数据提取", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "data_extraction", "label": "数据提取", "module": "B/D", "required_artifacts": ["结果文件/data/extraction.*"], "allowed": ["终点定义", "安全性数据"], "allowed_glob": ["工程文件/B_*", "工程文件/D_*", "结果文件/data/**"], "next": "效应估计", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "analysis", "label": "效应估计", "module": "D", "required_artifacts": ["结果文件/tables/effect_estimates.*"], "allowed": ["RR/HR/OR", "亚组分析"], "allowed_glob": ["工程文件/D_*", "结果文件/tables/**"], "next": "报告撰写", "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "manuscript", "label": "报告撰写", "module": "E", "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx"], "allowed": ["CONSORT 自查", "流程图"], "allowed_glob": ["工程文件/E_*", "手稿文书/**", "结果文件/manuscript/**"], "blocked_paths": []},
            {"id": "submission_revision", "label": "投稿与修回", "module": "E", "allowed": ["投稿"], "allowed_glob": ["手稿文书/**", "结果文件/manuscript/**", "工程文件/E_*"], "blocked_paths": []},
        ],
    },
    "radiomics_mri": {
        "label": "多模态MRI影像组学",
        "steps": [
            {"id": "radiomics_protocol", "label": "立项与影像组学方案", "module": "A/E",
             "required_artifacts": ["工程文件/radiomics/mode.json", "工程文件/radiomics/protocol.*"],
             "allowed": ["选择诊断/预后主要目标", "定义PICOTS与结局", "预注册六类MRI序列及ROI策略", "固定切分与统计计划"],
             "allowed_glob": ["工程文件/**"], "next": "病例清单与脱敏",
             "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**", "原始数据/**"]},
            {"id": "radiomics_inventory", "label": "病例清单与脱敏", "module": "B",
             "required_artifacts": ["原始数据/imaging/clinical/labels.csv", "工程文件/radiomics/dataset_manifest.json"],
             "allowed": ["登记患者级假名ID", "配对T1/T1CE/T2/FLAIR/DWI/ADC/DCE", "配图像与ROI", "移除PHI和私有DICOM标签"],
             "allowed_glob": ["工程文件/radiomics/**", "原始数据/imaging/**"], "next": "MRI图像质控",
             "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "mri_qc", "label": "MRI图像质控", "module": "B/D",
             "required_artifacts": ["结果文件/tables/radiomics_qc.csv"],
             "allowed": ["检查序列完整性", "检查层厚/间距/矩阵", "检查伪影与强度异常", "记录缺失模态"],
             "allowed_glob": ["工程文件/radiomics/**", "结果文件/tables/**"], "next": "分割与配准",
             "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "segmentation", "label": "ROI分割与配准", "module": "B/D",
             "required_artifacts": ["工程文件/radiomics/segmentation_protocol.*", "结果文件/tables/segmentation_agreement.*"],
             "allowed": ["定义参考序列", "配准多序列与掩膜", "记录分割者/工具/盲法", "读者内与读者间一致性"],
             "allowed_glob": ["工程文件/radiomics/**", "原始数据/imaging/**", "结果文件/tables/**"], "next": "特征提取",
             "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "feature_extraction", "label": "多序列特征提取", "module": "D",
             "required_artifacts": ["工程文件/radiomics/feature_config.yaml", "结果文件/data/radiomics_features.csv"],
             "allowed": ["本地PyRadiomics提取", "按序列保存原图/滤波特征", "登记软件版本/图像与掩膜指纹"],
             "allowed_glob": ["工程文件/radiomics/**", "结果文件/data/**"], "next": "稳定性与数据锁定",
             "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "feature_stability", "label": "特征稳定性与数据锁定", "module": "D",
             "required_artifacts": ["结果文件/tables/radiomics_stability.*", "工程文件/radiomics/split_manifest.json"],
             "allowed": ["重复提取一致性", "读者/扫描条件稳定性", "预注册特征筛选", "患者级训练/验证/测试切分"],
             "allowed_glob": ["工程文件/radiomics/**", "结果文件/tables/**"], "next": "诊断建模",
             "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "radiomics_modeling", "label": "诊断与预后建模", "module": "D",
             "required_artifacts": ["结果文件/tables/radiomics_model_results.*", "结果文件/models/model_card.*"],
             "allowed": ["训练集内特征选择", "诊断分类或预后生存模型", "多模态融合策略预注册", "内部验证"],
             "allowed_glob": ["工程文件/radiomics/**", "结果文件/tables/**", "结果文件/models/**"], "next": "模型评估",
             "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "radiomics_evaluation", "label": "模型评估与验证", "module": "D/E",
             "required_artifacts": ["结果文件/tables/radiomics_evaluation.*", "结果文件/figures/radiomics_calibration.*"],
             "allowed": ["AUC/C-index", "校准与DCA", "外部或时间验证", "缺失模态敏感性分析"],
             "allowed_glob": ["工程文件/radiomics/**", "结果文件/tables/**", "结果文件/figures/**"], "next": "报告与归档",
             "blocked_paths": ["手稿文书/**", "结果文件/manuscript/**"]},
            {"id": "radiomics_report", "label": "报告与证据归档", "module": "E",
             "required_artifacts": ["结果文件/manuscript/manuscript_v1.docx", "工程文件/radiomics/reporting_checklist.*"],
             "allowed": ["核对IBSI/CLEAR/RQS/TRIPOD+AI适用清单", "撰写手稿", "归档配置、模型卡和证据指纹"],
             "allowed_glob": ["工程文件/radiomics/**", "结果文件/**", "手稿文书/**"], "blocked_paths": []},
        ],
    },
    "software_development": {
        "label": "软件开发 (SDLC)",
        "steps": [
            {"id": "requirements", "label": "需求分析", "module": "S", "allowed": ["收集需求", "用户故事/用例", "验收标准定义"], "allowed_glob": ["docs/**", "工程文件/**"], "next": "系统设计", "blocked_paths": []},
            {"id": "design", "label": "系统设计", "module": "S", "required_artifacts": ["docs/design.*", "工程文件/设计文档.*"], "allowed": ["架构设计", "接口定义 (API)", "数据模型", "技术选型"], "allowed_glob": ["docs/**", "工程文件/**", "src/**"], "next": "开发编码", "blocked_paths": []},
            {"id": "development", "label": "开发编码", "module": "S", "required_artifacts": ["src/**", "工程文件/**"], "allowed": ["编写代码", "代码规范 (ESLint/Prettier)", "单元测试", "Git 提交"], "allowed_glob": ["src/**", "工程文件/**", "tests/**"], "next": "测试验证", "blocked_paths": []},
            {"id": "testing", "label": "测试验证", "module": "S", "required_artifacts": ["tests/**", "工程文件/测试报告.*"], "allowed": ["单元/集成/E2E 测试", "覆盖率检查", "Bug 修复", "代码审查"], "allowed_glob": ["src/**", "tests/**", "工程文件/**"], "next": "部署发布", "blocked_paths": []},
            {"id": "deployment", "label": "部署发布", "module": "S", "required_artifacts": ["工程文件/CHANGELOG.*", "工程文件/发布说明.*"], "allowed": ["构建打包", "版本号 (semver)", "CHANGELOG", "部署", "发布说明"], "allowed_glob": ["工程文件/**", "docs/**"], "next": "维护迭代", "blocked_paths": []},
            {"id": "maintenance", "label": "维护迭代", "module": "S", "allowed": ["监控告警", "Bug 修复", "功能迭代", "性能优化"], "allowed_glob": ["src/**", "工程文件/**", "docs/**"], "blocked_paths": []},
        ],
    },
}

# 描述关键词 → 场景 id（智能体自主匹配）
SCENARIO_KEYWORDS = {
    "systematic_review": ["系统综述", "meta分析", "meta 分析", "荟萃", "网状meta", "prisma", "系统评价", "文献系统评价"],
    "observational": ["观察性", "队列", "横断面", "病例对照", "nhanes", "charls", "chns", "流行病学", "strobe", "暴露", "回归"],
    "psychometrics": ["量表", "心理测量", "信效度", "因子分析", "cfa", "efa", "测量等值", "cosmin", "问卷开发"],
    "bioinformatics": ["生物信息", "组学", "geo", "rna-seq", "转录组", "差异表达", "富集", "go", "kegg"],
    "scrna": ["单细胞", "单细胞转录组", "单细胞测序", "scrna", "scanpy", "细胞注释", "umap", "leiden"],
    "drug_screening": ["药物筛选", "分子对接", "docking", "admet", "靶点", "配体", "deepchem"],
    "prediction_model": ["预测模型", "nomogram", "列线图", "tripod", "机器学习预测", "风险预测", "auc"],
    "network_meta_analysis": ["网状meta", "网状meta分析", "网络meta", "nma", "间接比较", "sucra", "prisma-nma"],
    "mendelian_randomization": ["孟德尔随机", "mr分析", "mendelian", "工具变量", "ivw", "mr-egger", "strobe-mr"],
    "gwas_post_gwas": ["gwas后分析", "精细定位", "finemap", "coloc", "共定位", "smr", "phewas", "credible set"],
    "clinical_trial_evaluation": ["临床试验", "随机对照", "rct", "consort", "试验评价", "偏倚风险"],
    "radiomics_mri": ["影像组学", "radiomics", "多模态mri", "多模态 mri", "磁共振", "dicom", "nifti", "roi", "ibsi", "pyradiomics", "dce", "dwi", "adc", "flair"],
    "software_development": ["软件开发", "harness", "app", "应用开发", "electron", "前端", "后端"],
}


# ── 柔性启动：通用兜底模板 + 场景评分匹配 + 自定义步骤 ─────────────

GENERIC_SCENARIO = "general_research"

# 描述无法匹配任何专用场景时的兜底模板：保证管线始终能启动、能推进，
# 后续用 `ddj step ...` 或 `ddj scenario <id>` 修正。
GENERIC_TEMPLATE = {
    "label": "通用研究（自适应）",
    "steps": [
        {"id": "plan", "label": "研究方案与目标", "module": "A",
         "allowed": ["明确研究问题与目标", "定义产出与验收标准", "规划数据来源与伦理/许可"],
         "allowed_glob": ["工程文件/**"], "next": "资料与数据收集", "blocked_paths": ["手稿文书/**"]},
        {"id": "collect", "label": "资料与数据收集", "module": "B",
         "allowed": ["文献/数据库检索", "数据下载与版本登记", "记录来源与校验值"],
         "allowed_glob": ["工程文件/**", "原始数据/**", "结果文件/literature/**"],
         "next": "分析与建模", "blocked_paths": ["手稿文书/**"]},
        {"id": "analyze", "label": "分析与建模", "module": "D",
         "allowed": ["统计分析/生信分析/建模", "敏感性分析", "结果表格"],
         "allowed_glob": ["工程文件/**", "结果文件/data/**", "结果文件/tables/**"],
         "next": "结果产出与可视化", "blocked_paths": ["手稿文书/**"]},
        {"id": "deliverables", "label": "结果产出与可视化", "module": "E",
         "allowed": ["图表产出", "结果汇总与解释"],
         "allowed_glob": ["工程文件/**", "结果文件/tables/**", "结果文件/figures/**"],
         "next": "报告与交付", "blocked_paths": []},
        {"id": "report", "label": "报告与交付", "module": "E",
         "allowed": ["撰写报告/产出说明", "整理交付物"],
         "allowed_glob": ["工程文件/**", "结果文件/**", "手稿文书/**"],
         "next": "归档与迭代", "blocked_paths": []},
        {"id": "archive", "label": "归档与迭代", "module": "E",
         "allowed": ["归档与备份", "复盘经验教训与下一步计划"],
         "allowed_glob": ["工程文件/**", "结果文件/**"], "blocked_paths": []},
    ],
}


def scenario_catalog():
    """可选场景目录（含通用兜底），供 API/UI 展示。"""
    items = [{"id": k, "label": v.get("label", k), "steps": len(v.get("steps") or [])}
             for k, v in SCENARIO_TEMPLATES.items()]
    items.append({"id": GENERIC_SCENARIO, "label": GENERIC_TEMPLATE["label"],
                  "steps": len(GENERIC_TEMPLATE["steps"]), "fallback": True})
    return items


def scenario_match(description):
    """加权关键词匹配：命中越多、关键词越长（越具体）得分越高。

    修复旧版「首个命中即停」造成的错配（如"网状meta"优先落到系统综述），
    返回 best + 置信度 + 命中词 + 备选，供调用方展示与复核。
    """
    desc = (description or "").strip().lower()
    if not desc:
        return None
    ranked = []
    for sid, keys in SCENARIO_KEYWORDS.items():
        score, hits = 0.0, []
        for key in keys:
            k = str(key).lower()
            if k and k in desc:
                score += 1 + len(k)
                hits.append(key)
        if hits:
            ranked.append({"scenario": sid, "score": round(score, 2), "matched_keywords": hits})
    if not ranked:
        return None
    # 平分时的专业化优先序（更细分的场景先于宽泛场景）
    priority = ["radiomics_mri", "scrna", "network_meta_analysis", "mendelian_randomization", "gwas_post_gwas",
                "drug_screening", "prediction_model", "psychometrics", "clinical_trial_evaluation",
                "systematic_review", "observational", "bioinformatics", "software_development"]
    rank = {sid: i for i, sid in enumerate(priority)}
    ranked.sort(key=lambda item: (-item["score"], rank.get(item["scenario"], 99)))
    best = dict(ranked[0])
    total = sum(item["score"] for item in ranked) or 1.0
    best["confidence"] = round(min(1.0, best["score"] / total), 2)
    best["alternatives"] = [{"scenario": item["scenario"], "score": item["score"]} for item in ranked[1:4]]
    return best


def _normalize_custom_steps(steps):
    """校验/规范化调用方传入的自定义步骤（智能体可完全接管计划）。"""
    out, seen = [], set()
    if not isinstance(steps, list):
        return out
    for i, raw in enumerate(steps[:60]):
        if not isinstance(raw, dict):
            continue
        label = str(raw.get("label") or raw.get("name") or "").strip()
        if not label:
            continue
        sid = str(raw.get("id") or "").strip() or f"custom_{i + 1:02d}"
        sid = "".join(ch if (ch.isalnum() or ch in "_-") else "_" for ch in sid)[:64] or f"custom_{i + 1:02d}"
        if sid in seen:
            sid = f"{sid}_{i + 1}"
        seen.add(sid)
        entry = {"id": sid, "label": label[:120], "module": str(raw.get("module") or "自定义")[:24],
                 "status": "pending",
                 "allowed": [str(a)[:200] for a in (raw.get("allowed") or []) if str(a).strip()][:12] or ["自定义动作"],
                 "blocked_paths": [str(b)[:200] for b in (raw.get("blocked_paths") or []) if str(b).strip()][:12]}
        if raw.get("required_artifacts"):
            entry["required_artifacts"] = [str(p)[:200] for p in raw["required_artifacts"] if str(p).strip()][:12]
        if raw.get("allowed_glob"):
            entry["allowed_glob"] = [str(p)[:200] for p in raw["allowed_glob"] if str(p).strip()][:12]
        if raw.get("next"):
            entry["next"] = str(raw["next"])[:120]
        out.append(entry)
    return out


def pipeline_create(workspace, description, project_name=None, scenario=None, steps=None, strict=False):
    """智能体自主创建管线：描述匹配场景 → 创建状态文件。

    柔性策略（默认）：匹配不到专用模板时回退「通用研究（自适应）」模板，
    管线始终可启动、可推进；`strict=True` 保留旧的 no_match 报错语义。
    也可传 steps（自定义步骤列表）完全接管计划。
    """
    if pipeline_load(workspace):
        return {"ok": False, "error": "exists", "message": "管线已存在，可用 reset/clear 重置"}
    if not os.path.isdir(os.path.join(workspace, "工程文件")) and not os.path.isdir(os.path.join(workspace, "结果文件")):
        return {"ok": False, "error": "not_research_project", "message": "当前工作区不是研究项目（缺少 工程文件/ 或 结果文件/）。请先在项目目录中打开，或创建项目结构。"}

    requested = str(scenario or "").strip()
    custom_steps = _normalize_custom_steps(steps)
    available = [t["id"] for t in scenario_catalog()]
    match, matched, fallback = None, False, False

    tpl = None
    if requested == GENERIC_SCENARIO:
        tpl, matched = GENERIC_TEMPLATE, True
    elif requested:
        tpl = SCENARIO_TEMPLATES.get(requested)
        matched = tpl is not None
    elif not custom_steps:
        match = scenario_match(description)
        if match:
            tpl = SCENARIO_TEMPLATES[match["scenario"]]
            matched = True

    if tpl is None and not custom_steps:
        if strict and requested:
            return {"ok": False, "error": "no_match",
                    "message": f"未找到场景模板「{requested}」，可用：{', '.join(available)}",
                    "available": available}
        tpl, fallback = GENERIC_TEMPLATE, True

    if custom_steps:
        scenario_id = requested or "custom"
        label = "自定义研究（智能体规划）"
        if scenario_id == GENERIC_SCENARIO:
            label = GENERIC_TEMPLATE["label"]
        elif scenario_id in SCENARIO_TEMPLATES:
            label = SCENARIO_TEMPLATES[scenario_id]["label"]
        steps_built, source = list(custom_steps), "custom"
    else:
        scenario_id = GENERIC_SCENARIO if (fallback or requested == GENERIC_SCENARIO) else (requested or match["scenario"])
        label = tpl["label"]
        steps_built = [{**s, "status": "active" if i == 0 else "pending"} for i, s in enumerate(tpl["steps"])]
        source = ("fallback" if fallback else ("explicit" if requested else "keyword"))

    state = {
        "project": project_name or os.path.basename(workspace),
        "project_id": str(uuid.uuid4()),
        "state_version": 0,
        "scenario": scenario_id,
        "scenario_label": label,
        "scenario_source": source,
        "enforcement_mode": "soft",
        "current_step": steps_built[0]["id"],
        "steps": steps_built,
        "is_custom": bool(custom_steps),
        "created": time.strftime("%Y-%m-%dT%H:%M:%S"),
    }
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity(f"智能体创建管线: {label}", "P", f"scenario={scenario_id} source={source} fallback={fallback}")

    result = {"ok": True, "scenario": scenario_id, "label": label, "current_step": state["current_step"],
              "steps": len(steps_built), "matched": matched, "fallback": fallback, "source": source,
              "available": available}
    if match:
        result.update({"confidence": match["confidence"], "matched_keywords": match["matched_keywords"],
                       "alternatives": match["alternatives"]})
    if fallback:
        result["hint"] = ("未匹配到专用模板，已按「通用研究（自适应）」启动；"
                          "可用 `ddj step add/update/move/remove` 定制步骤，"
                          "或 `ddj scenario <场景id>` 切换到专用模板（默认保留已完成步骤）。")
    return result

def _pipeline_advance_locked(workspace, expected_version=None, idempotency_key=None):
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline", "message": "未找到管线状态，请先创建管线（pipeline_create）或选择研究场景"}
    current_version = int(state.get("state_version") or 0)
    if idempotency_key:
        prior = (state.get("_idempotency") or {}).get(idempotency_key)
        if prior and prior.get("operation") == "advance":
            return {"ok": True, "idempotent_replay": True, "project_id": state.get("project_id"),
                    "run_id": prior.get("run_id"), "state_version": current_version, "current_step": state.get("current_step"),
                    "label": next((s.get("label", "") for s in state.get("steps", []) if s.get("id") == state.get("current_step")), "")}
    if expected_version is not None and expected_version != current_version:
        return {"ok": False, "error": "stale_state", "message": "管线已被其他操作更新，请刷新后重试",
                "project_id": state.get("project_id"), "state_version": current_version}
    idx = next((i for i, s in enumerate(state["steps"]) if s["id"] == state["current_step"]), -1)
    if idx < 0 or idx >= len(state["steps"]) - 1:
        return {"ok": False, "error": "at_end", "message": "已在最后一步"}
    current_step = state['steps'][idx]
    # 2026-11-28：文献检索/筛选步不应要求"手稿引用已核验"——那会永久卡住项目
    # （真实案例：ASD 干预研究停在 literature_search，因为还没有手稿可核验）。
    # 只对真正产出/提交手稿的步骤设引用门。
    citation_sensitive = any(word in (str(current_step.get('id', '')) + str(current_step.get('label', ''))).lower()
                             for word in ('manuscript', 'submission', 'writing', '手稿', '撰写', '投稿'))
    if citation_sensitive:
        citation_check = citation_status(workspace, auto_start=True)
        if not citation_check.get('passed'):
            return {'ok': False, 'error': 'citation_verification_required',
                    'message': '逐条跨库核验尚未全部通过；请查看引用核验状态、冲突或解析覆盖问题。',
                    'citations': citation_check}
    # ── 审计链（移植自扩展 extension.ts doAdvance）──
    gate = step_completion_check(workspace, state)
    # 硬约束 enforce：产物门槛未满足时禁止推进（此前 enforcement_mode 只写不读）
    if state.get("enforcement_mode") == "hard" and gate and gate.get("missing"):
        return {"ok": False, "error": "gate_blocked",
                "message": "⛔ 硬约束：产物门槛未满足——" + ("、".join(str(m) for m in gate["missing"][:5])),
                "gate": {"step": gate.get("step"), "missing": gate.get("missing")}}
    completed = gate["step"] if gate else None
    completed_id = completed["id"] if completed else None
    if completed_id and state.get("scenario") == "radiomics_mri":
        from ddj_radiomics import radiomics_advance_gate
        radiomics_gate = radiomics_advance_gate(workspace, completed_id)
        if not radiomics_gate.get("ok"):
            return {"ok": False, "error": "radiomics_gate_blocked",
                    "message": "⛔ 影像组学内容验收未通过：" + "；".join(radiomics_gate.get("missing", [])[:5]),
                    "gate": radiomics_gate}
    # 立项讨论门：研究类场景在完成**第一步**（立项/方案）前，问题清单必须充分讨论。
    # 讨论不充分 → 不允许从立项进入执行阶段（软件维护场景不适用）。
    steps = state.get("steps") or []
    scenario = str(state.get("scenario") or "")
    if (completed_id and steps and steps[0].get("id") == completed_id
            and scenario and scenario != "software_development"):
        from ddj_questions import questions_gate
        discussion = questions_gate(workspace)
        if not discussion.get("ok"):
            return {"ok": False, "error": "discussion_required",
                    "message": "⛔ 立项讨论尚未充分，暂不能进入执行阶段：" + "；".join(discussion.get("missing", [])[:4]),
                    "questions": discussion}
    warnings = []
    audit = {}
    # Acceptance happens before state transition.  In particular, an existing
    # figure/source mismatch must never be hidden behind a newly-completed
    # pipeline step, and audit errors are actionable failures rather than a
    # silently swallowed warning.
    try:
        figs_audit = audit_figures(workspace, ai=False)
        if figs_audit.get("figures"):
            bad = [f["name"] for f in figs_audit["figures"] if not f["visual"]["ok"]
                   or f["data"]["status"] not in ("ok", "diagram")]
            audit["figures"] = {"ok": len(bad) == 0, "bad": bad, "summary": figs_audit["summary"]}
            if bad:
                return {"ok": False, "error": "validation_failed",
                        "message": "⛔ 验收未通过：图片审计发现 {} 项问题".format(len(bad)),
                        "audit": audit}
    except Exception as e:
        return {"ok": False, "error": "validation_error",
                "message": "⛔ 验收无法完成：图片审计异常", "detail": str(e)[:200]}

    # 结论全流程溯源审计（验收门：证据失效/伪 supported 阻断；无证据仅告警——
    # candidate 无证据为常态，supported 必须带有效证据）
    try:
        concl_audit = conclusions_audit(workspace)
        audit["conclusions"] = concl_audit["summary"]
        ne = concl_audit["summary"].get("no_evidence", 0)
        se = concl_audit["summary"].get("stale_evidence", 0)
        su = concl_audit["summary"].get("supported_unsafe", 0)
        if ne:
            warnings.append("结论审计：{} 条结论无证据（candidate 待补证）".format(ne))
        if se or su:
            return {"ok": False, "error": "validation_failed",
                    "message": "⛔ 结论审计未通过：证据失效 {} 条 / 伪 supported {} 条——先修复结论库再推进".format(se, su),
                    "audit": audit, "conclusion_issues": concl_audit["details"][:10]}
    except Exception as e:
        return {"ok": False, "error": "validation_error",
                "message": "⛔ 结论审计异常", "detail": str(e)[:200]}

    # Verify existing fingerprints before accepting new ones.  This preserves
    # evidence of changed files instead of overwriting it with a fresh hash.
    repro = validate_reproducibility(workspace, completed)
    if repro and not repro["ok"] and repro["warnings"]:
        warnings += repro["warnings"]
        audit["reproducibility"] = repro["warnings"]
        if state.get("enforcement_mode") == "hard":
            return {"ok": False, "error": "validation_failed",
                    "message": "⛔ 验收未通过：产物可复现性检查存在异常", "audit": audit}

    # 1. Only an accepted candidate can now change the pipeline state.
    run_id = str(uuid.uuid4())
    try:
        checkpoint = append_project_event(workspace, "pipeline.advance.accepted", {
            "project_id": state.get("project_id"), "run_id": run_id,
            "from_step": completed_id, "to_step": state["steps"][idx + 1]["id"],
            "expected_version": current_version, "validation": audit,
        })
    except Exception as e:
        return {"ok": False, "error": "event_checkpoint_failed",
                "message": "⛔ 无法记录推进检查点，未提交状态变更", "detail": str(e)[:200]}
    state["steps"][idx]["status"] = "done"
    state["steps"][idx + 1]["status"] = "active"
    state["current_step"] = state["steps"][idx + 1]["id"]
    state["last_run"] = {"run_id": run_id, "checkpoint_id": checkpoint["event_id"],
                         "event_hash": checkpoint["event_hash"], "status": "completed"}
    if idempotency_key:
        operations = state.setdefault("_idempotency", {})
        operations[idempotency_key] = {"operation": "advance", "at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                                       "from_step": completed_id, "to_step": state["current_step"], "run_id": run_id}
        while len(operations) > 100:
            operations.pop(next(iter(operations)))
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity(f"管线推进: {state['steps'][idx + 1]['label']}", "P", f"scenario={state.get('scenario','')}")
    # 1b. 交接班快照刷新（refreshHandoffSnapshot，正文不动）
    try:
        if os.path.isfile(os.path.join(workspace, "工程文件", HANDOFF_FILENAME)):
            handoff_refresh_snapshot(workspace)
    except Exception:
        pass
    # 2. 完成步骤产出物指纹（审计 B2）
    if completed:
        for pat in (completed.get("required_artifacts") or []):
            if "*" not in pat and os.path.isfile(os.path.join(workspace, pat)):
                fingerprint_artifact(workspace, pat, completed_id)
    # 4. 文献步骤完成 → PRISMA 流程数据
    if completed_id == "literature_search":
        prisma = generate_prisma_data(workspace)
        if prisma.get("ok") and prisma.get("path"):
            audit["prisma"] = prisma["path"]
    # 5. 步骤完成 → 项目记忆沉淀 + digest
    if completed:
        try:
            body_lines = [f"步骤「{completed.get('label','')}」已完成"]
            if completed.get("allowed"):
                body_lines.append("涉及动作：" + "；".join(completed["allowed"]))
            if completed.get("required_artifacts"):
                body_lines.append("产出物：" + "、".join(completed["required_artifacts"]))
            kb_upsert_entry_body("memory", f"step_{completed_id}_{int(time.time())}.md", "\n".join(body_lines),
                                 {"type": "project_memory", "title": f"完成 {completed.get('label','')}",
                                  "source": "管线推进", "tags": ["step-done"], "project": project_name_for(workspace),
                                  "scope": "project"}, workspace)
            kb_regenerate_digest(workspace)
        except Exception:
            pass
    # 6. 文献步骤完成 → RIS 摄取
    if completed_id == "literature_search":
        try:
            kb_enrich_workspace(workspace)
            kb_regenerate_digest(workspace)
        except Exception:
            pass
    result = {"ok": True, "project_id": state.get("project_id"), "run_id": run_id,
              "checkpoint_id": checkpoint["event_id"], "state_version": state.get("state_version"),
              "current_step": state["current_step"], "label": state["steps"][idx + 1]["label"]}
    if gate and gate["missing"]:
        result["gate"] = {"step": completed_id, "missing": gate["missing"]}
    if warnings:
        result["warnings"] = warnings
    if audit:
        result["audit"] = audit
    return result


def pipeline_advance(workspace, expected_version=None, idempotency_key=None):
    """Serialize each load-check-transition-audit sequence within this server."""
    with _PERSISTENCE_LOCK:
        result = _pipeline_advance_locked(workspace, expected_version, idempotency_key)
    # 2026-11-28：被拒的推进也要留痕。此前只记 accepted，导致"反复被拦却无人处理"
    # 在事件流里完全看不见（ASD 干预研究项目就停在第 2 步两天没有痕迹）。
    try:
        if isinstance(result, dict) and not result.get("ok"):
            append_project_event(workspace, "pipeline.advance.rejected", {
                "error": str(result.get("error") or "")[:80],
                "message": str(result.get("message") or "")[:300],
                "current_step": (pipeline_load(workspace) or {}).get("current_step"),
            })
    except Exception:
        pass
    return result


def pipeline_reopen(workspace, step_id):
    """B1: 重开某步骤重跑，后续已完成步骤标记 stale（工件保留但需重生成）。"""
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline"}
    idx = next((i for i, s in enumerate(state["steps"]) if s["id"] == step_id), -1)
    if idx < 0:
        return {"ok": False, "error": "no_step", "message": f"步骤 {step_id} 不存在"}
    cur_idx = next((i for i, s in enumerate(state["steps"]) if s["id"] == state["current_step"]), -1)
    for i, s in enumerate(state["steps"]):
        if i < idx:
            s["status"] = "done"
        elif i == idx:
            s["status"] = "active"
        elif i < cur_idx or s["status"] == "done":
            s["status"] = "stale"
        else:
            s["status"] = "pending"
    state["current_step"] = step_id
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    stale = [s["id"] for s in state["steps"] if s["status"] == "stale"]
    record_activity(f"重开步骤: {state['steps'][idx]['label']}", "P", f"stale={len(stale)}")
    return {"ok": True, "current_step": step_id, "label": state["steps"][idx]["label"], "stale": stale}


def pipeline_rollback(workspace):
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline"}
    idx = next((i for i, s in enumerate(state["steps"]) if s["id"] == state["current_step"]), -1)
    if idx <= 0:
        return {"ok": False, "error": "at_start"}
    state["steps"][idx]["status"] = "pending"
    state["steps"][idx - 1]["status"] = "active"
    state["current_step"] = state["steps"][idx - 1]["id"]
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity(f"管线回退: {state['steps'][idx - 1]['label']}", "P")
    return {"ok": True, "current_step": state["current_step"], "label": state["steps"][idx - 1]["label"]}


def pipeline_reset(workspace):
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline"}
    for i, s in enumerate(state["steps"]):
        s["status"] = "active" if i == 0 else "pending"
    state["current_step"] = state["steps"][0]["id"]
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity("管线重置到第一步", "P")
    return {"ok": True, "current_step": state["current_step"], "label": state["steps"][0]["label"]}


def pipeline_clear(workspace):
    removed = False
    p = os.path.join(workspace, "工程文件", "00_pipeline_state.json")
    if os.path.exists(p):
        try:
            os.unlink(p)
            removed = True
        except Exception:
            pass
    mp = os.path.join(workspace, "工程文件", "00_bus_manifest.json")
    if os.path.exists(mp):
        try:
            manifest = json.load(open(mp, encoding="utf-8"))
            manifest["checkpoint"] = {
                "phase": "", "phase_label": "未启动管线", "last_action": "",
                "last_updated": time.strftime("%Y-%m-%d %H:%M"),
                "next_action": "在叮咚鸡仪表盘选择研究场景",
                "completed_steps": [], "pending_steps": [],
            }
            _atomic_write_json(mp, manifest)
        except Exception:
            pass
    record_activity("管线清除，重新选择研究类型", "P")
    return {"ok": True, "cleared": removed}


def pipeline_add_step(workspace, after_id, label, module="自定义", allowed=None, required_artifacts=None, blocked_paths=None):
    """Claude 自主添加自定义步骤（深度定制计划）。"""
    import time as _t, random as _r
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline"}
    if state.get("enforcement_mode") == "hard":
        return {"ok": False, "error": "hard_locked", "message": "⛔ 硬约束模式禁止在线修改步骤"}
    step_id = f"custom_{int(_t.time()*1000):x}_{_r.randint(1000,9999)}"
    new_step = {
        "id": step_id,
        "label": label,
        "module": module,
        "status": "pending",
        "allowed": allowed or ["自定义动作"],
        "blocked_paths": blocked_paths or [],
    }
    if required_artifacts:
        new_step["required_artifacts"] = required_artifacts
    idx = -1
    if after_id:
        idx = next((i for i, s in enumerate(state["steps"]) if s["id"] == after_id), -1)
    state["steps"].insert(idx + 1 if idx >= 0 else len(state["steps"]), new_step)
    state["is_custom"] = True
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity(f"Claude添加步骤: {label}", "P")
    return {"ok": True, "step_id": step_id, "current_step": state["current_step"]}


def pipeline_remove_step(workspace, step_id):
    """Claude 自主删除步骤（当前步骤不可删）。"""
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline"}
    if state.get("enforcement_mode") == "hard":
        return {"ok": False, "error": "hard_locked", "message": "⛔ 硬约束模式禁止在线修改步骤"}
    if step_id == state.get("current_step"):
        return {"ok": False, "error": "cannot_remove_current"}
    idx = next((i for i, s in enumerate(state["steps"]) if s["id"] == step_id), -1)
    if idx < 0:
        return {"ok": False, "error": "no_step"}
    label = state["steps"][idx].get("label", "")
    state["steps"].pop(idx)
    state["is_custom"] = True
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity(f"Claude删除步骤: {label}", "P")
    return {"ok": True, "current_step": state["current_step"]}


def pipeline_move_step(workspace, step_id, direction):
    """Claude 自主重排步骤（direction: up/down）。"""
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline"}
    if state.get("enforcement_mode") == "hard":
        return {"ok": False, "error": "hard_locked", "message": "⛔ 硬约束模式禁止在线修改步骤"}
    idx = next((i for i, s in enumerate(state["steps"]) if s["id"] == step_id), -1)
    d = 1 if direction == "down" else -1
    target = idx + d
    if idx < 0 or target < 0 or target >= len(state["steps"]):
        return {"ok": False, "error": "move_out_of_range"}
    cur_id = state["current_step"]
    state["steps"][idx], state["steps"][target] = state["steps"][target], state["steps"][idx]
    state["current_step"] = cur_id
    state["is_custom"] = True
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity(f"Claude重排步骤: {state['steps'][target].get('label','')}", "P")
    return {"ok": True, "current_step": state["current_step"]}


def pipeline_update_step(workspace, step_id, patch):
    """Claude 自主修改步骤内容（label/allowed/required_artifacts/blocked_paths）。"""
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline"}
    if state.get("enforcement_mode") == "hard":
        return {"ok": False, "error": "hard_locked", "message": "⛔ 硬约束模式禁止在线修改步骤"}
    idx = next((i for i, s in enumerate(state["steps"]) if s["id"] == step_id), -1)
    if idx < 0:
        return {"ok": False, "error": "no_step"}
    for k, v in patch.items():
        if k in ("label", "module", "allowed", "required_artifacts", "blocked_paths") and v is not None:
            state["steps"][idx][k] = v
    state["is_custom"] = True
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity(f"Claude修改步骤: {state['steps'][idx].get('label','')}", "P")
    return {"ok": True, "current_step": state["current_step"]}


def pipeline_set_scenario(workspace, scenario=None, keep_done=True, steps=None):
    """修正计划：切换场景模板或替换为自定义步骤，默认保留已完成/待重跑步骤。"""
    state = pipeline_load(workspace)
    if not state:
        return {"ok": False, "error": "no_pipeline",
                "message": "尚无管线；请先 create（支持自动匹配与通用兜底）"}
    if state.get("enforcement_mode") == "hard":
        return {"ok": False, "error": "hard_locked",
                "message": "⛔ 硬约束模式禁止在线修改计划；可用 POST /api/pipeline/set-mode 切回软约束"}
    requested = str(scenario or "").strip()
    custom_steps = _normalize_custom_steps(steps)
    available = [t["id"] for t in scenario_catalog()]
    if custom_steps:
        scenario_id = requested or "custom"
        label = "自定义研究（智能体规划）"
        if scenario_id == GENERIC_SCENARIO:
            label = GENERIC_TEMPLATE["label"]
        elif scenario_id in SCENARIO_TEMPLATES:
            label = SCENARIO_TEMPLATES[scenario_id]["label"]
        tpl_steps = list(custom_steps)
    else:
        tpl = GENERIC_TEMPLATE if requested == GENERIC_SCENARIO else SCENARIO_TEMPLATES.get(requested)
        if not tpl:
            return {"ok": False, "error": "no_match",
                    "message": f"未找到场景模板「{requested}」；可用：{', '.join(available)}；也可传 steps 自定义",
                    "available": available}
        scenario_id, label, tpl_steps = requested, tpl["label"], tpl["steps"]

    old_steps = list(state.get("steps") or [])
    old_by_id = {s.get("id"): s for s in old_steps if s.get("id")}
    keep_cap = bool(keep_done) and not custom_steps
    new_steps, kept_done = [], []
    for src in tpl_steps:
        entry = dict(src)
        prev = old_by_id.get(entry.get("id")) if keep_cap else None
        if prev and prev.get("status") in ("done", "stale"):
            entry["status"] = prev.get("status")
            kept_done.append(entry.get("id"))
        else:
            entry["status"] = "pending"
        new_steps.append(entry)
    if keep_cap:
        ids = {s.get("id") for s in new_steps}
        for s in old_steps:
            if s.get("status") in ("done", "stale") and s.get("id") not in ids:
                extra = dict(s)
                extra["migrated"] = True
                new_steps.append(extra)
                kept_done.append(s.get("id"))
    old_current = state.get("current_step")
    chosen = old_current if any(s.get("id") == old_current and s.get("status") not in ("done", "stale")
                                for s in new_steps) else None
    if chosen is None:
        chosen = next((s.get("id") for s in new_steps if s.get("status") not in ("done", "stale")), None)
    if chosen is None:
        chosen = new_steps[-1].get("id")
    for s in new_steps:
        if s.get("status") in ("done", "stale"):
            continue
        s["status"] = "active" if s.get("id") == chosen else "pending"
    state["steps"] = new_steps
    state["scenario"] = scenario_id
    state["scenario_label"] = label
    state["scenario_source"] = "custom" if custom_steps else "template-switch"
    state["is_custom"] = bool(custom_steps) or bool(state.get("is_custom"))
    state["current_step"] = chosen
    pipeline_save(workspace, state)
    pipeline_sync_manifest(workspace, state)
    record_activity(f"修正计划: {label}", "P", f"kept_done={len(kept_done)}")
    return {"ok": True, "scenario": scenario_id, "label": label, "current_step": chosen,
            "kept_done": kept_done, "steps": len(new_steps),
            "message": f"计划已切换为「{label}」" + (f"，保留 {len(kept_done)} 个已完成步骤" if kept_done else "")}
