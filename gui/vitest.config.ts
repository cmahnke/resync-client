import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts"]
  },
  resolve: {
    alias: {
      "@projektemacher/resync-protocol": new URL("../packages/protocol/src/index.ts", import.meta.url).pathname
    }
  }
});
