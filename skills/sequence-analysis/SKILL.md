---
name: sequence-analysis
description: 核酸/蛋白序列综合分析（Open-Rosalind）— 类型检测（DNA/RNA/Protein）+ 双序列比对 + kmer 统计。
license: MIT
metadata: {"source": "open-rosalind", "version": "v1-merged"}
---

# Sequence Analysis

## Overview
序列综合分析：类型检测（按字母表判定 DNA/RNA/Protein）、双序列比对（pairwise2）、kmer 组成统计。

## 输入参数
- `sequence`（必填）：序列
- `sequence2`（可选）：第二序列，用于比对
- `k`（可选）：kmer 长度，默认 3

## 输出
- `records`：结果数组（类型/比对得分/kmer 频次）；`n_records`：条数

## 执行方式（已带可运行脚本）
```bash
python ~/ddj/skills/sequence-analysis/scripts/sequence_analysis.py \
  --sequence "ATGCGTACGTAG" [--sequence2 "ATGCGTAGGTAG"] [--k 3] [--json]
```
脚本使用 Biopython（ds-stats 环境已安装）：类型检测、PairwiseAligner 比对、k-mer 频次统计。

## 溯源要求
计算类结论注明输入序列摘要；比对结果附方法参数。
