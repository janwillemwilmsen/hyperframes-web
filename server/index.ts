import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { quietLogger } from "./quietLogger.js";
import fs from "node:fs";
import path from "node:path";
import { WebSocketServer } from "ws";
import { config, assertSecretConfigured } from "./config.js";
import { requireAuth, loginHandler, logoutHandler, isAuthed } from "./auth.js";
import { projectsRoute } from "./routes/projects.js";
import { previewRoute, previewProxyRoute } from "./routes/preview.js";
import { portsRoute } from "./routes/ports.js";
import { projectScoped } from "./routes/projectScoped.js";
import { settingsRoute } from "./routes/settings.js";
import { attachCliRunner } from "./services/cliRunner.js";

assertSecretConfigured();

// Keep the process alive on stray errors. Aborted client connections
// (e.g. an <audio> element disconnecting mid-stream) and other transient
// failures inside route handlers should be logged, not fatal — otherwise
// the dev server dies and every subsequent fetch shows "Failed to fetch".
process.on("uncaughtException", (err) => {
  // eslint-disable-next-line no-console
  console.error("[uncaughtException]", err);
});
process.on("unhandledRejection", (reason) => {
  // eslint-disable-next-line no-console
  console.error("[unhandledRejection]", reason);
});

for (const dir of [config.videosDir, config.promptsDir]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

const app = new Hono();
app.use("*", quietLogger());

// --- public endpoints (no auth) --------------------------------------------
app.get("/api/health", (c) =>
  c.json({ ok: true, version: "0.1.0", root: config.root }),
);
app.post("/auth/login", loginHandler);
app.post("/auth/logout", logoutHandler);
app.get("/auth/status", (c) => c.json({ authed: isAuthed(c) }));

// --- everything below requires auth ----------------------------------------
const api = new Hono();
api.use("*", requireAuth);
api.get("/ping", (c) => c.json({ pong: true }));
api.route("/projects", projectsRoute);
api.route("/projects", projectScoped);
api.route("/preview", previewRoute);
api.route("/ports", portsRoute);
api.route("/settings", settingsRoute);
app.route("/api", api);

// Mount preview reverse-proxy at /p. Only auth-gate the actual proxy paths;
// `/p/<slug>` itself is an SPA client route and must serve index.html so the
// SPA can present the login form when needed.
const proxyParent = new Hono();
proxyParent.use("/:slug/preview/*", requireAuth);
proxyParent.route("/", previewProxyRoute);
app.route("/p", proxyParent);

// --- production: serve the built SPA --------------------------------------
if (!config.isDev && fs.existsSync(config.webDistDir)) {
  app.use(
    "/*",
    serveStatic({
      root: path.relative(process.cwd(), config.webDistDir) || ".",
    }),
  );
  app.get("*", (c) => {
    const indexHtml = path.join(config.webDistDir, "index.html");
    if (fs.existsSync(indexHtml)) {
      return c.html(fs.readFileSync(indexHtml, "utf8"));
    }
    return c.text("Build missing — run `npm run build`.", 500);
  });
}

const port = config.isDev ? config.apiPort : config.port;
const server = serve({ fetch: app.fetch, port }, (info) => {
  const label = config.isDev ? "API (dev)" : "App";
  // eslint-disable-next-line no-console
  console.log(`${label} listening on http://127.0.0.1:${info.port}`);
  if (config.isDev) {
    // eslint-disable-next-line no-console
    console.log(`Vite dev server: http://127.0.0.1:${config.port}`);
  }
});

// --- WebSocket: /ws/cli (xterm CLI runner, auth-gated) --------------------
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const url = req.url ?? "";
  // Validate auth from Cookie or Authorization header.
  const cookies = req.headers.cookie ?? "";
  const cookieMatch = cookies.match(/(?:^|;\s*)hf_auth=([^;]+)/);
  const cookieSecret = cookieMatch ? decodeURIComponent(cookieMatch[1]!) : "";
  const authHdr = (req.headers["authorization"] as string | undefined) ?? "";
  const bearer = authHdr.toLowerCase().startsWith("bearer ")
    ? authHdr.slice(7).trim()
    : "";
  const provided = cookieSecret || bearer;

  if (!provided || provided !== config.webSecret) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  if (url.startsWith("/ws/cli")) {
    wss.handleUpgrade(req, socket, head, (ws) => {
      attachCliRunner(ws);
    });
    return;
  }

  socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
  socket.destroy();
});
