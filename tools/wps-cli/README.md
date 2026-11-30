# wps-cli — WPS Office 文档命令行工具

单文件实现：`wps_cli.py`（纯标准库 + 已装的 python-docx / openpyxl / python-pptx，
外部命令只用 `soffice` / `pdftotext` / `pdfinfo` / `open`）。不联网、不新增依赖。

```
~/.local/bin/wps-cli  ->  ~/ddj/tools/wps-cli/wps_cli.py
```

```bash
wps-cli --version      # wps-cli 1.0.0
wps-cli --help
wps-cli <command> -h
```

所有命令都支持 `--json`（放在子命令前后都行），JSON 统一带 `ok` / `command` 字段。

## 命令一览

| 命令 | 一句话 | 主要参数 |
| --- | --- | --- |
| `info <file>` | 格式/大小 + 结构统计（docx 段落·字数·表格·标题层级；xlsx 工作表行列；pptx 幻灯片·备注；pdf 页数） | `--json` |
| `text <file>` | 抽纯文本（docx 正文+表格；xlsx 全单元格；pptx 文本框+备注；pdf 走 pdftotext） | `--json` |
| `tables <file>` | 把 docx 每个表 / xlsx 每个工作表导出成 CSV（UTF-8 BOM，WPS/Excel 直接打开不乱码） | `--out DIR`（必填）、`--json` |
| `replace <file>` | docx 正文与表格内查找替换，保留 run 级格式 | `--find`（必填）、`--replace`、`--out FILE`、`--in-place`、`--count` |
| `pdf <file>` | 用 `soffice --headless --convert-to pdf` 转 PDF，并校验产物 | `--out FILE`、`--json` |
| `open <file>` | `open -a wpsoffice` 用 WPS 打开（macOS，非阻塞） | `--json` |

退出码：`0` 成功 / `1` 运行失败 / `2` 用法错误 / `3` unsupported（格式不支持或依赖缺失）。

## 真实输出示例

样例文件由 `examples/make_samples.py` 生成（python-docx / openpyxl / python-pptx 各造一份）：

```bash
python3.12 examples/make_samples.py /tmp/wpscli-demo
```

> 注意用 `python3.12`：本机 PATH 上的 `python3` 解析到 Homebrew python 3.14，没有装
> python-docx/openpyxl/python-pptx；`wps-cli` 自身的 shebang 已直接钉在
> `/opt/homebrew/bin/python3.12`，所以 `wps-cli ...` 不受此影响。

### info

```console
$ wps-cli info sample.docx
文件: sample.docx
格式: docx
大小: 37222 字节
段落数: 6（含表格内共 19）
字数(字符): 132；词数(空白切分): 26；汉字: 82
表格数: 2（共 5 行）
标题层级: 1:2, 2:1
文档标题(core): wps-cli 自测文档

$ wps-cli info sample.xlsx
文件: sample.xlsx
格式: xlsx
大小: 5583 字节
工作表数: 2
  - 入组: 4 行 × 3 列
  - 终点: 3 行 × 3 列

$ wps-cli info sample.pptx
文件: sample.pptx
格式: pptx
大小: 35066 字节
幻灯片数: 3
含备注的幻灯片: 1
形状总数: 6
```

```console
$ wps-cli info sample.docx --json
{
  "ok": true,
  "command": "info",
  "file": "sample.docx",
  "format": "docx",
  "size_bytes": 37222,
  "paragraphs": 6,
  "paragraphs_including_tables": 19,
  "chars": 132,
  "words": 26,
  "cjk_chars": 82,
  "tables": 2,
  "table_rows": 5,
  "headings": {
    "1": 2,
    "2": 1
  },
  "core_title": "wps-cli 自测文档"
}
```

### text

```console
$ wps-cli text sample.docx
材料与方法
本研究纳入 42 例受试者，随访 12 个月。
结果
主要终点
主要终点为总生存期(OS)，次要终点为无进展生存期(PFS)。
备注：替换脚本应保持本段格式不变。
指标	试验组	对照组
n	42	40
OS 中位数(月)	18.4	12.1
不良事件	发生率
乏力	12/42 (28.6%) [占位]

$ wps-cli text sample.pptx
# Slide 1
wps-cli 自测演示
docx / xlsx / pptx / pdf 一体化命令行
# Slide 2
关键数据
指标	数值
ORR	38.1%
# Notes 2
备注：本页数据来自样例，非真实结果。
# Slide 3
结论
三份样例文件均已生成，可用于实测。
```

`text` 配 `--json` 时多带 `chars` / `words` / `cjk_chars` / `lines` 与全文 `text` 字段。

### tables

```console
$ wps-cli tables sample.docx --out csv_out
导出 2 个表 → csv_out
  - table1: 3 行 × 3 列 → sample.table01.csv (69 字节)
  - table2: 2 行 × 2 列 → sample.table02.csv (58 字节)

$ wps-cli tables sample.xlsx --out csv_out --json
{
  "ok": true,
  "command": "tables",
  "file": "sample.xlsx",
  "format": "xlsx",
  "out_dir": "csv_out",
  "count": 2,
  "tables": [
    {"sheet": "入组", "rows": 4, "cols": 3, "path": "csv_out/sample.入组.csv", "bytes": 85},
    {"sheet": "终点", "rows": 3, "cols": 3, "path": "csv_out/sample.终点.csv", "bytes": 58}
  ]
}
```

### replace

```console
$ wps-cli replace sample.docx --find '42 例受试者' --replace '58 例受试者' --out step1.docx
扫描段落: 19
替换次数: 1
写入: step1.docx（out）

$ wps-cli replace step1.docx --find '[占位]' --replace '（复核后）' --in-place
扫描段落: 19
替换次数: 1
写入: step1.docx（in-place）

$ wps-cli replace sample.docx --find '主要终点' --replace '主要研究终点' --count
2

$ wps-cli text step1.docx
材料与方法
本研究纳入 58 例受试者，随访 12 个月。
...
乏力	12/42 (28.6%) （复核后）
```

跨 run 命中（例如 `42` 是加粗 run、` 例受试者` 在后面普通 run 里）时，按原字符位置比例把替换
文本分摊回各自的 run，**run 数量与各自格式都不变**：

```
替换前: run[0]='本研究纳入 '  run[1] bold=True '42'  run[2]=' 例受试者，'  run[3]='随访 12 个月。'
替换后: run[0]='本研究纳入 '  run[1] bold=True '58'  run[2]=' 例受试者，'  run[3]='随访 12 个月。'
```

### pdf

```console
$ wps-cli pdf sample.docx
wps-cli: unsupported: soffice 存在但不可用（退出码 126）：/opt/homebrew/bin/soffice: line 2:
/Applications/LibreOffice.app/Contents/MacOS/soffice: No such file or directory ...
——通常是 LibreOffice.app 缺失/被移动，包装器 /opt/homebrew/bin/soffice 成了悬空转发；
修复：`brew reinstall --cask libreoffice`
```

本机 `soffice` 目前是悬空的（详见 `~/ddj/_audit/20261125/wps-cli.md`），因此 `pdf` 如实报
`unsupported` 并退 3。装回 LibreOffice 后同样命令即产出 PDF，并做三重校验：
文件存在、非 0 字节、`%PDF` 魔数；校验通过才从临时目录搬到目标路径，再用 `pdfinfo` 报页数。

### open

```console
$ wps-cli open sample.docx
已用 wpsoffice 打开: sample.docx
子进程 PID: 40556（非阻塞）
```

## 已知限制

- `replace` 只处理 docx 的**正文段落与表格单元格**（含嵌套表格）；页眉页脚、脚注、文本框、超链接内文字不在范围内。替换文本继承「命中起点所在 run」的格式。
- `tables` 的「表」指 docx 的每个 `w:tbl`、xlsx 的每个工作表；xlsx 不单独拆分 Excel 列表对象（ListObject），整表连同它一起导出。pptx 不支持。
- `pdf` 依赖 `soffice`（LibreOffice）；`text <pdf>` 依赖 `pdftotext`（poppler）。缺任何一个都报 `unsupported` + 退出码 3，不会假成功。
- `open` 仅 macOS，且要求 `/Applications/wpsoffice.app` 存在。
- 旧版二进制格式 `.doc/.xls/.ppt` 不支持，会提示先另存为 `.docx/.xlsx/.pptx`。
- CSV 统一 UTF-8 with BOM，便于 WPS/Excel 双击直开；如需无 BOM 请自行转码。

## 与既有 WPS 资产的关系

`~/ddj/tools/wps-agent` 与 `~/ddj/tools/wps-mcp-server` 都是 **MCP 服务器**，不是 CLI，
本轮只做只读判定、未改动。见 `~/ddj/_audit/20261125/wps-cli.md` 第 5 节：`wps-agent` 在本机
连 `import` 都过不去（`wps_bridge` 顶层依赖 Windows COM 的 `pythoncom`），`wps-mcp-server`
功能面是「从零创建文档」，与 `wps-cli` 的「对既有文件检索/导出/转换」几乎不重叠。
