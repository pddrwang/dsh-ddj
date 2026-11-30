---
name: literature-search
description: 多数据库学术文献检索技能 — 强制5阶段管线：自检4个MCP → 全局检索 → 真实性审计 → 工程文件输出 → RIS文库建立。当用户需要文献检索、系统综述、Meta分析文献筛选、或跨数据库学术搜索时自动激活。
allowed-tools: Read Write Edit Bash
metadata: {"version": "1.0", "skill-author": "user"}
---

# Literature Search Skill

Mandatory 5-phase pipeline for multi-database literature search. DO NOT skip any phase. Each phase must complete before the next begins.

## MCP Servers Overview

| Server | Key | Tools | Coverage |
|--------|-----|-------|----------|
| `ai4scholar` | API key required | 28 (PubMed, Semantic Scholar, Google Scholar, arXiv, bioRxiv/medRxiv) | Global biomedical + CS + preprints |
| `cnki` | None (Playwright) | 6 (search, detail, match, journals, citation, export) | 中国知网 ~90M records |
| `elsevier-scopus` | API key required | 3 (search, abstract, compare) | Scopus + partial Embase |
| `wos-clarivate` | API key required | 4 (search, record, check_index, status) | Web of Science Starter API |

---

## Phase 1: Self-Check — MCP Availability Audit

**MANDATORY first step.** Before any search, verify each MCP server is alive and responsive.

For each MCP server, call one lightweight diagnostic tool and report status:

```
ai4scholar:       search_pubmed(query="test", max_results=1) → verify response has results
cnki:             search_cnki with a trivial query → verify response is not empty
elsevier-scopus:  search_scopus(query="test", count=1) → verify totalResults > 0
wos-clarivate:    wos_api_status → verify expanded.available or starter.available is true
```

**Output format:**
```
## MCP Self-Check Report
| MCP              | Status | Detail                              |
|------------------|--------|-------------------------------------|
| ai4scholar       | ✅/⚠️/❌ | N tools, PubMed test OK / error msg |
| cnki             | ✅/⚠️/❌ | N tools, search OK / error msg      |
| elsevier-scopus  | ✅/⚠️/❌ | N tools, API OK / error msg         |
| wos-clarivate    | ✅/⚠️/❌ | N tools, Starter OK / error msg     |
```

**Rules:**
- ✅ = fully operational — proceed with all tools
- ⚠️ = degraded (e.g. Starter only, rate-limited) — proceed with caveats noted
- ❌ = unreachable — skip this database, flag as limitation, continue with others

**DO NOT proceed to Phase 2 until self-check is complete and the report is shown to the user.**

---

## Phase 2: Global Multi-Database Search

Based on the research question, autonomously search ALL operational databases. Adapt queries to each database's syntax.

### Query Adaptation Rules

| DB | Syntax | Example |
|----|--------|---------|
| PubMed | `term[tiab]` + MeSH, Boolean AND/OR | `(maternal[tiab] AND autoimmune[tiab] AND autism[tiab])` |
| Scopus | `TITLE-ABS-KEY(term)` + Boolean | `TITLE-ABS-KEY(maternal AND autoimmune AND autism)` |
| WoS | `TS=(term)` + Boolean | `TS=(maternal autoimmune autism)` |
| Semantic Scholar | plain keywords, year filter | `query="maternal autoimmune autism"` |
| Google Scholar | plain keywords | `query="maternal autoimmune autism"` |
| CNKI | 中文关键词, Boolean | `主题=孕期 AND 关键词=自身免疫 AND 篇名=孤独症` |

### Search Execution Order

Execute in parallel where possible, sequential for rate-limited APIs:

1. PubMed → `search_pubmed`
2. Scopus → `search_scopus`
3. WoS → `search_wos`
4. Semantic Scholar → `search_semantic`
5. Google Scholar → `search_google_scholar` (top-20 for grey literature)
6. CNKI → `search_cnki` (if Chinese literature needed)
7. arXiv/bioRxiv/medRxiv → if preprints relevant
8. **系统综述/Meta 分析补检** → `cochrane-skill`（走 ego lite 真实浏览器）：
   ```bash
   cd ~/ddj/skills/cochrane-skill && sh scripts/search.sh "<检索式>" 10 reviews
   ```
   - 只支持 `source=reviews`（CDSR 系统综述）；`source=trials`（CENTRAL）目前切库失败，
     脚本会以 `DATABASE_MISMATCH` 退出码 1 拒绝出结果 —— **CENTRAL 必须走人工/`web_fetch` 复核**，
     不得把 CDSR 结果记成 CENTRAL。
   - Cloudflare 人机验证：脚本内置退避重试，仍失败返回 `NEEDS_HUMAN`；遇此情形如实记录，不要编造命中数。
   - Cochrane 命中数须写进 PRISMA 检索记录（库名/检索式/日期/命中数）。

### 兜底：MCP/API 全部不可用时（ego lite 真实浏览器）

如果 Phase 1 自检发现 4 个检索 MCP 都不可用（进程起不来、key 失效、配额耗尽），**不要用网页搜索凑数**，
改用 `browser-search-fallback` 技能（ego lite 真实浏览器，带用户登录态）：

```bash
cd ~/ddj/skills/browser-search-fallback
sh scripts/bsf.sh europepmc "<检索式>" 20          # Europe PMC（已验证可用）
sh scripts/bsf.sh pubmed    "<检索式>" 20 --wait-human 120   # 可能要求人工过一次验证
python3.12 scripts/to_ris.py /tmp/bsf.json --out 结果文件/literature/fallback_$(date +%Y%m%d).ris
```

纪律：
- 结果必须带 `via=browser` + `page_url` + `retrieved_at` 写进 `search_log.md`；命中数按脚本返回的 `count` 记，**不得虚报**。
- 退出码 4 = `needs_human`：让用户在 ego lite 完成人机验证并交还控制，**不得绕过**。
- `no_rows` 只代表"这次页面没解析出条目"，不能写成"该库未收录"。
- CNKI 不走本兜底：用 `cnki` MCP（浏览器后端已切 ego lite），它带 KNS8 交互与登录态。

### Search Documentation

After each search, log:
```
[DATABASE] query="..." | total=N | returned=N | errors=None
```

**DO NOT proceed to Phase 3 until all database searches return results.**

---

## Phase 3: Authenticity Audit — Verify Results Are Real Papers

**MANDATORY.** Every batch of search results MUST be verified before output. CNKI papers are immune-suppressed unless proven indexed; MCP-derived papers must have at least one verifiable identifier.

### Audit Procedure

For each paper in the deduplicated result set:

1. **Check identifiers exist**: at minimum one of DOI, PMID, EID, or UT must be present
2. **Cross-verify title**: Use `find_best_match` (CNKI) or the paper's title against its source database
3. **Spot-check details**: For a random sample (≥20% of results), call `get_*_detail` to verify metadata consistency
4. **Flag anomalies**:
   - Missing or invalid DOI (wrong format, non-resolving)
   - Author name = empty or placeholder
   - Title mismatch across databases
   - Zero citations but published >5 years ago (potential ghost paper)
   - Conference abstract mislabeled as journal article

### Audit Output Format

```
## Audit Report
| # | Title (short) | DB Source | DOI/PMID | Verified | Audit Note |
|---|---------------|-----------|----------|----------|------------|
| 1 | Maternal immu… | PubMed    | PMID:343…| ✅        |            |
| 2 | 孕期自身免疫…  | CNKI      | —        | ✅        | Best match confirmed |
| 3 | Some title…   | Scopus    | DOI:10.x | ⚠️       | Title differs from PubMed version |
```

### 跨库收录核验（系统综述 / PRISMA 必做，普通检索可选）

用 `citation-index-check` 技能直连各库官方 API，逐库判定该文献是否真的被收录：

```bash
python3.12 ~/ddj/skills/citation-index-check/scripts/citation_index_check.py \
  --pmid 20798635 --out-dir <工程文件>/evidence
```

- 七个源：PubMed / Europe PMC / Scopus / Web of Science / OpenAlex / Semantic Scholar / Crossref
- 状态三分法：`indexed`（明确查到）/ `not_indexed`（明确未查到）/ `unknown`（缺 key、权限不足、429 限速、接口报错）
- **`unknown` 绝不等于 `not_indexed`**：PRISMA 附录里必须单列，或正文交代该库无法核验
- 收录核验通过 ≠ 论断成立；只回答"元数据在哪些库里存在"

**Audit result categories:**
- ✅ **Confirmed**: identifiers valid, metadata consistent across ≥2 sources
- ⚠️ **Uncertain**: single-source only, or minor metadata discrepancies — include with caveat
- ❌ **Rejected**: no verifiable identifiers, ghost paper, predatory journal — remove from results

**Reject any paper that cannot be verified. If a paper appears in only one database and has no DOI/PMID, flag it and downgrade confidence.**

**DO NOT proceed to Phase 4 until audit is complete and all ❌ papers are removed.**

---

## Phase 4: Output to Project Files

After audit, write results to the project's engineering directory.

### Output Files

```
项目根目录/工程文件/
├── search_log.md          # 完整检索日志: 每个数据库的query、时间、结果数、错误
├── audit_report.md        # Phase 3 审计报告
├── included_papers.json   # 纳入的文献元数据 (JSON, 完整字段)
└── literature_library.ris # RIS格式文献库 (Phase 5)
```

### `search_log.md` Template

```markdown
# Literature Search Log
**Project**: [项目名称]
**Date**: YYYY-MM-DD
**Research Question**: [研究问题/PICO]

## Database Searches

| # | Database | Query | Date | Total Results | Retrieved | Errors |
|---|----------|-------|------|---------------|-----------|--------|
| 1 | PubMed   | ...   | ...  | N             | N         | None   |

## Summary
- Total raw hits: N
- After deduplication: N
- After audit (verified): N
- Final included: N
```

### `included_papers.json` Template

```json
{
  "project": "项目名称",
  "search_date": "YYYY-MM-DD",
  "total_included": N,
  "papers": [
    {
      "id": 1,
      "title": "...",
      "authors": "...",
      "year": 2024,
      "journal": "...",
      "doi": "10.xxx",
      "pmid": "12345678",
      "abstract": "...",
      "keywords": ["..."],
      "source_db": "PubMed",
      "verified": true,
      "audit_notes": ""
    }
  ]
}
```

---

## Phase 5: RIS Literature Library

Build a `.ris` file from all verified papers. Each entry must contain all available fields.

### RIS Field Mapping

| Source Field | RIS Tag | Required |
|-------------|---------|----------|
| Title | `T1` | Yes |
| Authors | `AU` (one per line) | Yes |
| Year | `PY` | Yes |
| Journal | `JF` / `JO` | Yes |
| Volume | `VL` | If available |
| Issue | `IS` | If available |
| Pages | `SP` / `EP` | If available |
| DOI | `DO` | Strongly recommended |
| PMID | `AN` | If available |
| Abstract | `N2` | Yes |
| Keywords | `KW` (one per line) | If available |
| Database source | `DB` | Yes (PubMed/Scopus/WoS/CNKI/Semantic Scholar) |
| Publication type | `TY` | `JOUR` (journal), `CONF` (conference), `THES` (thesis) |

### RIS Output Format

Each record:
```
TY  - JOUR
T1  - Full paper title
AU  - Last FM, First FM
AU  - Last2 FM2, First2 FM2
PY  - 2024
JF  - Journal Name
VL  - 10
IS  - 3
SP  - 123
EP  - 135
DO  - 10.xxxx/xxxx
AN  - 12345678
N2  - Abstract text...
KW  - keyword1
KW  - keyword2
DB  - PubMed
ER  - 
```

**Rules:**
- Records separated by `ER  - ` followed by a blank line
- File encoding: UTF-8
- Authors format: `Last, First` (surname comma given name)
- Use `JA` for journal abbreviation if available, `JF` for full name
- Include `DB` field to record which database the paper was retrieved from
- End file with a final `ER  - `

### RIS Verification

After generating the RIS file, validate:
1. All records have `T1`, `AU`, `PY` minimum fields
2. No duplicate records (check by DOI > PMID > title)
3. `ER  - ` terminator present on every record
4. File is valid UTF-8, readable by Zotero/EndNote
5. Report: `N records written to literature_library.ris, validation OK`

---

## Mandatory Execution Rules

1. **Phase order is ironclad**: 自检 → 检索 → 审计 → 输出 → RIS. Never skip or reorder.
2. **Self-check first, always**: if Phase 1 fails for a database, exclude it and document why.
3. **No output before audit**: NEVER write results to files until Phase 3 audit passes.
4. **Reject unverifiable papers**: papers without DOI/PMID that appear in only one database must be flagged ⚠️ or rejected ❌.
5. **RIS is mandatory**: every completed search session must produce `literature_library.ris`.
6. **Log everything**: every MCP call, its result, and audit decision goes into `search_log.md`.
7. **CNKI query language**: always use Chinese. Replace English abbreviations with full Chinese terms.
8. **Rate limits**: bioRxiv/medRxiv cap ~20 results; WoS Starter 5000/month; Scopus ~5000/day. Plan larger searches accordingly and log when limits are approached.
