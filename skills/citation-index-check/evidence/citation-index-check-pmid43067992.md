# 跨库收录核验 — pmid43067992

- 采集时间 (UTC)：2026-11-25T01:43:35Z
- 输入：PMID=43067992 / DOI=— / PMCID=—
- 解析后：PMID=43067992 / DOI=10.1089/aut.2024.0261 / PMCID=PMC13788304
- 汇总：收录 5 / 未收录 2 / 待定 0

| 库 | 是否收录 | HTTP | 命中 ID | 证据 URL | 采集时间 (UTC) | 判断依据 |
|---|---|---|---|---|---|---|
| PubMed | 收录 | 200 | PMID:43067992 | https://pubmed.ncbi.nlm.nih.gov/43067992/ | 2026-11-25T01:43:35Z | esearch 返回 count=1（检索式被接受） |
| Europe PMC | 收录 | 200 | MED:43067992 | https://europepmc.org/article/MED/43067992 | 2026-11-25T01:43:35Z | hitCount=1（SRC:MED 限定） |
| Scopus | 未收录 | 200 | — | https://api.elsevier.com/content/search/scopus?query=PMID%2843067992%29&field=eid%2Cdoi%2Cpmid%2Cdc%3Atitle%2Cprism%3AcoverDate&httpAccept=application%2Fjson | 2026-11-25T01:43:35Z | HTTP 200 且 opensearch:totalResults=0（检索式被接受，故为明确未收录） |
| Web of Science (Starter) | 未收录 | 200 | — | https://api.clarivate.com/apis/wos-starter/v1/documents?q=PMID%3D%2843067992%29&db=WOS&limit=3&page=1 | 2026-11-25T01:43:35Z | HTTP 200 且 metadata.total=0（语法被接受，故为明确未收录；收录只证明在 WoS 核心合集内，不含 ESCI 之外的其它 Clarivate 产品） |
| OpenAlex | 收录 | 200 | W4410901694 | https://openalex.org/W4410901694 | 2026-11-25T01:43:35Z | works/doi:<doi> 返回 200 + 作品对象 |
| Semantic Scholar | 收录 | 200 | 1d81e81fe71bbfa11f623e6ae032a6f8beb597f3 | https://www.semanticscholar.org/paper/1d81e81fe71bbfa11f623e6ae032a6f8beb597f3 | 2026-11-25T01:43:35Z | paper/PMID:43067992 返回 200 + paperId（先试序列：DOI → PMID） |
| Crossref | 收录 | 200 | DOI:10.1089/aut.2024.0261 | https://doi.org/10.1089/aut.2024.0261 | 2026-11-25T01:43:35Z | works/<doi> 返回 200 + 作品元数据 |

> 状态语义：收录=接口明确命中；未收录=接口正常应答且明确 0 命中；待定(unknown)=缺 key/权限不足/限速/接口报错/语法被拒——**不得写成未收录**。
