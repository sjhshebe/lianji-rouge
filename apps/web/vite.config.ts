import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    // 容器内开发时允许外部访问
    host: true,
    port: 5173,
    // 热重载开发时与 Docker 部署保持同源 API / WebSocket 语义。
    proxy: {
      "/api": "http://localhost:3000",
      "/matchmake": "http://localhost:3000",
      "^/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+(?:\\?.*)?$": {
        target: "ws://localhost:3000",
        ws: true,
      },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
  },
});
