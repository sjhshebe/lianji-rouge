# Project RogueLink

2D 俯视角多人合作网页肉鸽游戏（MVP 开发中）。技术栈：TypeScript、Phaser、React、Colyseus、PostgreSQL，pnpm workspace 单仓库管理。

> 当前阶段：**M1-05 完成 — Phaser 空地图与 React/Phaser 事件桥**（渲染层与 UI 层边界打通，浏览器端到端验证通过）。
> 详细设计与决策见 `docs/网页联机肉鸽游戏_初步开发文档.md` 与 `docs/decisions/`。

## 环境要求

| 工具    | 版本              | 说明                                                                   |
| ------- | ----------------- | ---------------------------------------------------------------------- |
| Node.js | 24 LTS（≥22.12）  | 使用 `.nvmrc` 锁定 24.19.0                                             |
| pnpm    | 10.28.2           | 见 `packageManager` 字段，`corepack enable` 或 `npm i -g pnpm@10.28.2` |
| Docker  | ≥ 24 + Compose v2 | 仅本地开发数据库需要                                                   |

## 快速开始

### 方式一：Docker 一键启动（Web + Server + PostgreSQL）

```bash
# 1. 安装依赖并启用本地 CI 门禁（宿主机仅需一次）
pnpm install
git config core.hooksPath .githooks

# 2. 准备环境变量并一键启动全部服务
cp .env.example .env
docker compose up -d --build
```

启动后：

- Web 客户端：<http://localhost:8080>（nginx 服务静态产物，`/api` 已反代到游戏服务）
- 游戏服务：<http://localhost:3000/health/live>
- 认证 API：`POST /api/v1/sessions/guest`（创建游客会话，Set-Cookie 安全属性）、`GET /api/v1/me`（恢复身份）
- PostgreSQL：`localhost:5432`（用户 `roguelink`；首次使用需 `pnpm db:migrate` 或集成脚本自动建表）

### 方式二：宿主机热重载开发（推荐日常开发）

```bash
pnpm install
git config core.hooksPath .githooks
cp .env.example .env
ln -s ../../.env apps/game-server/.env   # Prisma CLI 读取配置所需
docker compose up -d db      # 仅启动数据库
pnpm db:migrate              # 首次运行：执行数据库迁移
pnpm dev                     # Web(http://localhost:5173) + Server 在宿主机热重载
```

## 常用命令

| 命令                                | 作用                                                                             |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm dev`                          | 并行启动全部应用的开发模式                                                       |
| `pnpm build`                        | 构建全部包与应用                                                                 |
| `pnpm typecheck`                    | TypeScript 类型检查（全部包）                                                    |
| `pnpm lint`                         | ESLint 检查                                                                      |
| `pnpm format` / `pnpm format:check` | Prettier 格式化 / 检查                                                           |
| `pnpm test` / `pnpm test:watch`     | Vitest 单元测试（一次 / 监听）                                                   |
| `pnpm ci:check`                     | 本地一键 CI：锁文件校验 → 类型检查 → Lint → 格式化 → 单测 → 构建 → 密钥/素材检查 |
| `bash scripts/ci/check-secrets.sh`  | 检查仓库无密钥、无 `.env` 入库                                                   |
| `bash scripts/ci/check-assets.sh`   | 检查 `assets/processed` 素材均有登记                                             |

## 仓库结构

```text
apps/
├── web/                   # React + Vite 客户端（Phaser 后续引入）
└── game-server/           # Express 服务端（Colyseus 后续引入）
packages/
├── protocol/              # 消息类型、错误码、Zod Schema（M1-02 填充）
├── movement/              # 共享运动数学（后续填充）
└── content-schema/        # 内容配置定义（后续填充）
content/                   # 经 Schema 校验的 JSON 内容配置
assets/                    # raw（原始）/ processed（发布）素材与 ATTRIBUTION.md
infra/                     # 部署与运维配置（M4 填充）
tests/                     # e2e / load 测试目录（后续填充）
docs/
├── 网页联机肉鸽游戏_初步开发文档.md
├── decisions/             # ADR
└── assets/ASSET_LEDGER.csv  # 素材登记表
scripts/ci/                # CI 检查脚本（密钥、素材登记）
```

## 质量基线

- 全部依赖锁定精确版本并提交 `pnpm-lock.yaml`；
- **本地 CI 门禁**：`git config core.hooksPath .githooks` 启用后，提交前自动快检（类型检查/Lint/格式化/单测），推送前自动运行完整 `pnpm ci:check`，失败即阻止；
- CI 可手动一键复现（`pnpm ci:check`），也可由 GitHub Actions 自动执行（`.github/workflows/ci.yml`）：安装锁定依赖 → 类型检查 → Lint → 格式化检查 → 单测 → 构建 → 密钥/素材检查；
- 所有外部输入必须运行时校验，错误使用稳定错误码（M1-02 建立）；
- 服务端权威：坐标、伤害、随机、掉落、奖励、胜负均由服务端判定；
- 密钥只经环境变量注入，`.env` 禁止提交。

## 已知限制（M1-01 验收时点）

- 尚未接入 Phaser、Colyseus、Zod、Prisma、Pino（由 M1-02 起各任务卡引入）；
- `/health/ready` 目前无实际检查项，接入数据库后补充；
- 未配置生产镜像与 Caddy（M4 阶段）；
- 素材登记表为空（尚未引入任何素材）。
