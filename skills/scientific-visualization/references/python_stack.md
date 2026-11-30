# Python 绘图栈（~/ddj/venvs/ds-stats）

| 包 | 版本 | 用途 |
|---|---|---|
| matplotlib | 3.11.1 | 底层绘图 |
| seaborn | 0.13.2 | 统计图 |
| plotly | 6.9.0 | 交互图 |
| scienceplots | 2.2.2 | 期刊样式 |
| statannotations | 0.7.2 | 显著性标注 |
| upsetplot | 0.9.0 | UpSet |
| pycirclize | 1.10.1 | Circos/和弦图 |
| lifelines | 0.30.3 | 生存分析 |
| pandas / numpy / scipy | 2.3.3 / 2.4.6 / 1.18.0 | 数据 |
| statsmodels / scikit-learn | 0.14.6 / 1.9.0 | 统计/ML |
| pymc / arviz | 6.2.0 / 1.2.0 | 贝叶斯 |

## 安装（补包）
```bash
~/ddj/venvs/ds-stats/bin/python -m pip install <pkg>
```
> venv 由旧路径（~/.claude/venvs/ds-stats）迁移到 ~/ddj/venvs/ds-stats，pip 入口脚本曾指向旧解释器；若 `pip` 报 bad interpreter，用 `python -m pip install --force-reinstall pip` 修复，或始终用 `python -m pip`。

## 关键用法备忘
- SciencePlots: `import scienceplots`（必须先于 style.use）；样式含 science/nature/ieee/grid
- statannotations: `Annotator(ax, pairs, data=df, x=, y=)` → `.configure(test=).apply_test().annotate()`
- upsetplot: `from_contents(dict)` 或 `from_memberships(list)` 构造数据；`UpSet(df, subset_size='count', show_counts=True)`
- pycirclize: `Circos(dict, space=3)`；`sector.add_track((95,100))`；`circos.savefig(..., dpi=300)`
