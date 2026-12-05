# infra/ 部署与运维配置

生产部署资产（M4-02，正式部署候选）：

| 路径                      | 用途                                                                   |
| ------------------------- | ---------------------------------------------------------------------- |
| `production/compose.yaml` | 生产编排：Caddy（HTTPS/WSS）+ game-server + web + PostgreSQL（持久卷） |
| `production/Caddyfile`    | Caddy 自动 HTTPS 与 /、/api、/ws 反代（同源拓扑）                      |
| `production/backup.sh`    | PostgreSQL 每日备份（pg_dump -Fc，保留 N 天）                          |
| `production/restore.sh`   | 备份恢复演练（终止连接 → pg_restore → 验证）                           |
| `.env.production.example` | 生产环境变量示例（根目录；真实密钥禁止入库）                           |

本地开发环境使用根目录 `compose.yaml`（PostgreSQL + game-server + web）。
完整部署/发布/回滚/监控/检查表见 `docs/deployment.md`；隐私说明见 `docs/PRIVACY.md`；
素材署名见 `assets/CREDITS.md`。
