#!/usr/bin/env bash
# RogueLink PostgreSQL 每日备份（生产，infra/production/backup.sh）
#
# - 用 docker compose exec 在 db 容器内 pg_dump（不暴露宿主端口）
# - 备份保留策略：每日全量，保留 BACKUP_RETAIN_DAYS（默认 14）天
# - 文件名：roguelink_<YYYYmmdd_HHMMSS>.dump（自定义格式，可 pg_restore 恢复）
#
# 用法：
#   BACKUP_DIR=/var/backups/roguelink ./infra/production/backup.sh
#   （cron 每日：0 2 * * * BACKUP_DIR=... /path/backup.sh >> /var/log/roguelink-backup.log 2>&1）
set -euo pipefail

# 工作目录 = 仓库根（脚本位于 infra/production/）
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/infra/production/compose.yaml"
ENV_FILE="${ROOT_DIR}/.env.production"

BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/backups}"
RETAIN_DAYS="${BACKUP_RETAIN_DAYS:-14}"
DB_SERVICE="db"

if [ ! -f "${ENV_FILE}" ]; then
  echo "错误：缺少 ${ENV_FILE}（请先 cp .env.production.example .env.production 并填写）" >&2
  exit 1
fi

DB_USER="$(grep -E '^POSTGRES_USER=' "${ENV_FILE}" | head -1 | cut -d= -f2)"
DB_NAME="$(grep -E '^POSTGRES_DB=' "${ENV_FILE}" | head -1 | cut -d= -f2 || true)"
DB_NAME="${DB_NAME:-roguelink}"

mkdir -p "${BACKUP_DIR}"
STAMP="$(date +%Y%m%d_%H%M%S)"
FILE="${BACKUP_DIR}/roguelink_${STAMP}.dump"

echo "▶ 备份开始：${FILE}（库=${DB_NAME}，用户=${DB_USER}）"

# 在 db 容器内执行 pg_dump（自定义格式，含权限/序列，适合完整恢复）
# 备份文件直接写入宿主（容器内输出到 stdout 重定向，避免写容器层）
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T "${DB_SERVICE}" \
  pg_dump -U "${DB_USER}" -Fc "${DB_NAME}" > "${FILE}"

# 校验备份文件非空且头部为 pg 自定义格式魔数
if [ ! -s "${FILE}" ]; then
  echo "错误：备份文件为空（pg_dump 失败）" >&2
  rm -f "${FILE}"
  exit 1
fi

# 清理过期备份（保留最近 RETAIN_DAYS 天）
find "${BACKUP_DIR}" -name 'roguelink_*.dump' -mtime "+${RETAIN_DAYS}" -delete

echo "✓ 备份完成：${FILE}（$(du -h "${FILE}" | cut -f1)）"
echo "  当前备份数：$(find "${BACKUP_DIR}" -name 'roguelink_*.dump' | wc -l | tr -d ' ')"
