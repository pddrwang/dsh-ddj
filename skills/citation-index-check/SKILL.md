---
name: citation-index-check
description: 跨库收录核验（PRISMA/系统综述用）：给定 PMID/DOI/PMCID，直连 PubMed、Europe PMC、Scopus、Web of Science、OpenAlex、Semantic Scholar、Crossref 七个官方 API，逐库返回 indexed/not_indexed/unknown 三分法与证据 URL，用于回答"这条文献被哪些数据库收录"和引文索引核验，输出可直接贴进 PRISMA 附录。
---

## 用途

回答"这条文献被哪些数据库收录"，产出可溯源的收录核验表（PRISMA 附录 / 系统综述数据库覆盖审计）。
替代已下线的 `english-literature-db.cross_check_pmid`：那版把接口报错也当成 `in_wos: false`，无法区分"确实没收录"和"没查到"。

## 入口

```bash
python3.12 ~/ddj/skills/citation-index-check/scripts/citation_index_check.py --pmid 20798635 --out-dir /tmp/cic
python3.12 ~/ddj/skills/citation-index-check/scripts/citation_index_check.py --doi 10.61654/zyyjzz2026.09.002
python3.12 ~/ddj/skills/citation-index-check/scripts/citation_index_check.py --pmcid PMC3115699
echo '{"pmid":"20798635"}' | python3.12 ~/ddj/skills/citation-index-check/scripts/citation_index_check.py --stdin
```

只用标准库（urllib），不装依赖。参数：`--pmid/--doi/--pmcid` 至少一个；`--sources pubmed,scopus` 限定库；
`--out-dir` 输出目录；`--timeout` 单请求超时；`--quiet` 不打印表格；`--strict` 有 unknown 时退出码 4。

## 状态语义（三分法，不可合并）

| 状态 | 含义 | 判定依据 |
|---|---|---|
| `indexed` | 明确收录 | 接口 2xx 且明确命中（命中 ID + 证据 URL） |
| `not_indexed` | 明确未收录 | 接口正常应答、查询语法被该站接受、且明确 0 命中（或结构化 404） |
| `unknown` | 待定 | 缺 key、401/403、400 语法被拒、429 限速、5xx、TLS/DNS 失败、应答无法解析 |

**硬规则：`unknown` 绝不能写成"未收录"。** PRISMA 附录里把"没查成"记成"未收录"会系统性高估检索特异性。
每一行的 `reason` 都写明判断依据，`http_status` 写明真实状态码。

## 输入与 ID 互转

PMID / DOI / PMCID 任一即可。缺的字段用 NCBI ID Converter 补
（`https://www.ncbi.nlm.nih.gov/pmc/utils/idconv/v1.0/?ids=...&format=json`）；转换失败不致命，用现有标识符继续。

## 各库查询式与限速

| 库 | 端点 | 凭证 | 备注 |
|---|---|---|---|
| PubMed | E-utilities `esearch`（PMID 用 `<pmid>[uid]`，DOI 用 `"<doi>"[doi]`） | 免 key | NCBI 建议 ≤3 req/s；本脚本每库只发 1–2 次 |
| Europe PMC | `search?query=EXT_ID:<pmid> AND SRC:MED`；无 PMID 时 `DOI:"<doi>"` | 免 key | 主检索式 0 命中会自动再用不带 `SRC:MED` 的查询确认，避免把 PMC/PPR 来源误判为未收录 |
| Scopus | `search/scopus?query=PMID(<pmid>)` / `DOI(<doi>)` | `ELSEVIER_API_KEY` | 约 5000 calls/day；401 一律 unknown |
| Web of Science | **Starter** `apis/wos-starter/v1/documents?q=PMID=(<pmid>)` / `DO=(<doi>)` | `WOS_API_KEY` | Expanded `/apis/wos/query-v1` 已不可用（返回 HTML 登录页）；Starter 支持 `PMID=` 语法 |
| OpenAlex | `works/doi:<doi>`（优先）或 `works?filter=pmid:<pmid>` | 免 key | 无 key 时共享 IP 日预算（约 $0.10），重度使用会 429 |
| Semantic Scholar | `paper/DOI:<doi>` 或 `paper/PMID:<pmid>` | 免 key 或 `S2_API_KEY` | 未授权：共享池极易 429 → 脚本 1.1s 间隔 + 3s 退避重试 1 次；配 key 后走授权池（1 RPS）间隔放宽到 0.25s 并带 `x-api-key`；**DOI 路由优先**（本机实测 PMID 路由更易 429） |
| Crossref | `works/<doi>` | 免 key | 仅 DOI；404 = 该 DOI 未注册 |

密钥从 `~/ddj/api_keys.json`（`env_var`→`key`）读取，环境变量优先；脚本**不打印**任何 key 值。

### 可选：配置 Semantic Scholar key（显著降低 unknown）

免 key 时 S2 的未授权配额在共享出口 IP 下几乎恒 429，该源会长期停在 `unknown`。
拿到 key 后一条命令写入（key 只落 `~/ddj/api_keys.json`，权限 0600，输出只显示 masked 值）：

```bash
printf '%s' 'YOUR_S2_KEY' | python3.12 ~/ddj/tools/ddj_set_key.py \
  --name semantic_scholar --env-var S2_API_KEY --test
```

- `--test` 会真发一次 `paper/DOI:10.1038/nature12373` 请求：`VALID` / `INVALID`（401/403）/ `UNKNOWN`（429 或网络）
- 只验证已有 key：`python3.12 ~/ddj/tools/ddj_set_key.py --env-var S2_API_KEY --test-only`
- 申请入口：<https://www.semanticscholar.org/product/api#api-key-form> → 页面底部「Request an API key」区块的 HubSpot 表单（portalId 5910970 / formId 105f3885…，带 reCAPTCHA，**需在普通浏览器里打开**：ego lite 新配置下该嵌入表单不渲染）。key 由邮件下发，初始配额 1 RPS。注意同页底部「Stay Connected」只有一个 email 的 *Sign Up* 是**订阅**表单，不是 API key 表单。表单打不开时的备用通道：`api@semanticscholar.org`（官方 API 许可页列出的联系方式）。
- 生效方式：脚本每次运行都会重新读取 `api_keys.json`，无需重启；MCP 侧无 S2 依赖

## 输出

- `<out-dir>/citation-index-check-<slug>.json`：逐库完整记录（`status`/`http_status`/`hit_id`/`title`/`evidence_url`/`query`/`reason`/`checked_at_utc`），含 `status_semantics` 与 `prisma_table_markdown`
- `<out-dir>/citation-index-check-<slug>.md`：markdown 表（库 / 是否收录 / HTTP / 命中 ID / 证据 URL / 采集时间 UTC / 判断依据）
- stdout：同一张表 + 汇总行
- 退出码：0 正常；1 参数缺失；2 标识符无法解析；4 `--strict` 下存在 unknown

## 边界

- **核验通过 ≠ 论断成立**：收录核验只说明该记录的元数据在哪些库中存在，不评价论文结论、方法质量、偏倚风险或可重复性；PRISMA 的偏倚评估与证据分级必须另做。
- 各库"收录"的含义不等价：Scopus 含在版记录与会议摘要；WoS Starter 只代表 WoS 核心合集内；Europe PMC 的 `SRC:MED` 与 `PMC`/`PPR` 是不同 corpus（脚本会在 `reason` 里标明命中来源）。
- `not_indexed` 有时效性：新发表论文进入 Scopus/WoS 常有数周到数月延迟，跨库差异本身不是质量问题，报告时写清采集时间（UTC）。
- `unknown` 不等于失败：S2 429、无 key 的 Scopus/WoS 都是常态，补 key 或稍后重跑即可；不要为了"凑齐 7 个库"把 unknown 改写。
- 批量核验请串行并留间隔，别并发轰接口；Scopus 配额与 S2 限速是真实成本。
