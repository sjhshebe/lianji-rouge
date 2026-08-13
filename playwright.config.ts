import { defineConfig } from "@playwright/test";

/**
 * Playwright E2E 配置（M4-02，开发文档 13.4 浏览器 E2E）。
 *
 * - webServer：自动启动 game-server（内存认证，端口 3000）与 web 预览（端口 4173）；
 *   运行前需先构建：pnpm --filter @roguelink/game-server build && pnpm --filter @roguelink/web build
 * - projects：Chromium + WebKit（多浏览器覆盖；Firefox 可加装后启用）
 * - 浏览器二进制：pnpm exec playwright install chromium webkit
 */
export default defineConfig({
  testDir: "apps/web/e2e",
  testMatch: "**/*.e2e.ts",
  // 独立输出目录（避免沙箱对 test-results 批量删除的拦截；产物不入库）
  outputDir: ".e2e-results",
  timeout: 60_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: [
    {
      command: "node apps/game-server/scripts/dev-server.mjs",
      port: 3000,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      // 允许 E2E 页面（127.0.0.1:4173）的 REST 与 WebSocket 握手
      env: { ALLOWED_ORIGIN: "http://127.0.0.1:4173" },
    },
    {
      command: "pnpm --filter @roguelink/web preview --port 4173 --strictPort",
      port: 4173,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
});
