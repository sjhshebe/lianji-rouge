#!/usr/bin/env bash
# 检查仓库中是否存在疑似密钥/令牌，以及 .env 文件是否被跟踪。
# 验收项：仓库无密钥。本脚本在 CI 与本地均可运行。
set -euo pipefail

cd "$(dirname "$0")/../.."

patterns=(
  "BEGIN (RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY"
  "sk_live_[A-Za-z0-9]{16,}"
  "pk_live_[A-Za-z0-9]{16,}"
  "AKIA[0-9A-Z]{16}"
  "ghp_[A-Za-z0-9]{36}"
  "AIza[0-9A-Za-z_-]{30,}"
)

regex="$(IFS='|'; echo "${patterns[*]}")"

matched="$(
  grep -rInE "$regex" . 2>/dev/null \
    | grep -vE '^\./(node_modules|dist|coverage|\.git|\.codebuddy)/' \
    || true
)"

if [ -n "$matched" ]; then
  echo "检测到疑似密钥/令牌，禁止提交：" >&2
  echo "$matched" >&2
  exit 1
fi

# 检查 .env 密钥文件是否被 git 跟踪（排除合法模板：.env.example、.env.production.example 等 *.example）
if git ls-files 2>/dev/null \
  | grep -E '(^|/)\.env(\.|$)' \
  | grep -vE '(^|/)\.env[^/]*\.example$' \
  | grep -q .; then
  echo "错误：.env 密钥文件被 git 跟踪，禁止提交密钥文件（使用 .env.example 模板）" >&2
  exit 1
fi

echo "通过：未检测到疑似密钥/令牌，.env 未被跟踪"
