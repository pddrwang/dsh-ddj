#!/usr/bin/env Rscript
# r_plot_check.R — R 科研绘图栈体检 + 样例渲染（由 ddj_plot_check.py 调用）
# 用法: Rscript r_plot_check.R [render_dir]   # 无参数仅查版本
suppressPackageStartupMessages({
  for (p in c("ggplot2","ggpubr","patchwork","cowplot","ggsci","forestplot","metafor",
              "pheatmap","survminer","EnhancedVolcano","PRISMA2020","forestploter",
              "ggVennDiagram","qqman","circlize","ComplexHeatmap")) {
    ok <- requireNamespace(p, quietly = TRUE)
    cat(sprintf("%s:%s\n", p, if (ok) as.character(packageVersion(p)) else "MISSING"))
  }
})

args <- commandArgs(trailingOnly = TRUE)
if (length(args) < 1) quit(save = "no")

out <- args[[1]]
dir.create(out, showWarnings = FALSE, recursive = TRUE)
render_ok <- c()

# --- EnhancedVolcano 火山图 ---
if (requireNamespace("EnhancedVolcano", quietly = TRUE) &&
    requireNamespace("ggplot2", quietly = TRUE)) {
  suppressPackageStartupMessages(library(EnhancedVolcano))
  set.seed(1); n <- 500
  res <- data.frame(log2FoldChange = rnorm(n, 0, 1.5), pvalue = runif(n)^8,
                    row.names = paste0("gene", seq_len(n)))
  res$pvalue[1:20] <- 1e-12; res$log2FoldChange[1:20] <- c(rep(2.5,10), rep(-2.5,10))
  p <- EnhancedVolcano(res, lab = rownames(res), x = "log2FoldChange", y = "pvalue",
                       pCutoff = 0.05, FCcutoff = 1, legendPosition = "none")
  ggplot2::ggsave(file.path(out, "R1_volcano.png"), p, width = 6, height = 5, dpi = 300)
  render_ok <- c(render_ok, "EnhancedVolcano")
}

# --- PRISMA2020 流程图（grViz htmlwidget；PNG 需 webshot2 + Chrome） ---
if (requireNamespace("PRISMA2020", quietly = TRUE)) {
  suppressPackageStartupMessages(library(PRISMA2020))
  csv <- system.file("extdata", "PRISMA.csv", package = "PRISMA2020")
  data <- PRISMA_data(read.csv(csv))
  widget <- PRISMA_flowdiagram(data, fontsize = 12, interactive = TRUE)
  html_out <- file.path(out, "R2_prisma.html")
  suppressPackageStartupMessages(library(htmlwidgets))
  saveWidget(widget, html_out, selfcontained = FALSE)
  png_ok <- FALSE
  if (requireNamespace("webshot2", quietly = TRUE)) {
    chrome <- Sys.glob(c("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
                         "/Applications/Chromium.app/Contents/MacOS/Chromium"))
    if (length(chrome)) {
      Sys.setenv(CHROME_BIN = chrome[1])
      tryCatch({
        suppressPackageStartupMessages(library(webshot2))
        webshot2::webshot(html_out, file.path(out, "R2_prisma.png"), vwidth = 1000, vheight = 1400)
        png_ok <- file.exists(file.path(out, "R2_prisma.png"))
      }, error = function(e) cat(sprintf("[WARN] PRISMA webshot 失败: %s\n", conditionMessage(e))))
    }
  }
  render_ok <- c(render_ok, if (png_ok) "PRISMA2020" else "PRISMA2020(html)")
}

# --- forestploter 森林图 ---
if (requireNamespace("forestploter", quietly = TRUE) &&
    requireNamespace("metafor", quietly = TRUE)) {
  suppressPackageStartupMessages({ library(forestploter); library(metafor) })
  dat <- escalc(measure = "RR", ai = tpos, bi = tneg, ci = cpos, di = cneg, data = dat.bcg)
  fit <- rma(yi, vi, data = dat, method = "REML")
  plot_data <- data.frame(label = "Summary")
  p <- forestploter::forest(plot_data,
                            est = as.numeric(exp(fit$b)),
                            lower = as.numeric(exp(fit$ci.lb)),
                            upper = as.numeric(exp(fit$ci.ub)),
                            ci_column = 1, ref_line = 1, xlab = "Risk Ratio (95% CI)")
  ggplot2::ggsave(file.path(out, "R3_forest.png"), p, width = 7, height = 3, dpi = 300)
  render_ok <- c(render_ok, "forestploter")
}

# --- ComplexHeatmap 热图 ---
if (requireNamespace("ComplexHeatmap", quietly = TRUE) &&
    requireNamespace("circlize", quietly = TRUE)) {
  suppressPackageStartupMessages({ library(ComplexHeatmap); library(circlize) })
  set.seed(2); mat <- matrix(rnorm(60 * 12), 60, 12)
  colnames(mat) <- paste0("S", 1:12); rownames(mat) <- paste0("G", 1:60)
  # macOS quartz png 在特定加载组合下不落盘 → 改用 ragg::agg_png（跨平台稳定）
  ragg::agg_png(file.path(out, "R4_heatmap.png"), width = 1600, height = 1400, res = 300)
  Heatmap(mat, name = "z-score", col = colorRamp2(c(-2, 0, 2), c("navy", "white", "firebrick3")),
          show_row_names = FALSE, show_column_names = TRUE,
          top_annotation = HeatmapAnnotation(Group = rep(c("Ctrl", "Trt"), each = 6)))
  dev.off()
  render_ok <- c(render_ok, "ComplexHeatmap")
}

# --- survminer KM 曲线 ---
if (requireNamespace("survminer", quietly = TRUE) &&
    requireNamespace("survival", quietly = TRUE)) {
  suppressPackageStartupMessages({ library(survminer); library(survival) })
  fit <- survfit(Surv(time, status) ~ x, data = aml)
  p <- ggsurvplot(fit, data = aml, pval = TRUE, risk.table = TRUE, conf.int = TRUE)
  ggplot2::ggsave(file.path(out, "R5_survival.png"), plot = p$plot, width = 7, height = 5, dpi = 300)
  render_ok <- c(render_ok, "survminer")
}

# --- ggVennDiagram Venn ---
if (requireNamespace("ggVennDiagram", quietly = TRUE)) {
  suppressPackageStartupMessages(library(ggVennDiagram))
  x <- list(A = letters[1:10], B = letters[6:15], C = letters[11:20])
  p <- ggVennDiagram(x, label_alpha = 0)
  ggplot2::ggsave(file.path(out, "R6_venn.png"), p, width = 6, height = 5, dpi = 300)
  render_ok <- c(render_ok, "ggVennDiagram")
}

# --- qqman Manhattan / Q-Q ---
if (requireNamespace("qqman", quietly = TRUE)) {
  suppressPackageStartupMessages(library(qqman))
  png(file.path(out, "R7_manhattan.png"), width = 2000, height = 1200, res = 300)
  manhattan(gwasResults, chr = "CHR", bp = "BP", snp = "SNP", p = "P",
            suggestiveline = -log10(1e-5), genomewideline = -log10(5e-8))
  dev.off()
  png(file.path(out, "R8_qq.png"), width = 1200, height = 1200, res = 300)
  qq(gwasResults$P)
  dev.off()
  render_ok <- c(render_ok, "qqman")
}

cat(sprintf("RENDER_OK: %s\n", paste(render_ok, collapse = ", ")))
