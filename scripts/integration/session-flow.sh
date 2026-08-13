#!/usr/bin/env bash
# 会话全链路集成验证（M1-03）。
# 前提：1) 已构建 game-server（pnpm build） 2) PostgreSQL 运行中（docker compose up -d db）
# 用法：bash scripts/integration/session-flow.sh
set -euo pipefail

cd "$(dirname "$0")/../.."

PORT=3900
BASE="http://127.0.0.1:${PORT}"
LOG="/tmp/roguelink-session-flow.log"

DATABASE_URL="postgresql://roguelink:roguelink_dev_password@localhost:5432/roguelink?schema=public"

# 清理旧日志与临时文件
rm -f "$LOG" /tmp/me.json /tmp/session-flow-cookie.txt

echo "▶ 启动 game-server（生产产物，端口 $PORT）..."
NODE_ENV=test \
  PORT=$PORT \
  DATABASE_URL="$DATABASE_URL" \
  ALLOWED_ORIGINS="http://localhost:5173,http://localhost:8080" \
  SESSION_COOKIE_NAME=roguelink_session \
  node apps/game-server/dist/index.js >"$LOG" 2>&1 &
SERVER_PID=$!
trap 'kill $SERVER_PID 2>/dev/null || true' EXIT

for _ in $(seq 1 30); do
  if curl -sf "$BASE/health/live" >/dev/null 2>&1; then break; fi
  sleep 0.5
done

echo "=== 1. 创建游客会话（期望 201 + 正确 Cookie 属性）==="
RESP="$(curl -s -i -X POST "$BASE/api/v1/sessions/guest" \
  -H "Content-Type: application/json" \
  -H "Origin: http://localhost:5173" \
  -d '{"displayName":"集成测试"}')"

echo "$RESP" | head -1
echo "$RESP" | grep -i "^set-cookie:" || { echo "✖ 缺少 Set-Cookie"; exit 1; }
echo "$RESP" | grep -q "201" || { echo "✖ 期望 201"; exit 1; }
echo "$RESP" | grep -qi "HttpOnly" || { echo "✖ 缺 HttpOnly"; exit 1; }
echo "$RESP" | grep -qi "SameSite=Lax" || { echo "✖ 缺 SameSite=Lax"; exit 1; }
echo "$RESP" | grep -qi "Path=/" || { echo "✖ 缺 Path=/"; exit 1; }
echo "$RESP" | grep -qi "Secure" && { echo "✖ 非生产环境不应有 Secure"; exit 1; }
echo "$RESP" | grep -qi "token" && { echo "✖ 响应体不应包含令牌"; exit 1; }
echo "✓ Cookie 属性与响应体正确"

COOKIE="$(echo "$RESP" | grep -i "^set-cookie:" | sed 's/^[Ss]et-[Cc]ookie: //' | cut -d';' -f1)"
echo "$COOKIE" > /tmp/session-flow-cookie.txt

echo "=== 2. 携带 Cookie 恢复身份（GET /me，期望 200）==="
CODE="$(curl -s -o /tmp/me.json -w "%{http_code}" "$BASE/api/v1/me" -H "Cookie: $COOKIE")"
[ "$CODE" = "200" ] || { echo "✖ 期望 200，得到 $CODE"; exit 1; }
grep -q '"displayName":"集成测试"' /tmp/me.json || { echo "✖ /me 未返回正确身份"; exit 1; }
echo "✓ 会话恢复成功：$(cat /tmp/me.json)"

echo "=== 3. 恶意 Origin 的写请求被拒绝（期望 403）==="
CODE="$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/v1/sessions/guest" \
  -H "Content-Type: application/json" -H "Origin: https://evil.example" -d '{"displayName":"x"}')"
[ "$CODE" = "403" ] || { echo "✖ 期望 403，得到 $CODE"; exit 1; }
echo "✓ 跨域写请求被 Origin 校验拒绝"

echo "=== 4. 非法昵称被 Schema 拒绝（期望 400）==="
CODE="$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/v1/sessions/guest" \
  -H "Content-Type: application/json" -H "Origin: http://localhost:5173" -d '{"displayName":""}')"
[ "$CODE" = "400" ] || { echo "✖ 期望 400，得到 $CODE"; exit 1; }
echo "✓ Schema 校验生效"

echo "=== 5. 无 Cookie 访问 /me（期望 401 SESSION_EXPIRED）==="
CODE="$(curl -s -o /tmp/me-unauth.json -w "%{http_code}" "$BASE/api/v1/me")"
[ "$CODE" = "401" ] || { echo "✖ 期望 401，得到 $CODE"; exit 1; }
grep -q "SESSION_EXPIRED" /tmp/me-unauth.json || { echo "✖ 缺少稳定错误码"; exit 1; }
echo "✓ 未认证访问被拒并返回 SESSION_EXPIRED"

echo "=== 6. 服务日志不含令牌（安全审计）==="
grep -qF "$COOKIE" "$LOG" && { echo "✖ 日志泄露 Cookie 令牌"; exit 1; }
grep -qF "roguelink_session=" "$LOG" && { echo "✖ 日志含 Cookie 名值"; exit 1; }
echo "✓ 日志无令牌泄露"

echo ""
echo "全部通过 ✅（数据库会话记录数：$(docker exec roguelink-dev-db-1 psql -U roguelink -d roguelink -tAc 'SELECT count(*) FROM "sessions"')）"
