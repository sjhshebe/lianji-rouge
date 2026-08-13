#!/usr/bin/env bash
# 检查 assets/processed 中的每个素材是否在素材登记表中有记录。
# 验收项：仓库无未登记素材。本脚本在 CI 与本地均可运行。
set -euo pipefail

cd "$(dirname "$0")/../.."

LEDGER="docs/assets/ASSET_LEDGER.csv"
PROCESSED_DIR="assets/processed"

if [ ! -f "$LEDGER" ]; then
  echo "错误：缺少素材登记表 $LEDGER" >&2
  exit 1
fi

count="$(find "$PROCESSED_DIR" -type f ! -name '.gitkeep' 2>/dev/null | wc -l | tr -d ' ')"

if [ "$count" -gt 0 ]; then
  missing=0
  while IFS= read -r file; do
    name="$(basename "$file")"
    if ! grep -qF "$name" "$LEDGER"; then
      echo "未登记素材：$file" >&2
      missing=1
    fi
  done < <(find "$PROCESSED_DIR" -type f ! -name '.gitkeep')
  if [ "$missing" -ne 0 ]; then
    exit 1
  fi
fi

echo "通过：素材登记检查完成（assets/processed 素材数=${count}）"
