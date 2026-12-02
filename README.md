# 叮咚鸡 DingDongJi

DSH 桌面端的生物医学研究整合套件：把「科学问题 → 计划管线 → 结论成果 → 后续再研究」做成一条有门禁、可审计的本地研究闭环。

- **闭环面板**：仪表盘、结论库、文献库、图表库、手稿库、项目体检
- **研究纪律**：14 个场景管线（系统综述/Meta、观察性、生信、单细胞、量表、MR、GWAS、影像组学…）+ 产物门禁 + 引用核验 + 交接班 + 审计链
- **数据库**：8 台 MCP（PubMed、Europe PMC、Scopus/Embase、Web of Science、CNKI、ai4scholar、Open Targets、ego lite 浏览器），MCP 全挂时用 ego lite 真实浏览器兜底
- **本地优先**：数据不出本机；密钥只放 `~/ddj/api_keys.json`（0600），分发包内无密钥、无个人路径
- **跨平台**：macOS / Windows（`tools/mcp-bridge.mjs` + `windows/*.cmd|ps1`，无需 bash；Windows venv、`npx.cmd`、DOCX 预览、绘图与自检路径均已兼容）

## 安装

```bash
npm pack @drwdz/ddj-tools@1.1.0  && tar -xzf drwdz-ddj-tools-1.1.0.tgz -C ~/ddj --strip-components=1
npm pack @drwdz/ddj-mcp@1.1.0    && tar -xzf drwdz-ddj-mcp-1.1.0.tgz   -C ~/ddj --strip-components=1
npm pack @drwdz/ddj-skills@1.1.0 && tar -xzf drwdz-ddj-skills-1.1.0.tgz -C ~/ddj --strip-components=1
```
插件在 DSH 里安装：`@drwdz/dsh-ddj-workbench@0.7.2`、`@drwdz/dsh-ddj-biomed@1.2.2`（或在「发现」里添加索引源）。

## 链接

- GitHub：<https://github.com/pddrwang/dsh-ddj>
- 插件市场索引（GitHub Pages）：<https://pddrwang.github.io/dsh-ddj/index.json>
- npm：`@drwdz/dsh-ddj-workbench`、`@drwdz/dsh-ddj-biomed`、`@drwdz/ddj-skills`、`@drwdz/ddj-mcp`、`@drwdz/ddj-tools`

> DSH 里：插件 → 实验性插件 → 自定义插件索引（开启）→ 发现 → 添加索引源 → 粘贴上面的 Pages 索引 URL。

## 支持叮咚鸡

叮咚鸡本地优先、免费使用。打赏**完全自愿**，不影响功能、优先级与技术支持——它只是对已交付工作的认可。

| 渠道 | 链接 |
|---|---|
| GitHub Sponsors | <https://github.com/sponsors/pddrwang> |
| 爱发电 | <https://afdian.net/a/pddrwang> |
| 微信 / 支付宝 | 见工作台「运行环境 → 支持叮咚鸡」中的二维码（`~/ddj/sponsor/`） |

> 配置方式：编辑 `~/ddj/sponsor.json`（链接与二维码标签），把赞赏码图片放到 `~/ddj/sponsor/wechat.png` 与 `alipay.png`，工作台即自动显示。
> 说明：打赏是赠与，不购买任何服务承诺；不开通付费墙，也不因打赏改变审计与验收标准。

## 发布

发新版时（版本号在 `plugins/*/package.json` 改）一条命令同步三条通道：

```bash
node market/release.mjs --push            # 构建 + 打包 + 校验 + 同步 docs/ + 推送 GitHub（Pages 自动重建）
NPM_TOKEN=*** node market/release.mjs --publish --push "chore: release"   # 额外发布到 npm
```

`market/verify.mjs` 会拦下：禁止路径、本机家目录、密钥特征、sha 不一致。发布前请确认 `git status` 里没有 `api_keys.json`。
