# 科研图选型目录（12 类）

> 每类给出 首选工具 → 备选，附关键调用签名。Python 用 `~/ddj/venvs/ds-stats/bin/python`，R 用 `/usr/local/bin/Rscript`。

## 1. 期刊样式 / 通用图表
- 首选: `scienceplots` (PY, v2.2.2) — `import scienceplots; plt.style.use('science'|'nature'|'ieee'|'grid')`
- 备选: matplotlib 手写 rcParams；`ProPlot` (PY, 备选未装)
- 要点: v2.0+ 必须先 import scienceplots；`plt.style.available` 可列出全部样式

## 2. 统计显著性标注
- 首选: `statannotations` (PY, v0.7.2) — `from statannotations.Annotator import Annotator`
- 备选: R `ggpubr::stat_compare_means`
- 要点: `configure(test='Mann-Whitney'|'t-test_welch'|'ANOVA')`；`format='star'` 输出 `*/**/***/ns`

## 3. 集合交集（UpSet）
- 首选: `upsetplot` (PY, v0.9.0) — `from upsetplot import UpSet, from_contents, from_memberships`
- 备选: R `UpSetR`（未装）；Venn（见第 10 类）
- 要点: >3 集合时比 Venn 可读；子集计数显示在柱状图 y 轴刻度
- 坑: upsetplot 0.9 + matplotlib 3.11 下 `show_counts=True` 触发 `convert_xunits` 数组错误，禁用即可；数量可直接标注用 `ax.text` 手写

## 4. Circos / 和弦图
- 首选: `pycirclize` (PY, v1.10.1) — `from pycirclize import Circos`
- 备选: R `circlize` (v0.4+)
- 要点: `sectors` 为 dict {名称: 长度}；`ChordDiagram` 直接画矩阵和弦图

## 5. 森林图（Meta 分析）
- 首选: `forestploter` (R, v1.1.4) — 表格化布局，支持 metafor 结果
- 备选: `forestplot` (R, 已装) / `meta::forest`；PY `forestplot` 包（未装）
- 要点: `forestploter::forest(est, lower=, upper=, ref_line=1, xlab=...)`；可加分组行/文字列

## 6. 火山图（差异表达）
- 首选: `EnhancedVolcano` (R, Bioconductor) — `EnhancedVolcano(res, lab=, x=, y=, pCutoff=, FCcutoff=)`
- 备选: ggplot2 手写 + `ggrepel`
- 要点: 入参列名 `log2FoldChange` / `pvalue`（或 padj）；`selectLab=` 高亮基因

## 7. 热图
- 首选: `ComplexHeatmap` (R, Bioconductor) + `circlize::colorRamp2`
- 备选: `pheatmap` (R, 已装)；PY `seaborn.clustermap`
- 要点: 大矩阵关闭行名 `show_row_names=FALSE`；注释用 `HeatmapAnnotation`

## 8. KM 生存曲线
- 首选: `survminer` (R, 已装) — `ggsurvplot(fit, data=, pval=TRUE, risk.table=TRUE, conf.int=TRUE)`
- 备选: PY `lifelines` (v0.30.3, 已装) `plot_km_survival_function`
- 要点: 先 `survival::survfit(Surv(time, status) ~ group)`；多组两两 p 值用 `pval.method`

## 9. Manhattan / Q-Q（GWAS）
- 首选: `qqman` (R, v0.1.9) — `manhattan(gwas, chr=, bp=, snp=, p=)` / `qq(p)`
- 备选: PY `manhattanpy`（未装）
- 要点: 建议列名小写 `CHR BP SNP P`；`suggestiveline=-log10(1e-5)`

## 10. Venn（2-5 集合）
- 首选: `ggVennDiagram` (R, v1.5.7) — `ggVennDiagram(list(A=, B=, C=))`
- 备选: PY `matplotlib_venn`（未装）；UpSet（第 3 类）
- 要点: >3 集合谨慎使用，可读性下降

## 11. PRISMA 2020 流程图（系统综述）
- 首选: `PRISMA2020` (R, v1.1.4) — `PRISMA_data()` + `PRISMA_flowdiagram()`
- 备选: 手动 drawio / matplotlib 绘制
- 要点: **数据必须来自叮咚鸡审计链**（检索日志/PRISMA 流程数据），不编造筛选数字；`interactive=TRUE` 输出 visNetwork HTML

## 12. 多面板拼图
- 首选: `patchwork` (R, 已装) — `p1 + p2 + plot_layout(ncol=2)`；`cowplot::plot_grid`
- 备选: PY `matplotlib.subplots` / `gridspec`
- 要点: 统一字号/图例位置；`tag_levels='A'` 自动加 A/B/C 标签

## 双栈替代关系速查
| 需求 | PY 方案 | R 方案 |
|---|---|---|
| 通用统计图 | seaborn + statannotations | ggplot2 + ggpubr |
| 森林图 | forestplot (未装) | forestploter / forestplot |
| 热图 | seaborn.clustermap | ComplexHeatmap / pheatmap |
| 生存曲线 | lifelines | survminer |
| Circos | pycirclize | circlize |
| PRISMA | — | PRISMA2020 |
| GWAS | — | qqman |
