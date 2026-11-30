---
name: systematic-review-meta-analysis
description: 系统综述与Meta分析全流程技能 — 从文献检索到手稿生成的通用规范，适用于生物医学/流行病学研究
metadata:
  type: reference
  skill_type: user
---

# 系统综述与Meta分析 — 通用技能规范

## 触发条件

当用户提出需要结构化系统综述（Systematic Review）、Meta分析、网状Meta分析（NMA）、证据综合或PRISMA合规手稿的研究任务时激活。

---

## 一、项目文件管理规范

### 1.1 目录结构

```
项目根目录/
├── 工程文件/                          # 所有可执行代码（唯一文档出口）
│   ├── run_analysis.R                 # R主控脚本（一键全流程）
│   ├── module1_descriptive.R          # M1: 纳入研究特征 + PRISMA流程
│   ├── module2_association.R          # M2: 配对Meta分析 + 森林图/漏斗图
│   ├── module3_nma.R                  # M3: 网状Meta分析（如适用）
│   ├── module4_mechanistic.R          # M4: 机制/定性证据综合
│   ├── generate_manuscript.py         # DOCX手稿生成器（唯一文档出口）
│   ├── extract_refs.py                # RIS文献元数据提取工具
│   └── batch_search.py                # 批量多库检索脚本
│
├── 结果文件/
│   ├── PROJECT_literature.ris         # EndNote兼容RIS文献库
│   ├── PROJECT_Manuscript_v1_EN.docx   # 英文手稿
│   ├── PROJECT_Manuscript_v1_ZH.docx   # 中文手稿（严格互译）
│   └── PROJECT_Protocol_v1.docx       # PROSPERO研究方案
│
├── 结果文件/figures/                  # 图表输出（PNG/PDF）
│   ├── prisma_flow.png                # PRISMA流程图
│   ├── forest_topicA.png              # 森林图
│   ├── funnel_topicA.png              # 漏斗图
│   ├── baujat_topicA.png              # Baujat图（异质性诊断）
│   └── network_topicD.png             # 网络图（NMA）
│
├── 结果文件/tables/                   # 表格输出（CSV）
│   ├── meta_summary.csv               # Meta分析汇总
│   ├── grade_profile.csv              # GRADE证据概要
│   ├── prisma_flow.csv                # PRISMA计数
│   └── sensitivity_*.csv              # 敏感性分析
│
└── .gitignore                          # 排除.Rhistory, .DS_Store, 中间文件
```

### 1.2 命名约定

```
工程文件：module<N>_<功能>.<ext>       （例：module2_association.R）
手稿文件：PROJECT_Manuscript_v<N>_<LANG>.docx
文献库：  PROJECT_literature.ris
图表文件：<type>_<topic>_<version>.png （例：forest_topicB_RA_v2.png）
```

---

## 二、文献检索与筛选规范

### 2.1 多库检索矩阵

| 数据库 | 覆盖范围 | 检索方式 | 备注 |
|--------|---------|---------|------|
| PubMed/MEDLINE | 1950– | ai4scholar MCP / WebSearch | MeSH + 自由文本 |
| Embase | 1947– | WebSearch / 代理 | 欧洲文献优势 |
| Web of Science | 1973– | WebSearch | 引用追踪 |
| Scopus | 1996– | WebSearch | 覆盖面广 |
| PsycINFO | 1967– | WebSearch | 精神/行为科学 |
| CNKI/万方 | 1979– | WebSearch / 中文阅读者 | 中文文献 |

### 2.2 检索策略模板

**PubMed核心检索式**（PICO三概念块）：
```
(#1 Population terms) AND (#2 Exposure/Intervention terms) AND (#3 Outcome terms)
```

具体示例：
```
("Disease A"[Mesh] OR diseaseA[tiab] OR synonym1[tiab])
AND ("Disease B"[Mesh] OR diseaseB[tiab] OR synonym2[tiab])
AND (child*[tiab] OR pediatric[tiab] OR adolescent*[tiab])
```

**关键要求**：
- 同时使用MeSH词和自由文本关键词
- 无语种限制
- 手工筛查纳入文献的参考文献列表
- 检索ClinicalTrials.gov和WHO ICTRP

### 2.3 双人独立筛选

```
标题/摘要筛选：  κ ≥ 0.80（推荐Rayyan平台）
全文筛选：      κ ≥ 0.85
分歧解决：      协商一致 → 第三方仲裁
```

---

## 三、Meta分析技术规范

### 3.1 效应量提取

```r
# 从已发表森林图反推SE
SE_lnOR = (ln_UL - ln_LL) / (2 × 1.96)

# 效应量：二分类→OR/RR/HR，连续→SMD/MD
# HR≈OR仅在低发生率假设下成立（需敏感性分析）
```

### 3.2 R分析模板

```r
library(metafor)

# 基础模型
res <- rma(yi, sei = sei, data = dat, method = "REML")

# 关键输出
exp(res$b)         # 合并OR
exp(res$ci.lb)     # 95%CI下限
exp(res$ci.ub)     # 95%CI上限
predict(res)       # 预测区间（I²>50%时报告）
res$I2             # 异质性百分比
baujat(res)        # Baujat图—异质性来源诊断
```

### 3.3 异质性处理决策树

```
I² ≤ 30%  → 低异质性，可合并
I² 30-50% → 中度异质性，报告预测区间，探索亚组
I² 50-75% → 高度异质性，亚组分析/荟萃回归
I² > 75%  → 不可合并。改用效应方向图+叙事综合

预测区间跨越1.0 → 合并估计不可靠，应明确警示
效应范围从保护性到有害性 → 疾病特异性估计优于合并估计
```

### 3.4 敏感性分析清单

- [ ] 逐项剔除（leave-one-out）——阈值：排除后OR偏移≥10%
- [ ] 排除HR估计值（仅保留OR/RR来源）
- [ ] 排除高偏倚风险研究（ROBINS-I严重）
- [ ] 排除非重叠来源（应对meta-meta分析问题）
- [ ] 每项研究一个估计值（应对多重计数）
- [ ] Baujat图识别异质性驱动因素

### 3.5 发表偏倚评估

```
≥10项原始研究 → 漏斗图 + Egger回归
5-9项研究    → 仅漏斗图目测 + 定性讨论
<5项研究     → 仅定性讨论，不进行检验
```

### 3.6 NMA适用性判断

```
网状Meta分析的前提：
1. 存在 ≥3 个治疗节点的连接网络
2. 每个比较至少有 ≥1 项RCT
3. 网络中存在闭合环（允许不一致性检验）

不满足上述任一条件 → 降级为定性证据图谱
仅1项RCT的双节点网络 → 不构成NMA，仅报告原始试验结果
```

---

## 四、证据质量评价

### 4.1 偏倚风险工具矩阵

| 工具 | 适用设计 | 关键维度 |
|------|---------|---------|
| ROBINS-I | 非随机干预/队列 | 混杂/选择/分类/偏离/缺失/测量/报告 |
| RoB 2 | RCT | 随机化/偏离/缺失/测量/报告 |
| JBI Checklist | 横断面/病例系列 | 抽样/测量/混杂/统计 |
| QUADAS-2 | 诊断准确性 | 选择/待评试验/金标准/流程 |

### 4.2 GRADE证据概要

| 起点 | 降级因素(每项−1) | 升级因素(每项+1) |
|------|-------------------|-------------------|
| RCT → 高 | 偏倚风险 | 效应量大(RR>2或<0.5) |
| 观察性 → 低 | 不一致性(I²>50%) | 剂量-反应梯度 |
| | 间接性(PICO不匹配) | 合理混杂会降低效应 |
| | 不精确性(CI宽/样本小) | |
| | 发表偏倚 | |

**GRADE评级在观察性研究的起点为"低"，升级需明确论证。**

### 4.3 证据表格模板

| 因素 | 主题A | 主题B | 主题C |
|------|-------|-------|-------|
| 研究设计 | 观察性 | 观察性 | 观察性 |
| 偏倚风险 | 严重(−1) | 严重(−1) | 严重(−1) |
| 不一致性 | 严重(−1) | 不严重 | 不严重 |
| 间接性 | 不严重 | 不严重 | 不严重 |
| 不精确性 | 严重(−1) | 不严重 | 不严重 |
| 发表偏倚 | 未检测 | 未检测 | 未检测 |
| **确定性** | **极低** | **低** | **低** |

---

## 五、手稿撰写规范

### 5.1 唯一文档出口

**所有报告必须通过 `工程文件/generate_manuscript.py` 生成**，使用 `python-docx` 库。禁止R生成报告。

### 5.2 手稿结构标准

| 章节 | 内容要求 |
|------|---------|
| **标题页** | 精确描述方法学范围（系统评价/Meta分析/定性综合），避免言过其实 |
| **摘要** | 结构化：Background / Methods / Results / Conclusions，≤350词 |
| **引言** | 3段式：背景→证据空白→目的（含PICO框架） |
| **方法** | 方案注册/检索/筛选/质量评价/统计分析，每子项≤2段 |
| **结果** | PRISMA流程图 + 研究特征表 + 主题分述 + Meta分析汇总表 + GRADE |
| **讨论** | 主要发现→临床意义→局限性→未来方向 |
| **结论** | ≤1段，不引入新数据 |
| **参考文献** | 全文交叉引用，`[n]`格式 |

### 5.3 表格样式

```python
# 深蓝表头 + Light Grid Accent 1
DARK = RGBColor(0x1a, 0x23, 0x7e)
shading = cell._element.get_or_add_tcPr()
shd = shading.makeelement(qn('w:shd'), {
    qn('w:fill'): '1a237e', qn('w:val'): 'clear'
})
shading.append(shd)
# 字体: Times New Roman 9.5pt bold white
```

### 5.4 图片嵌入

```python
# 直接嵌入DOCX
p = doc.add_paragraph()
p.alignment = WD_ALIGN_PARAGRAPH.CENTER
p.add_run().add_picture(path, width=Inches(5.3))
# 图注: Times New Roman 9pt italic grey, 居中
```

### 5.5 中英双版本要求

- 段落数严格一致
- 表格双表头（EN/ZH各一完整数据行集）
- 图片编号对应
- 参考文献编号严格对应
- 关键数据（OR/CI/I²/p）精确一致

---

## 六、常见错误与规避策略

| 错误 | 规避 |
|------|------|
| **Meta-Meta分析**：将重叠的已发表Meta分析当作独立研究合并 | 提取个体研究数据；报告非重叠敏感性分析 |
| **小k大I²合并**：仅3-5项研究+I²>75%仍报告合并OR | 改用效应方向图+叙事综合 |
| **NMA标签滥用**：仅1个RCT/2节点网络称为"网状Meta分析" | 透明标注"定性证据图谱"；不报告SUCRA/p-score |
| **暂定性证据包装为确定性结论** | 区分"假说生成"与"已验证因果模型" |
| **单源数据冒充独立综合** | 明确标注为"再呈现"而非独立综合 |
| **HR≈OR未验证** | 低发生率假设 + 排除HR的敏感性分析 |
| **GRADE评级不当** | 观察性研究起点为"低"，升级需明确论证 |
| **摘要过度密集** | ≤350词，删括号内统计细节，分结构段 |
| **标题言过其实** | 标题精确匹配实际方法学范围 |
| **图片插入占位** | 编译前全量检查图片路径 |

---

## 七、工作流程摘要

```
1. PROSPERO预注册 → 方案 + PICO + 检索策略定稿
2. 多库系统检索 → RIS文献库构建（目标≥100篇）
3. 双人独立筛选 → κ统计 + PRISMA流程图
4. 全文精读 → 效应量提取 + ROBINS-I/RoB 2评价
5. Meta分析 → RE模型 + 预测区间 + 敏感性 + GRADE
6. NMA评估 → 可行则netmeta，否则定性证据图谱
7. 手稿生成 → python-docx中英双版本
8. 自我审计 → 交叉引用/数据准确/NMA内容清零
```

---

## 八、工具链速查

| 功能 | 工具 | 关键参数 |
|------|------|---------|
| 文献检索 | ai4scholar MCP / WebSearch | max_results=10, sort=date |
| 全文获取 | WebFetch + PMC | URL直接访问 |
| 文献管理 | RIS格式 + python extraction | EndNote兼容 |
| 数据分析 | R 4.4+ metafor/netmeta | REML, predict(), baujat() |
| 图表输出 | R png() 200dpi | 森林图/漏斗图/Baujat/PRISMA |
| 手稿生成 | python-docx | 深蓝表头，图片嵌入，交叉引用 |
| 版本控制 | v<N> 命名规范 | 递增版本号，保留重大迭代 |
