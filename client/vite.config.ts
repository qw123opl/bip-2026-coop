import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gamePort = process.env.PORT ?? "8787";

const proxy = {
  "/ws": {
    target: `http://127.0.0.1:${gamePort}`,
    ws: true,
  },
};

export default defineConfig({
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy,
    fs: { allow: [repoRoot] },
  },
  preview: {
    host: true,
    port: 5173,
    strictPort: true,
    proxy,
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 600,
  },
});
