---
name: protein-analysis
description: 蛋白质序列综合分析（Open-Rosalind）— 基础统计（长度/组成/分子量）+ 突变评估 + 蛋白注释，所有结论附 UniProt 溯源。
license: MIT
metadata: {"source": "open-rosalind", "version": "v1-merged"}
---

# Protein Analysis

## Overview
蛋白质序列综合分析：基础统计（长度、氨基酸组成、近似分子量）、突变评估（错义/移码影响）、蛋白注释（UniProt 检索）。

## 输入参数
- `sequence`（必填）：蛋白序列
- `mutation`（可选）：突变描述（如 "p.V600E"），评估影响
- `uniprot_id`（可选）：UniProt accession，用于注释

## 输出
- `records`：统计记录数组；`n_records`：条数

## 执行方式（已带可运行脚本）
```bash
python ~/ddj/skills/protein-analysis/scripts/protein_analysis.py \
  --sequence "MVLSPADKTNVKAAWGKVGAHAGEYGAEALERMFLSFPTTKTYFPHF" \
  [--mutation p.V600E] [--uniprot-id P69905] [--json]
```
脚本使用 Biopython：长度/组成/分子量；突变仅做位置与参考残基校验（功能影响需结构与文献，不直接推断）；`--uniprot-id` 调用 UniProt REST 取注释。

## 溯源要求
每条结论附 UniProt accession / PMID / 工具输出。
