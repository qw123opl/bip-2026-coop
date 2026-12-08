import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const clientRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(clientRoot, "..");
const gamePort = process.env.PORT ?? "8787";
const configuredHosts = (process.env.BIP_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((host) => host.trim())
  .filter((host) => host.length > 0);
const allowedHosts = configuredHosts.length > 0 ? configuredHosts : ["localhost", "127.0.0.1"];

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
    allowedHosts,
    proxy,
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        main: path.resolve(clientRoot, "index.html"),
        bench: path.resolve(clientRoot, "bench.html"),
      },
    },
  },
});
