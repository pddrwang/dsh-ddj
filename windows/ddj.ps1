<#
.SYNOPSIS
  叮咚鸡命令行入口（Windows / PowerShell 版，等价于 POSIX 的 ~/.local/bin/ddj）

.DESCRIPTION
  把参数原样透传给 tools/ddj.py（参数校验只有一处实现）。

  根目录解析顺序：$env:DDJ_ROOT -> 本脚本上级目录（..\tools\ddj.py 存在时）-> $env:USERPROFILE\ddj
  Python 解析顺序：$env:DDJ_PYTHON -> py -3 -> python.exe

.EXAMPLE
  .\ddj.ps1 status
  .\ddj.ps1 mcp-check
  .\ddj.ps1 project-audit

.NOTES
  不用 param() 声明参数——那样子命令的 --flag 会被 PowerShell 当成未知参数名。
  退出码：ddj.py 的退出码原样透传；找不到根目录/Python 时为 2。
#>

$ErrorActionPreference = 'Stop'

function Resolve-DdjRoot {
  if ($env:DDJ_ROOT) { return $env:DDJ_ROOT }
  $parent = Split-Path -Parent $PSScriptRoot
  if ($parent -and (Test-Path -LiteralPath (Join-Path $parent 'tools\ddj.py'))) { return $parent }
  if ($parent -and (Test-Path -LiteralPath (Join-Path $parent 'tools/ddj.py'))) { return $parent }
  return (Join-Path $env:USERPROFILE 'ddj')
}

$root = Resolve-DdjRoot
$target = Join-Path $root 'tools\ddj.py'
if (-not (Test-Path -LiteralPath $target)) {
  $target = Join-Path $root 'tools/ddj.py'
}
if (-not (Test-Path -LiteralPath $target)) {
  Write-Error "ddj: 找不到 $target。请设置 `$env:DDJ_ROOT 指向叮咚鸡根目录（例如 C:\ddj）"
  exit 2
}

$env:DDJ_ROOT = $root

if ($env:DDJ_PYTHON) {
  if (-not (Test-Path -LiteralPath $env:DDJ_PYTHON)) {
    Write-Error "ddj: DDJ_PYTHON 指向的文件不存在：$env:DDJ_PYTHON"
    exit 2
  }
  & $env:DDJ_PYTHON $target @args
  exit $LASTEXITCODE
}

$py = Get-Command py -ErrorAction SilentlyContinue
if ($py) {
  & $py.Source -3 $target @args
  exit $LASTEXITCODE
}

$python = Get-Command python -ErrorAction SilentlyContinue
if ($python) {
  & $python.Source $target @args
  exit $LASTEXITCODE
}

Write-Error 'ddj: 找不到 Python。请安装 Python 3.12+（含 py 启动器或加入 PATH），或设置 $env:DDJ_PYTHON'
exit 2
