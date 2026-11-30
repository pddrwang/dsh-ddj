# R 绘图栈（R 4.5.2，/usr/local/bin/Rscript）

| 包 | 版本 | 用途 |
|---|---|---|
| ggplot2 | 3.5.x | 底层绘图 |
| ggpubr | 0.6.x | 统计标注（stat_compare_means） |
| patchwork / cowplot | 1.3.x / 1.1.x | 多面板拼图 |
| ggsci | 3.x | 期刊配色（npg/lancet/jama） |
| forestplot / forestploter | 1.1.4 | 森林图 |
| metafor | 4.x | Meta 分析（rma 系列） |
| pheatmap / ComplexHeatmap | 1.0.x / 2.x | 热图 |
| survminer | 0.5.x | KM 生存曲线 |
| EnhancedVolcano | 1.2x | 火山图 |
| PRISMA2020 | 1.1.4 | PRISMA 2020 流程 |
| ggVennDiagram | 1.5.7 | Venn |
| qqman | 0.1.9 | Manhattan/Q-Q |
| circlize | 0.4.x | Circos |

## 安装（补包）
```bash
# CRAN
Rscript -e 'install.packages(c("PRISMA2020","forestploter","ggVennDiagram","qqman"), repos="https://cloud.r-project.org")'
# Bioconductor
Rscript -e 'BiocManager::install(c("EnhancedVolcano","circlize","ComplexHeatmap"), ask=FALSE)'
```

## 关键用法备忘
- PRISMA2020: `PRISMA_data(df)` 校验必填列 → `PRISMA_flowdiagram(data)`；列名须匹配模板（identification/screening/eligibility/included 字段）
- forestploter: `forestploter::forest(est, lower, upper, ref_line=1)`；支持 `ci_column=` 指定置信区间列
- EnhancedVolcano: 输入 data.frame 需含 `log2FoldChange` + `pvalue`（或自定义 x/y 列名）
- ComplexHeatmap: `colorRamp2(c(-2,0,2), c("navy","white","firebrick3"))`；`HeatmapAnnotation()` 做分组注释
- survminer: `ggsurvplot(fit, data=, pval=TRUE, risk.table=TRUE)`；多组用 `palette="npg"`
- qqman: `manhattan()`/`qq()`；列名建议 `CHR BP SNP P`
