# 叮咚鸡 Windows 兼容发布

## 2026-12-02

版本：

- `@drwdz/dsh-ddj-workbench@0.7.2`
- `@drwdz/dsh-ddj-biomed@1.2.2`
- `@drwdz/ddj-tools@1.1.0`
- `@drwdz/ddj-skills@1.1.0`
- `@drwdz/ddj-mcp@1.1.0`

修复：

- MCP bridge 解析 Windows `Scripts/python.exe`、`npx.cmd`、`.exe/.cmd/.bat`，不依赖
  `bash` 或 `source`。
- 生物医学 preset 的技能目录在 portable 配置加载时通过 `!!js` 解析 `DDJ_ROOT`，
  `HOME` 和 `USERPROFILE` 均可使用。
- ego-browser MCP 从 PATH 与 Windows/macOS 安装目录发现 CLI，移除写死的 POSIX 环境变量。
- 后端统计、影像组学、绘图、CNKI/PubMed/MCP 检查改用当前 Python 和跨平台 venv 路径。
- 后端自检不再调用 `os.uname()`，磁盘、Python、R 与临时文件路径按平台解析。
- DSH 工作台 Host 支持 Windows DOCX 预览：macOS 使用 `textutil`，其他平台使用标准库
  `tools/docx_to_html.py`。
- `wps-cli open`、项目目录打开、绘图检查与临时输出目录支持 Windows。

打包：

- `ddj-tools` 包含后端、CLI、Windows 包装与 DOCX 转换器。
- `ddj-skills` 包含 40 个规范技能。
- 新增 `ddj-mcp`，包含 MCP 服务器源码、8 台服务器定义和跨平台 bridge。

验证：

- Python 后端 87 项测试通过。
- 前端 8 个模块无头渲染与 jsdom 仪表盘交互通过。
- MCP 快速握手通过（CNKI 在 `--fast` 模式下跳过）。
- 5 个 tgz 的路径、密钥、本机家目录和 SHA-256 守卫全部通过。
- 未在本轮于原生 Windows 主机执行；原生 PowerShell/CMD 仍需 Windows 实机复核。
