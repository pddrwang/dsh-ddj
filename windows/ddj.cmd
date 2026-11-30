@echo off
rem ============================================================================
rem ddj.cmd - 叮咚鸡命令行入口（Windows 版，等价于 POSIX 的 ~/.local/bin/ddj）
rem
rem 用法（cmd 与 PowerShell 都可调用）：
rem   ddj.cmd status
rem   ddj.cmd advance
rem   ddj.cmd mcp-check
rem
rem 根目录解析顺序：%DDJ_ROOT% -> 本脚本上级目录（..\tools\ddj.py 存在时）-> %USERPROFILE%\ddj
rem Python 解析顺序：%DDJ_PYTHON% -> py -3 -> python.exe
rem ============================================================================
setlocal EnableExtensions

rem --- 1) 定位叮咚鸡根目录 ---
if not defined DDJ_ROOT (
  for %%D in ("%~dp0..") do if exist "%%~fD\tools\ddj.py" set "DDJ_ROOT=%%~fD"
)
if not defined DDJ_ROOT set "DDJ_ROOT=%USERPROFILE%\ddj"

set "DDJ_PY_TARGET=%DDJ_ROOT%\tools\ddj.py"
if not exist "%DDJ_PY_TARGET%" (
  echo ddj: 找不到 %DDJ_PY_TARGET% 1>&2
  echo      请设置 DDJ_ROOT 指向叮咚鸡根目录，例如：set DDJ_ROOT=C:\ddj 1>&2
  exit /b 2
)

rem --- 2) 定位 Python ---
if defined DDJ_PYTHON (
  if not exist "%DDJ_PYTHON%" (
    echo ddj: DDJ_PYTHON 指向的文件不存在：%DDJ_PYTHON% 1>&2
    exit /b 2
  )
  "%DDJ_PYTHON%" "%DDJ_PY_TARGET%" %*
  exit /b %ERRORLEVEL%
)

for %%P in (py.exe) do if exist "%%~$PATH:P" (
  "%%~$PATH:P" -3 "%DDJ_PY_TARGET%" %*
  exit /b %ERRORLEVEL%
)

for %%P in (python.exe) do if exist "%%~$PATH:P" (
  "%%~$PATH:P" "%DDJ_PY_TARGET%" %*
  exit /b %ERRORLEVEL%
)

echo ddj: 找不到 Python。请安装 Python 3.12+（勾选 py 启动器或加入 PATH）， 1>&2
echo      或设置 DDJ_PYTHON 指向 python.exe 1>&2
exit /b 2
