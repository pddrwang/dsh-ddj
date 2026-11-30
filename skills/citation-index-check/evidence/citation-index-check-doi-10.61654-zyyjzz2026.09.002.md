# 跨库收录核验 — doi-10.61654-zyyjzz2026.09.002

- 采集时间 (UTC)：2026-11-25T01:44:28Z
- 输入：PMID=— / DOI=10.61654/zyyjzz2026.09.002 / PMCID=—
- 解析后：PMID=— / DOI=10.61654/zyyjzz2026.09.002 / PMCID=—
- 汇总：收录 2 / 未收录 4 / 待定 1

| 库 | 是否收录 | HTTP | 命中 ID | 证据 URL | 采集时间 (UTC) | 判断依据 |
|---|---|---|---|---|---|---|
| PubMed | 未收录 | 200 | — | https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&retmax=5&tool=ddj-citation-index-check&term=%2210.61654/zyyjzz2026.09.002%22%5Bdoi%5D | 2026-11-25T01:44:28Z | esearch 正常应答，count=0（检索式被接受，故为明确未收录） |
| Europe PMC | 未收录 | 200 | — | https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI%3A%2210.61654%2Fzyyjzz2026.09.002%22&format=json&pageSize=2&resultType=lite | 2026-11-25T01:44:28Z | HTTP 200 且 hitCount=0（DOI 检索式不带 SRC 限定，覆盖 MED/PMC/PPR 全部 corpus） |
| Scopus | 未收录 | 200 | — | https://api.elsevier.com/content/search/scopus?query=DOI%2810.61654%2Fzyyjzz2026.09.002%29&field=eid%2Cdoi%2Cpmid%2Cdc%3Atitle%2Cprism%3AcoverDate&httpAccept=application%2Fjson | 2026-11-25T01:44:28Z | HTTP 200 且 opensearch:totalResults=0（检索式被接受，故为明确未收录） |
| Web of Science (Starter) | 未收录 | 200 | — | https://api.clarivate.com/apis/wos-starter/v1/documents?q=DO%3D%2810.61654%2Fzyyjzz2026.09.002%29&db=WOS&limit=3&page=1 | 2026-11-25T01:44:28Z | HTTP 200 且 metadata.total=0（语法被接受，故为明确未收录；收录只证明在 WoS 核心合集内，不含 ESCI 之外的其它 Clarivate 产品） |
| OpenAlex | 收录 | 200 | W7223924281 | https://openalex.org/W7223924281 | 2026-11-25T01:44:28Z | works/doi:<doi> 返回 200 + 作品对象 |
| Semantic Scholar | 待定（unknown） | 429 | — | https://api.semanticscholar.org/graph/v1/paper/DOI:10.61654%2Fzyyjzz2026.09.002?fields=title%2CexternalIds%2Cvenue%2Cyear%2CpublicationTypes | 2026-11-25T01:44:28Z | 未能取得确定结论（unknown，不得记为未收录）：DOI:10.61654/zyyjzz2026.09.002 路径 HTTP 429（1.1s 间隔 + 1 次 3s 退避重试后仍限速），Semantic Scholar 未授权配额在共享 IP 下极易耗尽 |
| Crossref | 收录 | 200 | DOI:10.61654/zyyjzz2026.09.002 | https://doi.org/10.61654/zyyjzz2026.09.002 | 2026-11-25T01:44:28Z | works/<doi> 返回 200 + 作品元数据 |

> 状态语义：收录=接口明确命中；未收录=接口正常应答且明确 0 命中；待定(unknown)=缺 key/权限不足/限速/接口报错/语法被拒——**不得写成未收录**。
