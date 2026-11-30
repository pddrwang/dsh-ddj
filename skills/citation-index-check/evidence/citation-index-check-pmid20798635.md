# 跨库收录核验 — pmid20798635

- 采集时间 (UTC)：2026-11-25T01:42:56Z
- 输入：PMID=20798635 / DOI=— / PMCID=—
- 解析后：PMID=20798635 / DOI=10.1097/EDE.0b013e3181f26e3f / PMCID=PMC3115699
- 汇总：收录 6 / 未收录 0 / 待定 1

| 库 | 是否收录 | HTTP | 命中 ID | 证据 URL | 采集时间 (UTC) | 判断依据 |
|---|---|---|---|---|---|---|
| PubMed | 收录 | 200 | PMID:20798635 | https://pubmed.ncbi.nlm.nih.gov/20798635/ | 2026-11-25T01:42:56Z | esearch 返回 count=1（检索式被接受） |
| Europe PMC | 收录 | 200 | MED:20798635 | https://europepmc.org/article/MED/20798635 | 2026-11-25T01:42:56Z | hitCount=1（SRC:MED 限定） |
| Scopus | 收录 | 200 | 2-s2.0-77958496538 | https://www.scopus.com/record/display.uri?eid=2-s2.0-77958496538&origin=resultslist | 2026-11-25T01:42:56Z | opensearch:totalResults=1 |
| Web of Science (Starter) | 收录 | 200 | WOS:000282600600010 | https://www.webofscience.com/wos/woscc/full-record/WOS:000282600600010 | 2026-11-25T01:42:56Z | metadata.total=1（Starter API 接受 PMID=/DO= 语法） |
| OpenAlex | 收录 | 200 | W2022116330 | https://openalex.org/W2022116330 | 2026-11-25T01:42:56Z | works/doi:<doi> 返回 200 + 作品对象 |
| Semantic Scholar | 待定（unknown） | 429 | — | https://api.semanticscholar.org/graph/v1/paper/PMID:20798635?fields=title%2CexternalIds%2Cvenue%2Cyear%2CpublicationTypes | 2026-11-25T01:42:56Z | 未能取得确定结论（unknown，不得记为未收录）：PMID:20798635 路径 HTTP 429（1.1s 间隔 + 1 次 3s 退避重试后仍限速），Semantic Scholar 未授权配额在共享 IP 下极易耗尽 |
| Crossref | 收录 | 200 | DOI:10.1097/ede.0b013e3181f26e3f | https://doi.org/10.1097/ede.0b013e3181f26e3f | 2026-11-25T01:42:56Z | works/<doi> 返回 200 + 作品元数据 |

> 状态语义：收录=接口明确命中；未收录=接口正常应答且明确 0 命中；待定(unknown)=缺 key/权限不足/限速/接口报错/语法被拒——**不得写成未收录**。
