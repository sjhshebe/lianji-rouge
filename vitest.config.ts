import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // phaser 的 main 指向 src（开发源码，依赖缺失的 phaser3spectorjs）；
      // 测试与 Node 环境统一使用打包 ESM（浏览器构建亦走 dist，行为一致）
      // phaser 是 apps/web 的依赖（pnpm 布局），从根解析其符号链接
      phaser: fileURLToPath(
        new URL("./apps/web/node_modules/phaser/dist/phaser.js", import.meta.url),
      ),
    },
  },
  test: {
    // 只收集源码测试，排除构建产物与依赖
    exclude: ["**/node_modules/**", "**/dist/**", "**/coverage/**"],
    // jsdom 环境注入 Phaser canvas 特性检测所需的最小 2D context mock
    setupFiles: ["./vitest.setup.ts"],
  },
});
