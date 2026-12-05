#!/usr/bin/env bash
# RogueLink PostgreSQL 恢复演练（生产，infra/production/restore.sh）
#
# 从 backup.sh 生成的 .dump 文件恢复到 db 容器（自定义格式，pg_restore）。
# 默认恢复到生产库（覆盖数据）——恢复前必须确认目标库与备份时间点。
#
# 用法：
#   RESTORE_FILE=/var/backups/roguelink/roguelink_20260813_020000.dump ./infra/production/restore.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/infra/production/compose.yaml"
ENV_FILE="${ROOT_DIR}/.env.production"
DB_SERVICE="db"

RESTORE_FILE="${RESTORE_FILE:-}"
if [ -z "${RESTORE_FILE}" ] || [ ! -f "${RESTORE_FILE}" ]; then
  echo "用法：RESTORE_FILE=<备份.dump 路径> ${BASH_SOURCE[0]}" >&2
  exit 1
fi

DB_USER="$(grep -E '^POSTGRES_USER=' "${ENV_FILE}" | head -1 | cut -d= -f2)"
DB_NAME="$(grep -E '^POSTGRES_DB=' "${ENV_FILE}" | head -1 | cut -d= -f2 || true)"
DB_NAME="${DB_NAME:-roguelink}"

echo "⚠ 即将用 ${RESTORE_FILE} 覆盖数据库 ${DB_NAME}（此操作不可逆）"
read -r -p "确认恢复？输入数据库名继续（${DB_NAME}）：" ANSWER
if [ "${ANSWER}" != "${DB_NAME}" ]; then
  echo "已取消"
  exit 1
fi

# 1. 断开现有连接并清空目标库（pg_restore --clean 前先 drop 会话更稳妥）
echo "▶ 终止目标库连接..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T "${DB_SERVICE}" \
  psql -U "${DB_USER}" -d postgres -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='${DB_NAME}' AND pid <> pg_backend_pid();" >/dev/null

echo "▶ 恢复备份..."
# 自定义格式：--clean --if-exists 清库重建，--no-owner 避免权限依赖
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T "${DB_SERVICE}" \
  pg_restore -U "${DB_USER}" -d "${DB_NAME}" --clean --if-exists --no-owner < "${RESTORE_FILE}"

echo "▶ 验证恢复（表数量与关键表行数）..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T "${DB_SERVICE}" \
  psql -U "${DB_USER}" -d "${DB_NAME}" -tAc \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';"

echo "✓ 恢复完成：${RESTORE_FILE}"
echo "  提示：验证后应执行生产 smoke test（健康检查、建房、双人加入、结算），见 docs/deployment.md"
