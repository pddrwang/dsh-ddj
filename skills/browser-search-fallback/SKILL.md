---
name: browser-search-fallback
description: 文献检索兜底（API/MCP 不可用时）：用 ego lite 真实浏览器模拟人工检索 Europe PMC / PubMed / Semantic Scholar，输出带 URL、检索式与采集时间的结构化结果，可转 RIS；遇到人机验证时返回 needs_human 交人工完成，绝不伪造结果。
---

# browser-search-fallback

**什么时候用**：检索 MCP（ai4scholar / elsevier-scopus / wos-clarivate / pubmed / paper-search / cnki）集体不可用、或某库 key 失效/配额耗尽、或需要网页端才有的结果时。
先跑 `ddj mcp-check` 确认不是本机进程问题；**兜底不是绕过**——能走 API 就走 API。

**核心纪律**
1. 结果必须带 `source`（`europepmc|pubmed|semanticscholar`）、`query`、`retrieved_at`、`page_url`；写进 `search_log.md`。
2. **不得伪造命中数**：页面没解析出条目就返回 `ok:false` 与 `reason`，让上层知道"这次没查到"。
3. 遇人机验证/Cloudflare：返回 `needs_human` + `spaceId` + 页面 URL，由用户在 ego lite 里完成一次验证；**同一 space 重跑**即可复用登录态。不要尝试打码/绕过。
4. 不下载付费全文、不绕过访问限制；只取公开列表与摘要级信息。
5. CNKI 不走本技能（它有自己的 KNS8 交互与登录态）：用 `cnki` MCP（浏览器后端已切 ego lite）。

## 用法

```bash
cd ~/ddj/skills/browser-search-fallback

# 检索（源：europepmc | pubmed | semanticscholar）
sh scripts/bsf.sh europepmc "autism melatonin" 10
sh scripts/bsf.sh pubmed     "autism melatonin" 10 --wait-human 90

# 转 RIS（可追加到项目文献库）
sh scripts/bsf.sh europepmc "autism melatonin" 10 > /tmp/bsf.json
python3.12 scripts/to_ris.py /tmp/bsf.json --out 结果文件/literature/fallback_20261128.ris
```

参数：`<source> <query> [max] [--wait-human 秒]`
退出码：`0` 成功有结果；`1` 失败/无结果；`2` 用法错误；`4` 需要人工完成验证（`needs_human`）。

## 输出 JSON

```json
{
  "ok": true, "source": "europepmc", "query": "autism melatonin",
  "engine": "ego-browser (ego lite)", "retrieved_at": "2026-11-28T20:05:00+08:00",
  "page_url": "https://europepmc.org/search?query=autism%20melatonin",
  "count": 10,
  "results": [
    {"title": "...", "authors": "Cai Y; Yang Q", "year": "2026",
     "journal": "Neuropharmacology", "doi": "", "pmid": "42956966",
     "url": "https://europepmc.org/article/MED/42956966", "source": "europepmc"}
  ]
}
```

失败时：`{"ok": false, "reason": "no_rows|blocked|timeout|needs_human", "detail": "...", "spaceId": 12, "page_url": "..."}`。

`needs_human` 的处理：在 ego lite 里打开对应 Space（或按 `spaceId` 找到），完成"检查浏览器"后重跑同一条命令（脚本会复用同名 TaskSpace `bsf`）。

## 与 literature-search 的衔接

`literature-search` 的 Phase 2 在 MCP 全部不可用时调用本技能；Phase 3 的真实性审计对 browser 结果同样适用（标题/年份/DOI/PMID 交叉核对），并在 `search_log.md` 标注 `via=browser`。
