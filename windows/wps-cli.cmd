@echo off
rem ============================================================================
rem wps-cli.cmd - wps-cli 的 Windows 入口（docx/xlsx/pptx/pdf 命令行工具）
rem
rem 用法（cmd 与 PowerShell 都可调用）：
rem   wps-cli.cmd info 报告.docx
rem   wps-cli.cmd text 报告.docx
rem   wps-cli.cmd tables 数据.xlsx --out csv
rem   wps-cli.cmd replace 报告.docx --find "旧" --replace "新" --out 新报告.docx
rem   wps-cli.cmd pdf 报告.docx
rem   wps-cli.cmd open 报告.docx
rem
rem 根目录解析顺序：%DDJ_ROOT% -> 本脚本上级目录 -> %USERPROFILE%\ddj
rem Python 解析顺序：%DDJ_PYTHON% -> py -3 -> python.exe
rem 依赖：python-docx / openpyxl / python-pptx（pip install 到所用解释器）
rem ============================================================================
setlocal EnableExtensions

if not defined DDJ_ROOT (
  for %%D in ("%~dp0..") do if exist "%%~fD\tools\wps-cli\wps_cli.py" set "DDJ_ROOT=%%~fD"
)
if not defined DDJ_ROOT set "DDJ_ROOT=%USERPROFILE%\ddj"

set "WPS_CLI=%DDJ_ROOT%\tools\wps-cli\wps_cli.py"
if not exist "%WPS_CLI%" (
  echo wps-cli: 找不到 %WPS_CLI% 1>&2
  echo          请设置 DDJ_ROOT 指向叮咚鸡根目录，例如：set DDJ_ROOT=C:\ddj 1>&2
  exit /b 2
)

if defined DDJ_PYTHON (
  if not exist "%DDJ_PYTHON%" (
    echo wps-cli: DDJ_PYTHON 指向的文件不存在：%DDJ_PYTHON% 1>&2
    exit /b 2
  )
  "%DDJ_PYTHON%" "%WPS_CLI%" %*
  exit /b %ERRORLEVEL%
)

for %%P in (py.exe) do if exist "%%~$PATH:P" (
  "%%~$PATH:P" -3 "%WPS_CLI%" %*
  exit /b %ERRORLEVEL%
)

for %%P in (python.exe) do if exist "%%~$PATH:P" (
  "%%~$PATH:P" "%WPS_CLI%" %*
  exit /b %ERRORLEVEL%
)

echo wps-cli: 找不到 Python。请安装 Python 3.12+（含 py 启动器或加入 PATH）， 1>&2
echo          或设置 DDJ_PYTHON 指向 python.exe 1>&2
exit /b 2
