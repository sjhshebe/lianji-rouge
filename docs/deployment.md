# RogueLink 部署与运维手册（M4-02 正式部署候选）

> 对应开发文档第 14 章与附录 A。单实例部署（MVP 约束：不得直接置于随机负载均衡后，见 14.4）。
> 配置与脚本：`infra/production/`（compose.yaml、Caddyfile、backup.sh、restore.sh）。

## 1. 拓扑

```text
Internet → Caddy :443（自动 HTTPS/WSS）
             ├── /       → web（nginx 静态）
             ├── /api/*  → game-server:3000
             └── /ws/*   → game-server:3000（WebSocket/WSS）
game-server ↔ PostgreSQL（内部网络，db 不暴露宿主端口）
```

- 单进程单实例（REST + Colyseus 房间同进程，开发文档 6）。
- 对局状态在内存；实例崩溃不恢复局中状态（MVP 已知限制，文档 14.4）。

## 2. 首次部署

前置：域名 DNS 已解析到服务器公网 IP（Caddy 自动申请 Let's Encrypt 证书）。

```bash
# 1) 准备环境变量（密钥仅服务器环境注入，禁止入库）
cp .env.production.example .env.production
#    填写：DOMAIN、POSTGRES_PASSWORD（强密码）、COOKIE_SECRET（openssl rand -hex 32）、ALLOWED_ORIGINS

# 2) 启动生产栈
docker compose -f infra/production/compose.yaml --env-file .env.production up -d --build

# 3) 数据库迁移（发布流程在维护窗口执行，避免多实例竞态）
pnpm --filter @roguelink/game-server db:migrate:deploy
#    或：docker compose -f infra/production/compose.yaml --env-file .env.production exec game-server \
#        npx prisma migrate deploy

# 4) 冒烟测试（开发文档 14.3）
curl -fsS https://<DOMAIN>/health/live
curl -fsS https://<DOMAIN>/api/v1/health/ready
curl -fsS https://<DOMAIN>/health/metrics
# 浏览器：https://<DOMAIN> 建房 → 双人加入 → 移动 → 结算（文档 14.3 smoke test）
```

## 3. 发布流程

```bash
# 1) 本地全量检查（锁文件→类型→Lint→格式→单测→构建→密钥/素材）
pnpm ci:check

# 2) 构建生产镜像并启动
docker compose -f infra/production/compose.yaml --env-file .env.production build
docker compose -f infra/production/compose.yaml --env-file .env.production up -d

# 3) 数据库迁移（若本次发布含 schema 变更）：先备份（见第 5 节）再 migrate deploy

# 4) 冒烟测试（同第 2 节第 4 步）+ 观察 /health/metrics 5 分钟
```

发布纪律：迁移前备份；每个镜像带构建版本标签便于回滚；发布后记录版本。

## 4. 回滚

```bash
# 1) 回滚镜像：使用上一稳定镜像 tag 重建（假设本次 tag vX.Y.Z，上一稳定 tag 已记录）
docker compose -f infra/production/compose.yaml --env-file .env.production build  # 或用保留的旧镜像 tag
docker compose -f infra/production/compose.yaml --env-file .env.production up -d game-server web

# 2) 数据库回滚：
#    - 若迁移可逆（向下迁移）：在维护窗口执行回滚迁移（prisma migrate resolve/rollback，需人工确认）
#    - 若迁移不可逆：用恢复演练恢复发布前备份（见第 5 节 restore.sh）
#    - MVP 建议：schema 变更向后兼容（先加列后删列），代码先新后旧（expand-contract）

# 3) 回滚后冒烟测试并观察指标
```

## 5. 备份与恢复演练

### 每日备份（cron）

```bash
# crontab -e
0 2 * * * BACKUP_DIR=/var/backups/roguelink /path/to/infra/production/backup.sh >> /var/log/roguelink-backup.log 2>&1
```

- `backup.sh`：db 容器内 `pg_dump -Fc` 自定义格式，保留 `BACKUP_RETAIN_DAYS`（默认 14）天。
- 备份文件校验：非空 + pg 自定义格式魔数；备份数输出。

### 恢复演练（至少每季度一次，文档 14.3）

```bash
RESTORE_FILE=/var/backups/roguelink/roguelink_YYYYmmdd_HHMMSS.dump ./infra/production/restore.sh
# 交互确认后：终止连接 → pg_restore --clean --if-exists --no-owner → 验证表数量
```

演练验收：恢复后 `pnpm ci:check` 无关（数据库层），执行健康检查 + 建房/结算 smoke test 确认数据可读。

## 6. 监控（开发文档 12.2）

### 端点

| 端点                   | 用途                                    |
| ---------------------- | --------------------------------------- |
| `/health/live`         | 存活（进程响应）                        |
| `/api/v1/health/ready` | 就绪（依赖检查，可扩展数据库/迁移检查） |
| `/health/metrics`      | 运行指标（见下）                        |

### metrics 指标

```jsonc
{
  "uptimeSec": 3600,
  "memory": { "rssMb": 128.4, "heapUsedMb": 60.1, "heapTotalMb": 80.0 },
  "eventLoop": { "samples": 30, "avgMs": 0.8, "maxMs": 3.2, "lastMs": 0.6 },
  "tick": { "samples": 72000, "avgMs": 1.2, "p95Ms": 4.5, "maxMs": 12.0 },
  "clients": 100,
  "rooms": { "LOBBY": 5, "LOADING": 0, "IN_GAME": 20, "SETTLING": 0, "CLOSED": 0 },
  "settlement": { "total": 40, "failed": 0, "failureRatePct": 0 },
}
```

### 告警阈值建议（工程目标，文档 12.1）

| 指标                      | 告警阈值                        |
| ------------------------- | ------------------------------- |
| tick.p95                  | > 10ms 持续 5 分钟              |
| eventLoop.max             | > 20ms 持续 1 分钟              |
| memory.rss                | > 80% 可用内存                  |
| settlement.failureRatePct | > 0（任何失败即告警，文档 8.2） |
| clients 骤降              | 单次下降 > 30%（可能断连/重启） |

监控采集方式：定时 curl `/health/metrics`（如 node-exporter textfile 或简单 cron + 日志），日志已由 pino 结构化（M4-01），可按 roomId/runId 串联。

## 7. 发布检查表（开发文档附录 A）

- [ ] 版本号、协议版本、内容版本已更新（`buildVersion` 与 `contentVersion`）
- [ ] `pnpm ci:check` 全绿（锁文件/类型/Lint/格式/单测/构建/密钥/素材）
- [ ] 生产镜像构建通过（game-server 非 root + 健康检查；web nginx）
- [ ] 数据库迁移已备份，回滚方案可执行（见第 4、5 节）
- [ ] 备份恢复在近期实际演练过（恢复演练记录）
- [ ] HTTPS/WSS、Cookie（Secure/HttpOnly）、Origin、限流、安全头已验证
- [ ] 所有素材在登记表，许可证与署名完整（docs/assets/ASSET_LEDGER.csv + THIRD_PARTY_NOTICES.md）
- [ ] Credits/隐私说明可访问（assets/CREDITS.md、docs/PRIVACY.md）
- [ ] 跨网络双人从建房到结算 smoke test 通过
- [ ] 监控端点在 `/health/metrics` 可访问，告警阈值配置
- [ ] 已知限制已向测试玩家说明（单实例、崩溃不恢复局中）

## 8. 已知限制（MVP）

- 单实例：多实例需 Colyseus Redis Driver/Presence + 粘性路由（14.4），未启用。
- 实例崩溃：进行中对局不恢复（14.4/MVP 非目标）。
- 分布式限流：当前内存限流（M4-01），多实例阶段迁移 Redis。
- 备份保留 14 天策略可按合规要求调整。
