# syntax=docker/dockerfile:1
# apps/web 生产镜像（多阶段：Node 构建 → nginx 服务静态产物）
# 构建上下文必须为仓库根目录（compose 已配置 context: .）
# 网络受限环境可通过构建参数覆盖 npm registry，如 NPM_REGISTRY=https://mirrors.tencent.com/npm/

# ===== 构建层：Node LTS + pnpm =====
FROM node:24.19.0-alpine AS build
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm install -g pnpm@10.28.2 --registry=${NPM_REGISTRY}
WORKDIR /app
COPY pnpm-workspace.yaml package.json .npmrc tsconfig.base.json ./
RUN pnpm config set registry ${NPM_REGISTRY}
COPY pnpm-lock.yaml ./
RUN pnpm fetch
COPY apps ./apps
COPY packages ./packages
RUN pnpm install --frozen-lockfile --offline
# 先构建共享库包（movement/protocol/content-schema），下游 app 的 tsc 才能解析 @roguelink/* 类型
RUN pnpm -r --filter "./packages/**" build
RUN pnpm --filter @roguelink/web build

# ===== 运行时：nginx 服务静态产物 + /api 反代 =====
FROM nginx:1.29-alpine AS runtime
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
