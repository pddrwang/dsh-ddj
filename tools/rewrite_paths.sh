#!/bin/bash
# ============================================================================
# rewrite_paths.sh — 叮咚鸡迁移路径重写工具
# 用法: bash rewrite_paths.sh <OLD_HOME> <NEW_HOME>
#   例: bash rewrite_paths.sh /Users/olduser /Users/newuser
# 作用: 将 ddj 内硬编码的旧主目录与 Python 解释器路径重写为目标机路径
# ============================================================================
set -uo pipefail

OLD_HOME="${1:-}"
NEW_HOME="${2:-}"
DDJ_ROOT="${3:-$NEW_HOME/ddj}"

if [[ -z "$OLD_HOME" || -z "$NEW_HOME" ]]; then
  echo "用法: bash rewrite_paths.sh <OLD_HOME> <NEW_HOME> [DDJ_ROOT]"
  exit 1
fi

# macOS 用 sed -i ''，Linux 用 sed -i
SED_IN=(-i)
[[ "$(uname)" == "Darwin" ]] && SED_IN=(-i '')

# 需要重写旧主目录的文件（相对 DDJ_ROOT）
FILES=(
  .mcp.json
  biomed_bus/dashboard_server.py
  biomed_bus/BiomedBus.swift
  dingdongji-vscode/scripts/retrieval_helper.py
  mcp-servers/biomed-supplementary/server.py
  tools/ddj.py
  tools/_dbg_mcp.py
  kb/index.json
)

echo "== 1/2 重写主目录: $OLD_HOME -> $NEW_HOME =="
for f in "${FILES[@]}"; do
  p="$DDJ_ROOT/$f"
  if [[ -f "$p" ]]; then
    sed "${SED_IN[@]}" "s|$OLD_HOME|$NEW_HOME|g" "$p"
    echo "  [OK] $f"
  else
    echo "  [跳过] ${f}（不存在）"
  fi
done

echo "== 2/2 重写 Python 解释器 =="
PY="$(command -v python3.12 || command -v python3 || true)"
if [[ -z "$PY" ]]; then
  echo "  [警告] 未找到 python3.12/python3，跳过解释器重写"
else
  for f in "${FILES[@]}"; do
    p="$DDJ_ROOT/$f"
    [[ -f "$p" ]] && sed "${SED_IN[@]}" "s|/opt/homebrew/bin/python3.12|$PY|g" "$p"
  done
  echo "  [OK] /opt/homebrew/bin/python3.12 -> $PY"
fi

echo
echo "完成。残留检查（应无输出）:"
rg -n "$OLD_HOME|/opt/homebrew" "$DDJ_ROOT" \
  --glob '!venvs/**' --glob '!**/.git/**' --glob '!**/node_modules/**' \
  --glob '!迁移适配指令.md' || echo "  （干净）"
