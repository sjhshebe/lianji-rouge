# Project RogueLink

2D 俯视角多人合作网页肉鸽游戏（MVP 开发中）。技术栈：TypeScript、Phaser、React、Colyseus、PostgreSQL，pnpm workspace 单仓库管理。

> 当前阶段：**M3-03 入口与多人大厅流程已实现**（主菜单、权威单人房间、私人房间大厅、双语与设置已接入）；下一步是数据库环境下的双浏览器联调与 Playwright 视口验收。
> 详细设计见根目录 [`网页联机肉鸽游戏_初步开发文档.md`](./网页联机肉鸽游戏_初步开发文档.md)，协议与架构决策见 `docs/protocol.md` 和 `docs/decisions/`。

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
├── web/                   # React + Vite + Phaser 客户端
└── game-server/           # Express + Colyseus 权威游戏服务
packages/
├── protocol/              # 消息类型、稳定错误码与 Zod Schema
├── movement/              # 客户端/服务端共享运动数学
└── content-schema/        # 角色、武器、敌人和升级等内容 Schema
content/                   # 经 Schema 校验的 JSON 内容配置
assets/                    # raw（原始）/ processed（发布）素材与 ATTRIBUTION.md
infra/                     # 部署与运维配置
tests/                     # e2e / load 测试目录
网页联机肉鸽游戏_初步开发文档.md  # 产品、技术与阶段验收的需求真相来源
docs/
├── protocol.md            # 网络协议说明
├── decisions/             # ADR
└── assets/                # 素材登记表与第三方声明
scripts/ci/                # CI 检查脚本（密钥、素材登记）
```

## 质量基线

- 全部依赖锁定精确版本并提交 `pnpm-lock.yaml`；
- **本地 CI 门禁**：`git config core.hooksPath .githooks` 启用后，提交前自动快检（类型检查/Lint/格式化/单测），推送前自动运行完整 `pnpm ci:check`，失败即阻止；
- CI 可手动一键复现（`pnpm ci:check`），也可由 GitHub Actions 自动执行（`.github/workflows/ci.yml`）：安装锁定依赖 → 类型检查 → Lint → 格式化检查 → 单测 → 构建 → 密钥/素材检查；
- 所有外部输入必须运行时校验，错误使用稳定错误码（M1-02 建立）；
- 服务端权威：坐标、伤害、随机、掉落、奖励、胜负均由服务端判定；
- 密钥只经环境变量注入，`.env` 禁止提交。

## 当前开发重点与已知限制

- 根地址已使用完整主菜单，提供开始游戏、单人游戏、多人游戏、加入房间、设置和中文/English 切换；邀请链接只预填房间码，不自动加入；
- 单人游戏使用服务端权威单人房间；多人先进入大厅，由玩家主动选角和准备，并在全员准备后由房主手动开始；
- 正式多人创建/加入依赖 `DATABASE_URL` 与 PostgreSQL；尚需在数据库环境完成双浏览器、断线恢复和移动/宽屏视口的端到端验收；
- 正式掉落物/拾取、局外货币与解锁 UI 尚未完成；M3-03 的 Boss 施法预警、阶段文字提示和完整局验收能力已保留；
- 生产数据库迁移、正式域名部署、跨网完整通关和容量压测仍需在对应环境验收。
