---
name: cochrane-skill
description: 用 ego lite 驱动真实 Chromium 检索 Cochrane Library（CDSR 系统综述与 CENTRAL 试验库），返回可直接进 PRISMA 的命中数、检索时间与每条标题/年份/DOI/类型/URL；当用户需要 Cochrane 系统综述检索、Cochrane Library 检索、CENTRAL 试验检索、或系统综述/Meta 分析的灰色文献补检时使用
---

# cochrane-skill

Cochrane Library 没有公开检索 API，原 `search_cochrane` MCP 实测 403 已下线。本技能用 **ego lite（ego-browser）驱动真实 Chromium** 走官网检索界面，因此结果与人工检索同源、可比对。

**状态：降级可用（部分路径实测通过）。**

| 路径 | 状态 | 说明 |
|---|---|---|
| `source=reviews`（CDSR 系统综述） | ✅ 实测通过 | 命中数 + 结果条目均正确，可进 PRISMA |
| `source=trials`（CENTRAL 试验） | ❌ 不可用 | 站点检索上下文粘住，切不到 CENTRAL；脚本会以 `DATABASE_MISMATCH` 报错，**不会**返回假结果 |

CENTRAL 缺失的替代做法见「已知限制 2」与「降级路径」。

## 适用场景

- 系统综述 / Meta 分析的**已有综述**查重与背景定位 → `source=reviews`（CDSR）
- 系统综述的**原始试验**检索（CENTRAL，Cochrane 收录的 RCT/半随机对照试验）→ `source=trials`
- 综述优先（review-first）检索策略：先 CDSR 看有没有人做过，再 CENTRAL 找试验

不适用：全文获取（本技能只读结果页元数据）；非 Cochrane 文献库（用 `literature-search`）。

## 运行

前置：`ego-browser` 已在 PATH、onboarding 已完成。

```bash
cd ~/ddj/skills/cochrane-skill

# 综述型检索（CDSR）
sh scripts/search.sh "autism spectrum disorder intervention" 10 reviews

# CENTRAL 试验检索
sh scripts/search.sh "autism AND melatonin" 10 trials

# 指定检索字段（1 = Title Abstract Keyword，见字段表）
sh scripts/search.sh "melatonin sleep" 5 trials 1
```

参数：`<检索式> [max_results=10] [reviews|trials=reviews] [searchBy]`
输出：stdout 单个 JSON；失败时 `{"ok":false,...}` 且退出码 1。

## 检索式构造（PICO → 关键词）

Cochrane 的 Basic Search 语法支持 `AND` / `OR` / `NOT`、`"短语"`、`*` 词根通配。

1. **P** 人群 + **I** 干预 + **C** 对照 + **O** 结局各自列同义词，组内 `OR`、组间 `AND`：
   ```
   (autism OR "autism spectrum" OR ASD) AND (melatonin OR ramelteon) AND (sleep OR insomnia)
   ```
2. 系统综述检索**先宽后窄**：先用 `reviews` 宽检索判断是否已有同题综述，再决定要不要做。
3. **必须记录生效字段**。输出里的 `search_field_effective` 是从命中数文案（“… matching X **in Title Abstract Keyword**”）读回的，不要凭参数臆断。

`searchBy` 取值（实测抓自站点 `select[name=searchBy]`，**不是** 30）：

| 值 | 字段 | 值 | 字段 |
|---|---|---|---|
| 1 | Title Abstract Keyword | 6 | All Text |
| 2 | Record Title | 8 | Source |
| 3 | Abstract | 9 | DOI |
| 4 | Author | 10 | Accession Number |
| 5 | Keyword | 12 | Cochrane Group |

不传 `searchBy` 时沿用站点当前默认字段，以 `search_field_effective` 为准写进报告。

## 输出字段（PRISMA 可直接用）

顶层：`hit_count`（数值）、`hit_count_text`（原文，含数据库与字段）、`retrieved_at_local`/`retrieved_at_utc`（检索时间）、`query`、`source`、`search_field_effective`、`database_verified`、`result_url`、`prisma`（含 `records_identified`/`date_searched`/`search_string`/`search_field`）。

每条 `results[]`：`rank`、`title`、`authors`、`year`、`doi`、`type`（`Review (CDSR)` / `Trial (CENTRAL)`）、`reviewType`（Intervention/Diagnostic…）、`reviewStage`（Review/Protocol/New search）、`date`、`sourceDb`（CENTRAL 的外部库，如 CT.gov）、`url`（去参数规范 URL）。

**PRISMA 溯源要求**：`records_identified` 与 `date_searched` 必须与 `hit_count_text` 原文一起归档，正文引用时不要只写数字。

## Cloudflare / 人机验证处理

Cochrane 站点走 Cloudflare，自动化会**间歇性**撞上托管校验页（界面显示「请稍候…」/「正在进行安全验证」，含 Ray ID）。

脚本内置：`goto` → 轮询等页面就绪 → 命中质询则**退避重试**（3 次，间隔 8s/16s/24s）。质询页通常在数秒内自行跳转，真实 Chromium 身份下多数能自动通过。

仍不通过时脚本返回：
```json
{"ok": false, "error": {"code": "NEEDS_HUMAN", "hint": "人工在 ego lite 窗口完成校验后重跑…"}}
```
此时脚本 `handOff()` 把控制权交回人工，**不**自动关 space。

实测经验：
- 连续高频请求（间隔 <30s、同一分钟多次）最容易触发 → 检索之间留 30s 以上，长任务串行
- 触发后**不要连着重试**，等一分钟再跑通常就过
- 长结果页（如 CENTRAL 全量）`goto` 可能超时但文档已 `interactive`，脚本会继续判定就绪而非失败

## 已知限制（重要）

1. **URL 上的 `searchText` 无效**：直接拼结果页 URL 传 `searchText` 会被忽略并退回 `*`（实测返回 247 万条 CENTRAL 全量）。因此本技能一律**走表单提交**（`fill` + `Enter`），这是唯一被验证能带检索式的路径。
2. **检索上下文会「粘住」，CENTRAL 切换失败（未解决）**：站点在会话内记住上次检索的数据库，`/search` 入口是歧义的。技能用 `/en/cdsr/reviews` 切 CDSR（有效），用 `selectedType=central&forceTypeSelection=true` 切 CENTRAL（**实测无效**：提交后仍返回 `4 Cochrane Reviews matching …`，命中数文案暴露了它其实在查 CDSR）。
   - 防御：脚本用 `database_verified` 自检命中数文案是否含 `Trials`/`Cochrane Reviews`，不匹配**直接报 `DATABASE_MISMATCH` 并退出码 1**，绝不把错库结果标成 CENTRAL。
   - 因此 `source=trials` 目前不可靠；需要 CENTRAL 请走人工或 `web_fetch` 降级路径，并人工核对结果页顶部的数据库名。
3. **站点改版风险**：抽取依赖 `.results-count`、`.search-results-item-body`、`.result-title a`、`.search-result-date`、`[data-article-doi]` 等类名。改版会导致 `hit_count` 为 null 或 `results` 为空——**空结果不等于 0 命中**，需人工比对页面。
4. **速率限制**：无公开配额说明，按「礼貌爬取」处理，串行 + 30s 间隔。
5. **无需登录**：检索结果页匿名可取（实测）。登录不影响结果集。
6. **`matched_on_page` ≤ 25**：站点单页 25 条。`max_results` 上限 50，但实际只返回首页能取到的条数；需要更多请分页检索（见下）。

## 边界

- **不下载全文**、不点 PDF、不导出 RIS（这些受订阅与许可限制）。
- **不绕过访问限制**：不伪造 cookie、不建议用户账号、不破解 paywall。
- 站点的「不得用于文本与数据挖掘/AI 训练」声明（结果页页脚）请遵守；本技能只做检索结果元数据读取，用于人工核对与 PRISMA 计数。

## 降级路径（脚本跑不通时）

1. `web_fetch` 抓 `https://www.cochranelibrary.com/en/cdsr/reviews`（或结果页 URL）取静态 HTML —— Cloudflare 下常为空/校验页，需人工判断。
2. 人工在 ego lite 里打开检索页，手工读「命中数」与顶部若干条，手工录入 PRISMA。**人工复核结果优先级高于脚本输出。**

## 自检

```bash
python3.12 ~/ddj/tools/ddj_skills_check.py
```
