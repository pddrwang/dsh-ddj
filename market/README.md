# 叮咚鸡市场包（ddj market）

本目录把叮咚鸡套件打成 5 个**自包含**安装包，并带**打包守卫**（密钥/私有数据/本机路径扫描）。

```
market/
  market.json          # 清单：id/name/version/kind/tarball/sha256/bytes/install
  packages/*.tgz       # 5 个安装包
  pack.mjs             # 打包器（打包完自动调用 verify.mjs）
  verify.mjs           # 守卫：归档清单 + 密钥扫描 + 本机路径检查 + manifest 一致性
  README.md            # 本文件：安装 / 卸载 / 升级
  publish.md           # 发布到 npm registry / DSH 官方市场的模板
```

## 包清单

| 包 | kind | 装到 | 说明 |
| --- | --- | --- | --- |
| `dsh-ddj-workbench-0.7.2.tgz` | `dsh-plugin` | DSH profile 的 `node_modules`（经插件管理器） | 研究工作台主面板：闭环 UI、资料库、手稿预览与 Windows 兼容 Host |
| `dsh-ddj-biomed-1.2.2.tgz` | `dsh-plugin` | 同上 | persona、4 个研究 preset、技能目录与 8 台 MCP；portable 配置不写死用户路径 |
| `ddj-skills-1.1.0.tgz` | `skill-bundle` | `~/ddj/skills/`（DSH preset 的 `skillDir`） | 40 个规范技能，浏览器/绘图脚本支持 Windows 临时目录 |
| `ddj-tools-1.1.0.tgz` | `tool-bundle` | `~/ddj/`（解压后即 `tools/ biomed_bus/ load_keys.* windows/`） | 控制面、CLI、DOCX 预览、绘图检查、Self-check 与 Windows 包装 |
| `ddj-mcp-1.1.0.tgz` | `mcp-bundle` | `~/ddj/`（解压出 `mcp-servers/` 与 `tools/mcp-bridge.mjs`） | MCP 服务器源码、8 台服务器定义与跨平台启动桥 |

依赖：
- **Node.js ≥ 22**（DSH 自带运行时亦可）。
- **ego lite（可选但强烈推荐）**：`workbench` 的浏览器能力与 `cnki` MCP 的浏览器后端都走 ego lite
  （`ego-browser nodejs`）。未安装时工作台其余功能可用，但浏览器类技能不可用。
- Python 3.12（`tools/`、`biomed_bus/` 的运行期依赖）；技能包里的脚本各自声明依赖。

## 安装（macOS / Linux）

```bash
# 0) 前置：把五个包解到临时目录
mkdir -p /tmp/ddj-market && tar -xzf market.json 所在的目录/packages/*.tgz -C /tmp/ddj-market   # 按需逐个解

# 1) plugin_manager 安装插件包（file: + 绝对路径）
#    DSH 的插件管理器接口（GUI/CLI 均可）：install_bundle
#    示例（把 <abs> 换成本机绝对路径）：
#      file:/Users/<you>/ddj/market/packages/dsh-ddj-workbench-0.7.2.tgz
#      file:/Users/<you>/ddj/market/packages/dsh-ddj-biomed-1.2.2.tgz
dsh plugin --profile web add file:/absolute/path/dsh-ddj-workbench-0.7.2.tgz
dsh plugin --profile web add file:/absolute/path/dsh-ddj-biomed-1.2.2.tgz

# 2) 技能库
mkdir -p ~/ddj && tar -xzf packages/ddj-skills-1.1.0.tgz -C ~/ddj     # 解出 ~/ddj/skills
mkdir -p ~/ddj && tar -xzf packages/ddj-mcp-1.1.0.tgz -C ~/ddj --strip-components=1

# 3) 工具链（控制面 + CLI + Windows 包装）
mkdir -p ~/ddj && tar -xzf packages/ddj-tools-1.1.0.tgz -C ~/ddj
#    然后在 DSH preset 里把 skillDir 指向 ~/ddj/skills；MCP 走 tools/mcp-bridge.mjs（见下）

# 4) 重启 DSH 桌面端，右侧栏应出现「叮咚鸡」面板
```

MCP 服务器（`biomed` 包的 portable `cordis.patch.yml` 已按下面的写法生成）：

```json
{
  "command": "node",
  "args": ["${DDJ_ROOT}/tools/mcp-bridge.mjs"],
  "env": { "DDJ_MCP_SERVER": "pubmed" }
}
```

`${DDJ_ROOT}` 由 `tools/mcp-bridge.mjs` 在运行期展开为 `$HOME/ddj`（Windows 上为 `%USERPROFILE%\ddj`），
所以同一份 preset 在 macOS/Linux/Windows 通用。

## 安装（Windows，PowerShell）

```powershell
# 0) 解包
New-Item -ItemType Directory -Force $env:TEMP\ddj-market | Out-Null
tar -xzf .\packages\ddj-tools-1.1.0.tgz -C $env:TEMP\ddj-market

# 1) 工具链落到 %USERPROFILE%\ddj
New-Item -ItemType Directory -Force "$env:USERPROFILE\ddj" | Out-Null
tar -xzf .\packages\ddj-tools-1.1.0.tgz -C "$env:USERPROFILE\ddj"
tar -xzf .\packages\ddj-mcp-1.1.0.tgz -C "$env:USERPROFILE\ddj" --strip-components=1
tar -xzf .\packages\ddj-skills-1.1.0.tgz -C "$env:USERPROFILE\ddj"

# 2) 包装脚本（windows\ 目录）：把 ddj.cmd / wps-cli.cmd 放进 PATH 上的目录
#    %USERPROFILE%\ddj\windows\ddj.cmd  —— 等价于 macOS/Linux 的 ~/.local/bin/ddj
$env:PATH = "$env:USERPROFILE\ddj\windows;$env:PATH"
ddj status

# 3) 插件包
dsh plugin --profile web add file:C:/Users/<you>/ddj/market/packages/dsh-ddj-workbench-0.7.2.tgz
dsh plugin --profile web add file:C:/Users/<you>/ddj/market/packages/dsh-ddj-biomed-1.2.2.tgz

# 4) 重启 DSH 桌面端
```

> Windows 上 `plugin_manager install_bundle` 的 `file:` 路径请用**正斜杠**（`C:/Users/...`），
> 反斜杠在部分版本会被当转义符。

## 升级

```bash
# 插件：先卸后装（或直接 add 新版本，DSH 会覆盖同 id 包）
dsh plugin --profile web remove @local/dsh-ddj-workbench
dsh plugin --profile web add file:/absolute/path/dsh-ddj-workbench-<new>.tgz

# 技能 / 工具：解压到 ~/ddj 覆盖即可（tar 会覆盖同名文件）
tar -xzf packages/ddj-skills-<new>.tgz -C ~/ddj
```

升级前建议备份 `~/ddj/api_keys.json`、`~/ddj/kb/`、`~/ddj/preferences.json`。

## 卸载

```bash
dsh plugin --profile web remove @local/dsh-ddj-workbench
dsh plugin --profile web remove @local/dsh-ddj-biomed
rm -rf ~/ddj/skills ~/ddj/tools ~/ddj/biomed_bus ~/ddj/windows      # 只删包带来的目录，保留你的数据
```

数据（`~/ddj/kb/`、`~/ddj/api_keys.json`、项目目录）**不在任何包里**，卸载不会删除它们。

## 重新打包 / 自检

```bash
node ~/ddj/market/pack.mjs        # 打包 5 个包 → 写 market.json → 自动跑 verify.mjs
node ~/ddj/market/verify.mjs      # 只跑守卫（校验 packages/ + market.json 一致性）
node ~/ddj/market/verify.mjs path/to/some.tgz   # 校验单个包（负向测试用）
```

守卫会拦下：`api_keys.json`、`.env`、`*.pem`、`id_rsa`、`venvs/`、`archive/`、`_audit/`、`node_modules/`、
`.git/`、`工程文件/`、`原始数据/`、`.mcp.json`、`kb/index.json`；以及文件内容里的 `sk-…`、`eyJhbGciOi`、
`BEGIN … PRIVATE KEY`、`AIza…`，并额外检查**包内不得出现本机家目录路径**（可移植性）。

---

## 本次发布清单（2026-12-02）

目标发布到 npm 公共 registry（作者 `drwdz`）。安装前以 registry 实际可查询版本为准：

| 包 | 版本 | 安装 spec |
|---|---|---|
| `@drwdz/dsh-ddj-workbench` | 0.7.2 | `@drwdz/dsh-ddj-workbench@0.7.2`（DSH 插件） |
| `@drwdz/dsh-ddj-biomed` | 1.2.2 | `@drwdz/dsh-ddj-biomed@1.2.2`（DSH 预设） |
| `@drwdz/ddj-skills` | 1.1.0 | `@drwdz/ddj-skills@1.1.0`（解压到 `~/ddj/skills`） |
| `@drwdz/ddj-tools` | 1.1.0 | `@drwdz/ddj-tools@1.1.0`（解压到 `~/ddj`） |
| `@drwdz/ddj-mcp` | 1.1.0 | `@drwdz/ddj-mcp@1.1.0`（解压到 `~/ddj`，提供 MCP 服务器与 bridge） |

- 机读清单：`market/published.json`；`npm pack <spec>` 可离线取包。
- DSH 内安装：`plugin_manager install_bundle`，target 填上面的 spec（或 `file:` 指向 `packages/*.tgz`）。

## 上架到 DSH 插件市场（自定义索引，format 1）

DSH 官方市场（`@deepseek-ai/dsh-experimental-plugin-market-bundle`）支持自定义插件索引：

1. 启动本地索引主机：`node market/serve.mjs 19998`（只读静态服务，绑定 127.0.0.1）。
2. DSH：**插件 → 实验性插件 → 自定义插件索引（开启）→ 发现 → 添加索引源** → 粘贴 `http://127.0.0.1:19998/index.json`。
3. 在「发现」里即可看到「叮咚鸡工作台」「叮咚鸡生物医学预设」并一键安装（确认框会显示 npm 来源 `@drwdz/*`）。
4. 想给别人用：把 `market/index.json` + `market/icons/` 放到任意 https 静态主机（GitHub Pages / 对象存储），把索引 URL 分享出去即可。**不要**用 http 公网地址（索引里的安装 spec 可被中间人替换）。

索引格式参考：[插件索引文档](https://deepseek-harness.github.io/deepseek-harness/guide/plugin-market.md)（`format: 1`，npm 或 git 来源）。
