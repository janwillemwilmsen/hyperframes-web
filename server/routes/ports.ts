import { Hono } from "hono";
import { killPid, listPorts } from "../services/ports.js";

export const portsRoute = new Hono();

portsRoute.get("/", async (c) => {
  try {
    const ports = await listPorts();
    return c.json({ ports });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 500);
  }
});

portsRoute.post("/kill", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const pid = Number((body as { pid?: unknown })?.pid);
  try {
    await killPid(pid);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});
