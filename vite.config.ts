import { defineConfig } from "vite";

export default defineConfig({
  base: process.env["VITE_BASE"] ?? "/resync-client/",
  root: ".",
  server: {
    port: 5173,
    strictPort: true
  },
  preview: {
    port: 4173,
    strictPort: true
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022"
  }
});
