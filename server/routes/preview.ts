import { Hono } from "hono";
import { config } from "../config.js";
import {
  getStatus,
  startPreview,
  stopPreview,
} from "../services/previewMgr.js";

export const previewRoute = new Hono();

previewRoute.get("/status", (c) => c.json(getStatus()));

previewRoute.post("/start", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const slug = String((body as { slug?: unknown })?.slug ?? "");
  if (!slug) return c.json({ error: "missing slug" }, 400);
  try {
    const state = await startPreview(slug);
    return c.json(state);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 500);
  }
});

previewRoute.post("/stop", async (c) => {
  await stopPreview();
  return c.json(getStatus());
});

/**
 * Reverse-proxy /p/:slug/preview/* → http://127.0.0.1:<previewPort>/*
 *
 * This is a separate route mounted at /p outside the /api group so the SPA's
 * `/p/<slug>` client routes still resolve via the SPA fallback. Only paths
 * under `/p/<slug>/preview/...` and `/p/<slug>/preview-asset/...` proxy.
 */
export const previewProxyRoute = new Hono();

previewProxyRoute.all("/:slug/preview/*", async (c) => {
  const slug = c.req.param("slug");
  const status = getStatus();
  if (!status.running) {
    return c.text(
      `Preview is not running. POST /api/preview/start with {"slug":"${slug}"} first.`,
      503,
    );
  }
  if (status.slug !== slug) {
    return c.text(
      `Preview is currently serving '${status.slug}', not '${slug}'. POST /api/preview/start to switch.`,
      409,
    );
  }
  const url = new URL(c.req.url);
  const prefix = `/p/${slug}/preview`;
  const subpath = url.pathname.startsWith(prefix)
    ? url.pathname.slice(prefix.length) || "/"
    : "/";
  const upstream = `http://127.0.0.1:${config.previewPort}${subpath}${url.search}`;

  // Forward almost everything except hop-by-hop and Host headers.
  const headers = new Headers();
  c.req.raw.headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k === "host" || k === "connection" || k === "content-length") return;
    headers.set(key, value);
  });

  const init: RequestInit = {
    method: c.req.method,
    headers,
    redirect: "manual",
  };
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    init.body = c.req.raw.body;
    // Node's fetch needs duplex when streaming a request body.
    (init as RequestInit & { duplex?: string }).duplex = "half";
  }

  let res: Response;
  try {
    res = await fetch(upstream, init);
  } catch (err) {
    return c.text(`Preview proxy error: ${(err as Error).message}`, 502);
  }

  // Strip hop-by-hop response headers.
  const outHeaders = new Headers();
  res.headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k === "transfer-encoding" || k === "connection") return;
    outHeaders.set(key, value);
  });

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: outHeaders,
  });
});
