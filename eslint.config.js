import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/target/**",
      "**/gen/**",
      "**/coverage/**",
      "package-lock.json",
      "gui/src-tauri/binaries/**"
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  eslintConfigPrettier,
  {
    files: ["packages/protocol/src/**/*.ts", "gui/src/**/*.ts", "pages/src/**/*.ts"],
    languageOptions: {
      globals: globals.browser
    }
  },
  {
    files: ["packages/cli/src/**/*.ts", "packages/cli/tests/**/*.mjs", "packages/protocol/tests/**/*.ts", "scripts/**/*.mjs"],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser }
    }
  },
  {
    files: ["**/*.ts", "**/*.mjs", "**/*.js"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }]
    }
  },
  {
    files: ["**/*.test.ts", "**/*.test.mjs"],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off"
    }
  }
);
