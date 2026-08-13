#!/usr/bin/env bash
# 房间全链路集成验证（M1-04）：
# 登录 → 建房 → 订座 → matchmake joinById → 原生 WebSocket 加入 → onJoin 计数 → 非法 token 拒绝。
# 前提：1) 已构建 game-server（pnpm build） 2) PostgreSQL 运行中（docker compose up -d db）
# 用法：bash scripts/integration/room-flow.sh
set -euo pipefail

cd "$(dirname "$0")/../.."

PORT=3901
BASE="http://127.0.0.1:${PORT}"
LOG="/tmp/roguelink-room-flow.log"
DATABASE_URL="postgresql://roguelink:roguelink_dev_password@localhost:5432/roguelink?schema=public"

rm -f "$LOG"

echo "▶ 启动 game-server（端口 $PORT）..."
NODE_ENV=test \
  PORT=$PORT \
  DATABASE_URL="$DATABASE_URL" \
  ALLOWED_ORIGINS="http://localhost:5173,http://localhost:8080" \
  SESSION_COOKIE_NAME=roguelink_session \
  node apps/game-server/dist/index.js >"$LOG" 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  curl -sf "$BASE/health/live" >/dev/null 2>&1 && break
  sleep 0.5
done

BASE_URL="$BASE" WS_BASE_URL="ws://127.0.0.1:${PORT}" node apps/game-server/scripts/room-flow-client.mjs
echo ""
echo "服务端日志尾段："
tail -3 "$LOG"
