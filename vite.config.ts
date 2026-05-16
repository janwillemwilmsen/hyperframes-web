import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiPort = Number(env.HYPERFRAMES_API_PORT ?? 5174);
  const port = Number(env.PORT ?? 5173);
  const httpTarget = `http://127.0.0.1:${apiPort}`;
  const wsTarget = `ws://127.0.0.1:${apiPort}`;

  return {
    root: "web",
    publicDir: path.resolve(__dirname, "web/public"),
    plugins: [react()],
    server: {
      port,
      strictPort: true,
      proxy: {
        "/api": { target: httpTarget, changeOrigin: true },
        "/auth": { target: httpTarget, changeOrigin: true },
        // Only proxy actual preview traffic — `/p/<slug>` (without /preview)
        // is a SPA route and must stay on Vite.
        "^/p/[^/]+/preview(/.*)?$": { target: httpTarget, changeOrigin: true },
        "/ws": { target: wsTarget, ws: true },
      },
    },
    build: {
      outDir: path.resolve(__dirname, "dist/web"),
      emptyOutDir: true,
      sourcemap: true,
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "web"),
      },
    },
  };
});
