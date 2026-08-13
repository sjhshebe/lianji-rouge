import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/coverage/**",
      "**/*.tsbuildinfo",
      "**/scripts/**", // 独立运行脚本（Node 原生，无 TS 上下文）
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
    },
    rules: {
      // 强制 import type，配合 verbatimModuleSyntax
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
    },
  },
  // 浏览器端代码（apps/web）
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser },
    },
  },
  // Node 端代码（服务端、配置、测试）
  {
    files: ["**/*.{ts,tsx,js}"],
    ignores: ["apps/web/**"],
    languageOptions: {
      globals: { ...globals.node },
    },
  },
);
