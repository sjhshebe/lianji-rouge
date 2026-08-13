# syntax=docker/dockerfile:1
# apps/game-server 生产镜像（多阶段、非 root、健康检查）
# 构建上下文必须为仓库根目录（compose 已配置 context: .）
# 网络受限环境可通过构建参数覆盖 npm registry，如 NPM_REGISTRY=https://mirrors.tencent.com/npm/

# ===== 基础镜像：锁定 Node LTS =====
FROM node:24.19.0-alpine AS base
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm install -g pnpm@10.28.2 --registry=${NPM_REGISTRY}
WORKDIR /app

# ===== 依赖层：先取锁文件下载包到 store，利用构建缓存 =====
FROM base AS deps
ARG NPM_REGISTRY=https://registry.npmjs.org
COPY pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
RUN pnpm config set registry ${NPM_REGISTRY}
COPY pnpm-lock.yaml ./
RUN pnpm fetch
COPY apps ./apps
COPY packages ./packages
RUN pnpm install --frozen-lockfile --offline

# ===== 构建层：编译 dist =====
FROM deps AS build
# 先构建共享库包（movement/protocol/content-schema），下游 app 的 tsc 才能解析 @roguelink/* 类型
RUN pnpm -r --filter "./packages/**" build
# prisma client 由 schema 生成（不依赖数据库），否则 tsc 报 @prisma/client 无 PrismaClient
RUN pnpm --filter @roguelink/game-server db:generate
RUN pnpm --filter @roguelink/game-server build

# ===== 部署层：提取该包的生产依赖（不含 devDependencies） =====
# pnpm-workspace.yaml 已启用 injectWorkspacePackages，deploy 输出自包含 node_modules
FROM deps AS prod-deps
RUN pnpm --filter @roguelink/game-server deploy --prod /out \
  && rm -rf /out/src /out/tsconfig*.json /out/Dockerfile /out/pnpm-lock.yaml

# ===== 运行时：非 root 用户 =====
FROM base AS runtime
ENV NODE_ENV=production
# 注意：docker COPY 目录源会展开内容，必须整目录复制以保留 node_modules 结构
COPY --from=prod-deps /out/ /out/
COPY --from=build /app/apps/game-server/dist /out/dist
WORKDIR /out
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health/live >/dev/null || exit 1
CMD ["node", "dist/index.js"]
