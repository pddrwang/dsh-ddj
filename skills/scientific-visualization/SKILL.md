---
name: scientific-visualization
description: Publication-ready scientific figures for biomedical research. Covers journal styles (SciencePlots), volcano (EnhancedVolcano), forest plots (forestploter/metafor/forestplot), heatmaps (ComplexHeatmap/pheatmap), survival curves (survminer), UpSet plots, Circos/chord diagrams (pyCirclize), Venn (ggVennDiagram), Manhattan/Q-Q (qqman) and PRISMA 2020 flow diagrams. Use when producing manuscript figures, systematic-review flow diagrams, or multi-panel publication figures; for low-level control use matplotlib; for quick statistical plots use seaborn; for interactive figures use plotly.
allowed-tools:
  - Read
  - Write
  - Bash
license: https://github.com/garrettj403/SciencePlots/blob/master/LICENSE
compatibility: Python 3.12 venv ~/ddj/venvs/ds-stats (matplotlib 3.11+, seaborn 0.13+, scienceplots 2.2+, pycirclize 1.10+); R 4.5+ (ggplot2 3.5+, EnhancedVolcano, PRISMA2020, forestploter, ComplexHeatmap, survminer, qqman)
metadata: {"version": "1.0", "skill-author": "DingDongJi"}
---

# Scientific Visualization（科研绘图）

面向生物医学研究的出版级科研绘图模块，统一调度 Python（matplotlib 生态）与 R（ggplot2 生态）两套绘图栈。本 skill 覆盖论文图（森林图/火山图/热图/生存曲线/Manhattan/UpSet/Circos）与系统综述图（PRISMA 2020 流程），并直接对接叮咚鸡审计链中的 PRISMA 数据。

## 何时使用

- 需要**出版级成品图**（期刊样式、300+ DPI、字体/尺寸符合投稿规范）
- 系统综述/Meta 分析：PRISMA 2020 流程图、森林图、漏斗图
- 组学分析：火山图、热图、UpSet、Circos、Manhattan/Q-Q
- 临床研究：KM 生存曲线、森林图（HR/OR）
- 需要**统计显著性标注**的统计图（箱线图/小提琴图/点图）

## 工具选型速查（详细目录见 references/plot_type_catalog.md）

| 需求 | 首选工具 | 语言 | 说明 |
|---|---|---|---|
| 期刊样式（Nature/Science/IEEE） | `scienceplots` | PY | `import scienceplots; plt.style.use('nature')` |
| 统计显著性标注 | `statannotations` | PY | seaborn 图加 `* / ** / ns` |
| 集合交集（>3 集合） | `upsetplot` | PY | 比 Venn 更易读 |
| Circos / 和弦图 | `pycirclize` | PY | 基因组圈图、基因-样本关系 |
| 森林图（metafor 结果） | `forestploter` | R | 表格化布局，最灵活 |
| 森林图（快速） | `forestplot` | R | 简单场景 |
| 火山图（出版级） | `EnhancedVolcano` | R | 差异表达分析标配 |
| 热图（大规模/注释） | `ComplexHeatmap` | R | 行/列注释、分面 |
| 热图（快速） | `pheatmap` | R | 轻量 |
| KM 生存曲线 | `survminer` | R | `ggsurvplot` + 风险表 |
| Venn（2-5 集合） | `ggVennDiagram` | R | 优雅、可定制 |
| Manhattan / Q-Q | `qqman` | R | GWAS 标配 |
| PRISMA 2020 流程图 | `PRISMA2020` | R | 交互式，对接审计链 |
| 多面板拼图 | `patchwork` / `cowplot` | R | `p1 + p2 + plot_layout()` |

## 运行环境（固定绝对路径）

```bash
PY=~/ddj/venvs/ds-stats/bin/python        # Python 3.12 绘图栈
RS=/usr/local/bin/Rscript                  # R 4.5 绘图栈
$PY -c "import scienceplots, upsetplot, statannotations, pycirclize; print('py ok')"
$RS -e 'library(PRISMA2020); library(forestploter); library(survminer); cat("r ok\n")'
```

> 注意：`scienceplots` 自 v2.0 起必须先 `import scienceplots` 再 `plt.style.use('science')`，否则样式加载失败。

## 常用工作流

### 1. 期刊样式出图（Python）
```python
import scienceplots, matplotlib.pyplot as plt, numpy as np
plt.style.use('nature')            # 可选: science, ieee, grid, retina
fig, ax = plt.subplots(figsize=(3.5, 2.6))   # 双栏图宽 ~3.5in
x = np.linspace(0, 2*np.pi, 200)
ax.plot(x, np.sin(x), label='sin')
ax.set_xlabel('x'); ax.set_ylabel('y'); ax.legend()
fig.savefig('figure.png', dpi=300, bbox_inches='tight')
```

### 2. 统计显著性标注（Python）
```python
import seaborn as sns
from statannotations.Annotator import Annotator
df = sns.load_dataset('tips')
ax = sns.boxplot(data=df, x='day', y='total_bill')
pairs = [('Thur', 'Fri'), ('Thur', 'Sun'), ('Fri', 'Sun')]
Annotator(ax, pairs, data=df, x='day', y='total_bill').configure(test='Mann-Whitney').apply_test().annotate()
```

### 3. UpSet 集合交集（Python）
```python
import pandas as pd
from upsetplot import UpSet, from_contents
contents = {'A': {'a','b','c'}, 'B': {'b','c','d'}, 'C': {'c','e'}}
df = from_contents(contents)   # 或 from_memberships(...)
UpSet(df, subset_size='count').plot()   # 注意: matplotlib 3.11 下勿开 show_counts，见 catalog
```

### 4. Circos / 和弦图（Python）
```python
from pycirclize import Circos
sectors = {'chr1': 200, 'chr2': 150, 'chr3': 120}
circos = Circos(sectors, space=3)
for sector in circos.sectors:
    track = sector.add_track((95, 100)); track.axis(fc='lightblue')
    track.xticks_by_interval(50)
circos.savefig('circos.png', dpi=300)
```

### 5. PRISMA 2020 流程图（R，对接审计链）
叮咚鸡审计链会在文献步骤后生成 PRISMA 流程数据；用本包直接出图：
```r
library(PRISMA2020)
data <- read.csv(system.file("extdata", "PRISMA.csv", package = "PRISMA2020"))
data <- PRISMA_data(data)
PRISMA_flowdiagram(data, fontsize = 12, interactive = FALSE)
# 保存: ggsave / 或 interactive=TRUE 得 HTML（visNetwork）
```

### 6. 火山图（R）
```r
library(EnhancedVolcano)
res <- read.csv("deseq2_results.csv", row.names = 1)  # log2FoldChange, pvalue
EnhancedVolcano(res, lab = rownames(res), x = "log2FoldChange", y = "pvalue",
                pCutoff = 0.05, FCcutoff = 1, title = "Volcano")
```

### 7. 森林图（R，metafor 结果）
```r
library(metafor); library(forestploter)
fit <- rma(yi, vi, data = dat, method = "REML")      # 或 rma.glmm / rma.mv
est <- data.frame(est = exp(fit$b), lo = exp(fit$ci.lb), hi = exp(fit$ci.ub),
                  row.names = c("Summary"))
forestploter::forest(est, est = c(NA, est$est), lower = c(NA, est$lo), upper = c(NA, est$hi),
                     ref_line = 1, xlab = "Odds Ratio (95% CI)")
```

### 8. 热图 + 注释（R）
```r
library(ComplexHeatmap); library(circlize)
Heatmap(as.matrix(mat), name = "z-score",
        col = colorRamp2(c(-2, 0, 2), c("navy", "white", "firebrick3")),
        show_row_names = FALSE, top_annotation = HeatmapAnnotation(Group = group))
```

### 9. KM 生存曲线（R）
```r
library(survival); library(survminer)
fit <- survfit(Surv(time, status) ~ group, data = df)
ggsurvplot(fit, data = df, pval = TRUE, risk.table = TRUE, conf.int = TRUE)
```

### 10. Manhattan / Q-Q（R）
```r
library(qqman)
manhattan(gwas_df, chr = "CHR", bp = "BP", snp = "SNP", p = "P")
qq(gwas_df$P)
```

### 11. Venn（R）
```r
library(ggVennDiagram)
ggVennDiagram(list(A = a, B = b, C = c), label_alpha = 0)
```

## 质量规范（叮咚鸡绘图纪律）

1. **出图前先确认目标期刊图宽**：双栏 ~3.5in，单栏 ~7in；`dpi=300`+，矢量优先（PDF/SVG，R 用 `cairo_pdf`）。
2. **配色**：色盲友好（viridis / ggsci 期刊配色，`scale_color_npg()` 等），避免彩虹色阶。
3. **字体**：统一 Arial/Helvetica；中文图须设置中文字体（macOS: `Arial Unicode MS` 或 `PingFang SC`）。
4. **统计标注**：先确定检验方法（Mann-Whitney/t-test/ANOVA），再上 `statannotations` 或 `ggpubr::stat_compare_means`；注明 `ns / * / ** / ***` 阈值。
5. **PRISMA 图**：数据必须来自审计链（`工程文件/` 下检索日志/PRISMA 流程数据），不编造筛选数字。
6. **验证**：交付前跑 `~/ddj/tools/ddj_plot_check.py --render` 确认整栈可出图；图放入 `结果文件/figures/`。

## Quick Reference Scripts

- `scripts/style_configurator.py` — 一键验证/配置 SciencePlots 期刊样式并渲染样例图
- `scripts/render_samples.py` — 渲染全部绘图栈的验证样例（期刊样式/显著性/UpSet/Circos）
- `scripts/prisma_flowdiagram.R` — 从审计链 PRISMA 数据生成 PRISMA 2020 流程图

## Detailed References

- `references/plot_type_catalog.md` — 12 类科研图完整选型目录（含 R/PY 双栈替代方案）
- `references/python_stack.md` — Python 绘图栈用法要点与版本
- `references/r_stack.md` — R 绘图栈用法要点与版本

## 与其他 skill 的关系

- `matplotlib` / `seaborn`：底层微调（坐标轴、样式、布局）时降级使用
- `statistical-analysis`：统计检验方法选择先于显著性标注
- `literature-search` / 审计链：PRISMA 数据来源
- `scientific-writing`：图片编号/图注规范
