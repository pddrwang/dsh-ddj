# 叮咚鸡套件 — Windows 安装与使用

本目录（`<根目录>\windows`）放 Windows 用的启动包装。目标：**不需要 bash / 不需要 `source`**，
MCP 服务器、`ddj`、`wps-cli`、`bsf`、`cochrane` 全部在 cmd 与 PowerShell 里可用。

安装包至少包括四类：前端/DSH 插件、`ddj-tools` 控制面、`ddj-skills` 技能库和
`ddj-mcp` MCP 服务器库。MCP 库解压到同一个 `DDJ_ROOT`，以便 portable preset
从 `${DDJ_ROOT}/tools/mcp-bridge.mjs` 与 `${DDJ_ROOT}/mcp-servers/` 启动服务器。

> 根目录约定：本文用 `C:\ddj` 举例。实际位置任意，用环境变量 `DDJ_ROOT` 指过去即可。
> 包装器会按 `%DDJ_ROOT%` → 脚本上级目录 → `%USERPROFILE%\ddj` 的顺序自动找。

---

## 1. 前置依赖

| 组件 | 用途 | 检查命令（PowerShell） |
| --- | --- | --- |
| Python 3.12+ | 跑 `ddj`、`wps-cli`、各 Python MCP 服务器 | `py -3 --version` |
| Node.js LTS (≥ 18) | 跑 `mcp-bridge.mjs`、`bsf`、`cochrane` | `node --version` |
| pnpm（可选） | 只有需要跑 Node 侧工具链时才用 | `pnpm --version` |
| ego lite | 浏览器检索（bsf / cochrane / cnki 后端） | `ego-browser --version` |
| LibreOffice（可选） | `wps-cli pdf` 转 PDF | `soffice --version` |

一次装好（winget，管理员 PowerShell 不必）：

```powershell
winget install --id Python.Python.3.12 -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id LibreOffice.LibreOffice -e
corepack enable; corepack prepare pnpm@latest --activate
```

ego lite 用官方安装包装完后，确认 `ego-browser` 在 PATH：

```powershell
$env:PATH -split ';' | Select-String -Pattern 'ego'
ego-browser --version
```

---

## 2. 环境变量（PowerShell）

```powershell
# 叮咚鸡根目录（所有包装与 launch 都认这个）
[Environment]::SetEnvironmentVariable('DDJ_ROOT', 'C:\ddj', 'User')

# 指定 Python 解释器（可选；不设则按 py -3 -> python 解析）
[Environment]::SetEnvironmentVariable('DDJ_PYTHON', 'C:\Python312\python.exe', 'User')

# 指定 Node（可选；不设则从 PATH 找 node.exe）
[Environment]::SetEnvironmentVariable('DDJ_NODE', 'C:\Program Files\nodejs\node.exe', 'User')

# ego lite 的可执行文件（可选；不设则从 PATH 找 ego-browser）
[Environment]::SetEnvironmentVariable('EGO_BROWSER_BIN', 'C:\Users\你\AppData\Local\ego\ego-browser.exe', 'User')
```

当前会话立刻生效（不改用户变量）：

```powershell
$env:DDJ_ROOT   = 'C:\ddj'
$env:DDJ_PYTHON = 'C:\Python312\python.exe'
```

> 改完用户级变量后要**开新终端**才生效。
> 查看是否设置成功：`[Environment]::GetEnvironmentVariable('DDJ_ROOT','User')`

---

## 3. 安装步骤（PowerShell）

```powershell
# 3.1 把套件放到根目录（示例：仓库已在 C:\ddj）
Set-Location C:\ddj

# 3.2 建 venv（每个 MCP 一个，名字要与 mcp-bridge 的 --venv 对上）
py -3 -m venv C:\ddj\venvs\cnki-mcp
C:\ddj\venvs\cnki-mcp\Scripts\python.exe -m pip install --upgrade pip
C:\ddj\venvs\cnki-mcp\Scripts\python.exe -m pip install -r C:\ddj\requirements-cnki.txt

# 3.3 装 Python 侧依赖（wps-cli 需要三件套）
py -3 -m pip install python-docx openpyxl python-pptx

# 3.4 API key：把 key 填进 <根目录>\api_keys.json
#     mcp-bridge 启动时自动读它并注入子进程环境，**不会打印明文**
Test-Path C:\ddj\api_keys.json

# 3.5 跑一遍自检
C:\ddj\windows\ddj.cmd mcp-check
```

> **不要**再在 MCP 配置里写 `bash -c 'source load_keys.sh && ...'`：
> Windows 没有 bash，也没有 `source`。改用 `node mcp-bridge.mjs ...`（见第 5 节）。

---

## 4. 日常命令（PowerShell 写法）

```powershell
# ddj：管线 / 交接班 / 体检
C:\ddj\windows\ddj.ps1 status
C:\ddj\windows\ddj.ps1 project-audit
C:\ddj\windows\ddj.ps1 advance
C:\ddj\windows\ddj.ps1 mcp-check

# 想把 ddj 加进 PATH，之后可直接 ddj status
$env:PATH = "C:\ddj\windows;$env:PATH"

# wps-cli：docx / xlsx / pptx / pdf
C:\ddj\windows\wps-cli.cmd info     .\报告.docx
C:\ddj\windows\wps-cli.cmd text     .\报告.docx
C:\ddj\windows\wps-cli.cmd tables   .\数据.xlsx --out .\csv
C:\ddj\windows\wps-cli.cmd replace  .\报告.docx --find "旧值" --replace "新值" --out .\新报告.docx
C:\ddj\windows\wps-cli.cmd pdf      .\报告.docx
C:\ddj\windows\wps-cli.cmd open     .\报告.docx

# browser-search-fallback：真实浏览器兜底检索
C:\ddj\skills\browser-search-fallback\scripts\bsf.cmd europepmc "autism melatonin" 5
C:\ddj\skills\browser-search-fallback\scripts\bsf.ps1 pubmed "BRCA1 ovarian cancer" 10 --wait-human 60

# cochrane：Cochrane Library（CDSR / CENTRAL）
C:\ddj\skills\cochrane-skill\scripts\search.cmd "autism spectrum disorder intervention" 10 reviews
```

退出码约定：

| 命令 | 0 | 1 | 2 | 4 |
| --- | --- | --- | --- | --- |
| `bsf` | 成功 | 失败/无结果 | 用法错误 | 需要人工完成人机验证 |
| `search`（cochrane） | 成功 | ego-browser 失败 | 参数校验失败 | — |
| `mcp-bridge` | 子进程退出码原样透传 | — | 用法错误 | — |

> PowerShell 里 `$LASTEXITCODE` 就是上一条命令的退出码：
> `.\bsf.cmd pubmed "x" 3; $LASTEXITCODE`

---

## 5. MCP 配置：旧写法 → 新写法

旧配置（macOS 专用，Windows 上**必然失败**：`bash` 不存在、`source` 不存在、`/opt/homebrew` 不存在）：

```json
{
  "command": "bash",
  "args": ["-c", "source /Users/你/ddj/load_keys.sh && exec /opt/homebrew/bin/python3.12 -m ai4scholar_mcp.server"]
}
```

新配置（Windows/macOS/Linux 通用；`${DDJ_ROOT}` / `${HOME}` 由 bridge 自己展开）：

| 服务 | 新配置（`command` 一律 `node`） |
| --- | --- |
| ai4scholar | `args: ["C:/ddj/tools/mcp-bridge.mjs", "--python", "${DDJ_ROOT}/venvs/ai4scholar/Scripts/python.exe", "--module", "ai4scholar_mcp.server"]` |
| elsevier-scopus | `args: ["C:/ddj/tools/mcp-bridge.mjs", "--script", "${DDJ_ROOT}/mcp-servers/elsevier-scopus/server.py"]` |
| wos-clarivate | `args: ["C:/ddj/tools/mcp-bridge.mjs", "--script", "${DDJ_ROOT}/mcp-servers/wos-clarivate/server.py"]` |
| cnki | `args: ["C:/ddj/tools/mcp-bridge.mjs", "--venv", "cnki-mcp", "--module", "cnki_mcp", "--env", "CNKI_BROWSER_BACKEND=ego"]` |
| paper-search | `args: ["C:/ddj/tools/mcp-bridge.mjs", "--exec", "paper-search-mcp:paper-search-mcp"]` |

要点：

- `command` 不要写 `bash`，写 `node`（或用 `node.exe` 绝对路径）。
- 路径里可以用 `${DDJ_ROOT}` / `${HOME}` / `~`，bridge 会在 spawn 前展开成本机路径。
  **未展开的 `${...}` 绝对不会传给子进程**——解析不了会直接报错退出（127）并说明缺哪个变量。
- `--venv` 只写 venv 名字即可，bridge 自动按平台挑 `Scripts\python.exe`（Windows）或 `bin/python`（POSIX）。
- `--exec` 支持 `<venv>:<可执行名>`，两套布局都找：`Scripts\<名>.exe` 与 `bin/<名>`。
- `env` 里的值同样支持占位符，例如 `"PYTHONPATH": "${DDJ_ROOT}/tools"`。
- API key 不用写进 MCP 配置：bridge 从 `<根目录>\api_keys.json` 读 `env_var`+`key` 注入。

自检（不启动服务，只打印将要执行的命令与注入的变量名）：

```powershell
node C:\ddj\tools\mcp-bridge.mjs --dry-run --venv cnki-mcp --module cnki_mcp --verbose
node C:\ddj\tools\mcp-bridge.mjs --dry-run --script '${DDJ_ROOT}/mcp-servers/elsevier-scopus/server.py'
```

---

## 6. 常见错误

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| `'bash' 不是内部或外部命令` | 用了旧的 `bash -c` 配置 | 换成 `node mcp-bridge.mjs ...`（第 5 节） |
| `'source' 不是内部或外部命令` | `source` 是 POSIX 内建命令 | 同上；key 注入由 bridge 负责 |
| `mcp-bridge] 找不到 venv：…\venvs\cnki-mcp` | venv 没建或名字拼错 | `py -3 -m venv C:\ddj\venvs\cnki-mcp`；报错信息会列出已装的 venv |
| `无法启动子进程（…）：ENOENT` | `py`/`python` 不在 PATH | 装 Python 并勾选 py 启动器，或设 `$env:DDJ_PYTHON` |
| `占位符无法解析：${XXX}` | 配置里写了不存在的变量 | 用 `${DDJ_ROOT}`/`${HOME}`，或在 `--env` 里补上该变量 |
| `ModuleNotFoundError: No module named '…'` | 用错了解释器（例如全局 python 少了包） | 用 `--venv` 指定 venv，或 `--python` 指定装有该包的解释器 |
| 路径里混用 `/` 与 `\` | 手工拼路径 | 交给 `--script`/`--venv`，或统一用 `Join-Path`；`${DDJ_ROOT}/tools/x.py` 也能用（bridge 会规范化） |
| `无法加载文件 … 未对文件进行数字签名`（跑 .ps1 时） | 执行策略限制 | `powershell -ExecutionPolicy Bypass -File .\ddj.ps1 status`，或 `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| `.cmd` 双击一闪而过 | 参数缺失导致立即退出 | 在 PowerShell 里跑，能看到退出码与报错 |
| `wps-cli pdf` 报 `unsupported: 未找到 soffice` | 没装 LibreOffice | `winget install --id LibreOffice.LibreOffice -e` |
| `bsf` 返回 `needs_human`（退出码 4） | 站点要求人机验证 | 在 ego lite 里打开提示的 Space 完成验证并交还控制，然后重跑；**不要尝试绕过** |
| 中文输出乱码 | 控制台代码页不是 UTF-8 | `chcp 65001`（cmd）或 `[Console]::OutputEncoding = [Text.Encoding]::UTF8`（PowerShell） |

---

## 7. 自检

```powershell
# 静态契约检查：换行符 / POSIX 残留 / 退出码透传 / 引用目标是否存在
py -3 C:\ddj\windows\verify-wrappers.py

# Windows 上再加 --run 真实跑一遍（本机无 cmd/ps1 时只能静态检查）
py -3 C:\ddj\windows\verify-wrappers.py --run
```

---

## 8. 本目录文件

| 文件 | 作用 |
| --- | --- |
| `ddj.cmd` / `ddj.ps1` | `ddj` 入口（转发 `tools\ddj.py`，参数与退出码透传） |
| `wps-cli.cmd` | `wps-cli` 入口（转发 `tools\wps-cli\wps_cli.py`） |
| `verify-wrappers.py` | 包装静态自检（`--run` 可在 Windows 上真跑） |
| `README.md` | 本文件 |

跨平台 MCP 启动器在 `tools\mcp-bridge.mjs`；`bsf.cmd/.ps1`、`search.cmd/.ps1`
分别在各技能的 `scripts\` 目录下。
